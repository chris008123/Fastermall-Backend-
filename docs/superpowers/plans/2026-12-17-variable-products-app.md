# Variable Products and Pre-orders: Customer App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Customers choose a product's options, pre-order made-to-order products by paying a fee now and the price on delivery, and can no longer start a custom request.

**Architecture:** The rules (what is chosen, what is missing, how much stock a cart line may take, what the fee message says) are plain functions in `src/features` with tests. Screens only call them. The pre-order checkout reuses `CheckoutScreen` through its `place` prop, as accepting a quote does today.

**Tech Stack:** Expo 57, expo-router, zustand, TanStack Query, jest-expo. One small backend change (NestJS, Prisma).

**Spec:** `docs/superpowers/specs/2026-12-16-variable-products-and-preorders-design.md`. Endpoints and error codes: `APP_CHANGES.md`, "Variable products and pre-orders without a quote". Both are in the backend repo.

**Repos:**
- App: `C:\Users\user\Desktop\Projects\completed\Faster-mall\Fastermall-Super-App`, branch `feat/variable-products` from `master`. Paths are relative to its `Fastermall-Super-App-v2` folder.
- Backend (Task 1 only): `C:\Users\user\Desktop\Projects\completed\merged`, on `main`.

## Global Constraints
- The app's `AGENTS.md`: read the Expo docs for v57.0.0 before writing code that uses an Expo API.
- A product is in stock or pre-order, never both. A sold-out in-stock product says "Out of stock" and never offers a pre-order.
- Every option costs the product's price. Ignore `variants`, `priceDelta` and `preOrderLeadDays`.
- Pre-orders: one product, 1 to 100 of it, never in the cart. Fee now, full price on delivery.
- Morning is 10:00 to 12:00, afternoon 16:00 to 18:00. Dates are Ghana time (UTC).
- Nothing is sent that the backend doesn't know: it refuses unknown fields.
- The custom request code stays. Nothing in the app links to the request form. Requests and quotes already in progress still open and finish.
- A product, cart or order saved by an older version has no `attributes`, `choices` or `isPreOrder`. Treat each as none.
- Never run the backend against its local `.env`: it points at production.
- Small commits, the user as only author, no co-author line. Nothing is merged or pushed without the user's yes.

## Review Focus
- Two cart lines of one product share its stock: with 3 left, Brown x3 stops Black from being added. (Task 2)
- An option is switched off, or the product becomes a pre-order, while it sits in the cart: the line says so and offers a new choice, and the other lines can still be bought. (Task 4)
- The network drops while placing a pre-order, and the customer taps again: one order, not two. Changing the quantity first makes a new one. (Task 5)
- The delivery day is closed, so it is more than 3 days away: the message gives the real number of days. (Task 5)
- The customer leaves before paying the fee and comes back tomorrow: the order offers the fee, not the full price, with a fresh date. (Task 6)

---

### Task 1: Backend: list only pre-order products

The Pre-orders page needs a list of what can be pre-ordered. The products list has no such filter, and refuses filters it doesn't know.

**Files:** Modify `src/modules/marketplace/dto/list-products-query.dto.ts`, `src/modules/marketplace/marketplace.service.ts`, `APP_CHANGES.md`. Test `src/modules/marketplace/marketplace.service.spec.ts`.

**Interfaces (produces):** `GET /marketplace/products?preOrder=true` returns only products with `allowsPreOrder: true`; `false` returns only the others; left out, both.

- [ ] **Step 1: Failing tests:** `preOrder: true` puts `allowsPreOrder: true` in the `where`; `false` puts `false`; left out, the `where` has no `allowsPreOrder`.
- [ ] **Step 2:** `npx jest marketplace.service` fails on the three tests' missing filter.
- [ ] **Step 3:** Implement with the same `@Transform` as `inStock`. Document it in `APP_CHANGES.md`.
- [ ] **Step 4:** The full backend suite and build pass. Commit. It must be live before the app is released; ask the user before pushing.

### Task 2: Choices, cart lines and orders

**Files:** Create `src/features/choices.ts`, `src/features/choices.test.ts`. Modify `src/shared/types.ts`, `src/services/marketplace.ts`, `src/services/orders.ts`, `src/features/sizes.ts`, `src/stores/marketplaceStore.ts`. Extend `sizes.test.ts`, `marketplace.test.ts`, `orders.place.test.ts`.

**Interfaces (produces):**
- Types: `ProductOption = { id: string; label: string; imageUrl?: string }`; `ProductAttribute = { id: string; name: string; options: ProductOption[] }`; `Product.attributes?: ProductAttribute[]`; `Choice = { attributeId: string; name: string; optionId: string; label: string }`; `CartItem.choices?: Choice[]`; `Order.isPreOrder?: boolean`, `Order.feePaid?: boolean`, `Order.preOrderDateSet?: boolean`
- `ProductQuery.preOrder?: boolean`, sent as `preOrder=true`
- In `choices.ts`:
  - `Picked = { sizeId?: string; optionIds: Record<string, string> }`, keyed by attribute id
  - `needsChoosing(p: Product): boolean`: has sizes or attributes
  - `missingChoice(p: Product, picked: Picked): string | null`: the first thing not chosen, attributes first, then `"size"`
  - `choicesFrom(p: Product, picked: Picked): Choice[]`
  - `lineFor(p: Product, picked: Picked): QuickLine`
  - `pickedFrom(line: Pick<CartItem, 'sizeId' | 'choices'>, p: Product): Picked`: only what the product still offers
  - `lineProblem(line: CartItem, p: Product | undefined): 'choose-again' | 'pre-order' | null`: `null` while the product is unknown
- In `marketplaceStore.ts`: `sameLine` and `lineId` include the option ids, sorted; `roomFor(cart: CartItem[], line: CartItem | QuickLine, stock: number): number` is `stock` less the other lines with the same `stockKey`
- `lineLabel(line)` in `sizes.ts`: `"Brown, Leather, Size XL"`; `"Size XL"` with only a size, as now

- [ ] **Step 1: Failing tests:**
  - `toProduct` keeps attributes in order, drops an option with `isActive: false`, and gives `[]` when the server sends none
  - `missingChoice` gives `"Color"`, then `"size"`, then `null`; a simple product gives `null`
  - Brown and Black of one product are two lines; Brown again adds up; a line without choices keeps today's id, `cart-p1` or `cart-p1-s-xl`
  - `roomFor` with 3 in stock and Brown x3 in the cart gives 0 for Black and 3 for Brown; sizes don't take each other's stock
  - `lineProblem` gives `'choose-again'` for an option that is gone, a size that is gone, and an old line without choices on a product that now has them; `'pre-order'` when the product became one
  - `POST /orders` sends `optionIds` for a line with choices and no such field for one without
  - a marketplace order maps `attributes` to `choices`, `null` to none, and reads `isPreOrder`, `preOrderDateSetAt` and `payment.status === 'SUCCESSFUL'`
- [ ] **Step 2:** `npm test` fails on them.
- [ ] **Step 3:** Implement. `useFreshCart` leaves `syncStock` as it is.
- [ ] **Step 4:** `npm run typecheck`, `npm run lint` and `npm test` pass. Commit the reading, the cart and the sending separately.

### Task 3: Product page and cards

**Files:** Create `src/features/ProductChoices.tsx`, `src/features/market.test.ts`. Modify `app/(main)/(marketplace)/product/[id].tsx`, `src/features/market.ts`, `src/features/ProductRail.tsx`, `app/(main)/(marketplace)/products.tsx`, `app/(main)/(tabs)/search.tsx`, `src/ui/commerce.tsx`.

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - `<ProductChoices product={Product} picked={Picked} onPick={(next: Picked) => void} missing={string | null} />`: a row of `Chip`s per attribute, then today's size row, moved here. On a pre-order product no size is sold out.
  - `cardMode(p: Product): 'quick' | 'choose' | 'pre-order' | 'sold-out'` in `market.ts`
  - `ProductCard` gains `tag?: string` and `actionLabel?: string` (default "Choose")
  - The product page reads the optional params `sizeId`, `optionIds` (comma-separated) and `replaceLine` (a cart line id). The first two preselect what is still offered. With `replaceLine`, "Add to cart" becomes "Update cart" and swaps that line, keeping its quantity where stock allows.

- [ ] **Step 1: Failing tests for `cardMode`:** simple in stock is `quick`; with sizes or attributes `choose`; pre-order is `pre-order`, with stock 0 and with choices; in stock with none left is `sold-out`, also with sizes.
- [ ] **Step 2:** Implement; use it in the rail, the catalog and search. A pre-order card has a "Pre-order" tag on the photo and a "Pre-order" button that opens the product. A sold-out card with sizes now shows "Out of stock" too. Remove `useAddProduct`, which nothing uses. Commit.
- [ ] **Step 3: Product page, choices:** choosing an option with a photo scrolls the gallery to it, or adds it at the end if the gallery doesn't have it. Add to cart and Buy now without a choice show "Choose a color first" (the attribute's name in lower case) and scroll to that row. The quantity is capped by `roomFor`. Buy now also sends `optionIds`.
- [ ] **Step 4: Product page, pre-order:** the stock label says "Pre-order". The delivery row says `Made after you order. Pay a GHS 15 fee now and GHS 200 when it arrives, 3 days after you pay.`, with the fee from `usePlatformFees().marketplaceCommitment.fees[massClass]` and the price times the quantity. The only button is "Pre-order", next to the quantity (1 to 100). It opens `/(main)/(marketplace)/preorder` with `productId`, `qty`, `sizeId` and `optionIds`. Remove the "Request a pre-order" card and the sold-out "Request pre-order" button.
- [ ] **Step 5:** Typecheck, lint and tests pass. Commit.

### Task 4: Cart, checkout and order again

**Files:** Modify `src/features/checkout/CartScreen.tsx`, `src/features/checkout/cartData.ts`, `src/features/checkout/Checkout.tsx`, `app/(main)/(marketplace)/checkout.tsx`, `app/(main)/orders/[orderId].tsx`, `src/features/orders/reorder.ts`, `src/stores/marketplaceStore.ts`. Create `src/features/checkout/orderError.ts`, `src/features/checkout/orderError.test.ts`, `src/features/orders/reorder.test.ts`.

**Interfaces:**
- Consumes: Task 2; the product page params from Task 3.
- Produces:
  - `buyable(lines: CartItem[], fresh: Map<string, Product>): CartItem[]` in `cartData.ts`: in stock and without a `lineProblem`
  - `removeLines(ids: string[]): void` in the store
  - `orderErrorKind(e: unknown): 'unpaid-limit' | 'window-gone' | 'choices' | 'pre-order' | 'sold-out' | 'other'`
  - `marketReorder(o: Order): { productId: string; sizeId?: string; optionIds: string[] } | null`: where to go for a past pre-order, `null` for an ordinary order

- [ ] **Step 1: Failing tests:**
  - `orderErrorKind`: 409 `TOO_MANY_UNPAID_ORDERS` is `unpaid-limit` and 409 `WINDOW_FULL` is `window-gone`. Today every 409 is shown as "Some items are no longer available", so customers never see the help written for these two. `OPTION_REQUIRED`, `OPTION_NOT_AVAILABLE`, `SIZE_REQUIRED` and `SIZE_NOT_FOUND` are `choices`; `PREORDER_ONLY` is `pre-order`; a 409 without a code is `sold-out`
  - `buyable` leaves out a sold-out line and one that needs a new choice
  - `removeLines` keeps the others
  - order again copies `choices` to the cart; `marketReorder` gives a pre-order's product and choices
- [ ] **Step 2:** Implement; use `orderErrorKind` in `usePlaceAndPay`. `choices` shows "Some choices have changed. Check your cart and choose again." and refreshes the products; `pre-order` shows the server's message. Commit the error fix on its own.
- [ ] **Step 3: Cart:** the choices show under the name. A line with a problem is grey like a sold-out one, says `No longer available in Brown, Size XL` or `Now a pre-order`, and has a "Choose again" or "Pre-order" button that opens the product page with what is still offered preselected ("Choose again" also sends `replaceLine`). The total and checkout use `buyable`. Steppers are capped by `roomFor`.
- [ ] **Step 4: Checkout:** cart checkout uses `buyable` and, once placed, removes only the lines that were ordered. Buy now reads `optionIds` and shows "Choose again" when one is gone, as it does for a size.
- [ ] **Step 5: Order page and order again:** items show `lineLabel`. Order again puts an ordinary order in the cart, where a choice that is gone is flagged by Step 3; a past pre-order opens its product page.
- [ ] **Step 6:** Typecheck, lint and tests pass. Commit in pieces.

### Task 5: Pre-order checkout

**Files:** Create `src/services/directPreorders.ts`, `src/services/directPreorders.test.ts`, `src/features/checkout/preorderText.ts`, `src/features/checkout/preorderText.test.ts`, `app/(main)/(marketplace)/preorder.tsx`. Modify `src/services/orders.ts` (export its marketplace order mapper), `src/features/checkout/Checkout.tsx`, `src/features/checkout/CartScreen.tsx` (`Totals` gains `payNowHint?: string`).

**Interfaces:**
- Consumes: Task 2, `orderErrorKind` from Task 4.
- Produces:
  - `Slot = 'MORNING' | 'AFTERNOON'`
  - `getPreOrderPreview(productId: string, quantity: number): Promise<{ fee: number; dueOnDelivery: number; payWithinHours: number; windows: Record<Slot, { start: string; end: string; label: string }> }>`
  - `placePreOrder(input: { productId: string; sizeId?: string; optionIds?: string[]; quantity: number; slot: Slot; addressId?: string; addressLabel?: string; notes?: string }, key: string): Promise<Order>`
  - `preOrderKey(previous: { key: string; body: string } | null, input): { key: string; body: string }`: the same key while the input is the same
  - `preOrderMessage(p: { fee: number; dueOnDelivery: number; start: string }, now: Date): string`

- [ ] **Step 1: Failing tests:**
  - `preOrderMessage` for a fee of 15, 200 on delivery and Sat 19 Dec, on Wed 16 Dec: `Pay a GHS 15 commitment fee now. Your order arrives on Sat 19 Dec, 3 days after you pay. You pay GHS 200 when it arrives. If you cancel, the fee is not refunded.` Amounts use `formatCurrency`, so match its output
  - the same with Sun 20 Dec says `4 days after you pay`; at 23:59 and 00:01 Ghana time the count follows the date
  - `placePreOrder` posts to `/orders/preorder` with the key as `Idempotency-Key`, leaves out empty fields and returns a mapped order with `isPreOrder: true`
  - `preOrderKey` keeps the key for the same input and gives a new one when the quantity or an option changes
- [ ] **Step 2:** Implement; tests pass; commit.
- [ ] **Step 3: The screen:** `CheckoutScreen` with the title "Pre-order", the one line with its stepper (1 to 100), and the fee as "Commitment fee". The window has the options `MORNING` and `AFTERNOON`, showing the preview's labels and "Pick the time of day that suits you." Below are `info` with `preOrderMessage`, `payLabel="Pay fee"` and the pay-now hint "Confirms your pre-order. Not refunded if you cancel." The preview loads again when the quantity changes and when the app comes back to the front. Pay stays off until it has loaded, with the reason "Loading the price…", or "Couldn't load the price" and a way to try again.
- [ ] **Step 4:** A choice that is gone, or a product that is now in stock (`NOT_A_PREORDER`), shows the empty state with a button back to the product. `next` is the order page.
- [ ] **Step 5:** Typecheck, lint and tests pass. Commit.

### Task 6: Orders after a pre-order

**Files:** Create `src/features/orders/PreOrderFeeCard.tsx`, `src/features/orders/preOrderState.ts`, `src/features/orders/preOrderState.test.ts`. Modify `app/(main)/orders/[orderId].tsx`, `src/features/orders/PayOnDeliveryCard.tsx`, `app/(main)/payment.tsx`, the order row in the Orders tab. Extend `push.test.ts`.

**Interfaces:**
- Consumes: `Order.isPreOrder`, `feePaid`, `preOrderDateSet`.
- Produces:
  - `feeDue(o: Order): number | null`: the fee of an unpaid pre-order that is still `placed`, else `null`
  - `cancelText(o: Order): string`: today's wording, moved here, plus `You haven't paid anything for this order yet.` for an unpaid pre-order

- [ ] **Step 1: Failing tests:** `feeDue` is the total less what is due on delivery; `null` once paid, once cancelled and for an ordinary order. `cancelText` for an unpaid pre-order, a paid one and an ordinary order. A `PREORDER_CONFIRMED` push with an `orderId` opens the order.
- [ ] **Step 2: Order page, fee not paid:** `PreOrderFeeCard` says `Pay the GHS 15 fee to confirm your pre-order` and `Pay today and it arrives Sat 19 Dec, 10:00 AM – 12:00 PM. Unpaid pre-orders are cancelled after 48 hours.` Its "Pay fee" button loads the order again, then opens the payment screen. "Change delivery time" and "Pay for your items" are hidden.
- [ ] **Step 3: Order page, fee paid:** the date, what is left to pay and "Change delivery time" show as for other orders. The receipt says "Commitment fee" instead of "Delivery fee". Pre-orders carry a "Pre-order" tag here and in the Orders tab.
- [ ] **Step 4: Payment screen:** after the fee is paid, the confirmation says `Pre-order confirmed` and the arrival date.
- [ ] **Step 5:** Typecheck, lint and tests pass. Commit.

### Task 7: Pre-orders page, and trying it all

**Files:** Modify `app/(main)/profile/preorders/index.tsx`, `app/(main)/(marketplace)/products.tsx`, `app.json` (version 1.1.0), `docs/BACKEND_CHANGES.md`.

**Interfaces:**
- Consumes: `ProductQuery.preOrder` (Task 2), the filter from Task 1, `feeDue` (Task 6).
- Produces: `/(main)/(marketplace)/products?preOrder=1`, the catalog titled "Pre-order" with only those products.

- [ ] **Step 1: Pre-orders page:** the customer's pre-orders (marketplace orders with `isPreOrder`), each opening its order and showing its status or "Fee not paid". Requests follow under "Custom requests", only if there are any. The footer button "See what you can pre-order" opens the catalog above. Remove "New request" and the quote text. Nothing links to `preorders/new`: check with grep.
- [ ] **Step 2:** Typecheck, lint and tests pass. Commit. The version goes up so that the minimum-version check can ask older apps to update.
- [ ] **Step 3: Try it** in Chrome at phone size, with the web version against a stand-in backend on made-up data, in light and dark:
  - a simple, a sized and a variable product, each bought from the cart and with Buy now
  - an option with a photo; a missing choice; two choices sharing stock; a choice switched off while in the cart
  - a pre-order from card to paid fee; left unpaid and paid from the order; placed twice after a lost connection; a closed day
  - order again for both kinds; an old quote accepted; a sold-out product with no pre-order offered
- [ ] **Step 4:** Fix what that shows, with a test where a rule was wrong. Then one fresh reviewer checks the whole branch.

## Not tested by this plan
Real Paystack payments, real push notifications and a real phone. They need a test build and the user.

## After this, each with the user's yes
1. Push the backend filter, then merge and push the app.
2. Make new app builds. These also carry rider ratings.
3. Once the new version is out: add attributes and pre-orders to real products, switch off custom requests, and set the minimum app version to 1.1.0.
