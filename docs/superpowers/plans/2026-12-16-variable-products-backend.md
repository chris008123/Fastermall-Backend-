# Variable Products and Direct Pre-orders: Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Products can have any attributes to choose from, and pre-order products are ordered without a quote: fee now, full price on delivery, exactly 3 days after the fee is paid.

**Architecture:** Attributes and options are new tables beside `ProductSize`. `Product.allowsPreOrder` becomes the in-stock / pre-order switch. A direct pre-order is a marketplace `Order` with `isPreOrder`, reusing the commitment-order rules; its date is fixed when the fee is paid.

**Tech Stack:** NestJS, Prisma (Postgres), Jest.

**Spec:** `docs/superpowers/specs/2026-12-16-variable-products-and-preorders-design.md`

The admin console and customer app get their own plans, written against the interfaces below.

## Global Constraints
- A product is in stock or pre-order, never both. Running out of stock never makes it a pre-order.
- Every option costs the product's price. Saved `priceDelta` values are ignored.
- At most 5 attributes per product (Size counts as one), 30 options each, names 1 to 30 characters, no repeats ignoring case.
- Only sizes have stock, and only on in-stock products.
- Date: 3 calendar days after the day the fee is paid, Ghana time (= UTC). Closed days move it to the next open day. A full window never blocks or moves it.
- MORNING is 10:00 to 12:00, AFTERNOON is 16:00 to 18:00.
- Fee due within 48 hours; kept if the customer cancels; refunded if Fastermall cancels. It applies whatever `marketplaceCommitmentEnabled` says.
- Quotes already in progress keep their old rules (`preOrderId` orders).
- Apps in use today must keep working for simple and sized products.
- The local `.env` points at production: never run a migration or the server against it.
- Small commits on `main`, the user as only author, no co-author line. Nothing is pushed without the user's yes.

## Review Focus
- Paid at 23:58, confirmed at 00:01: the date counts from 23:58. (Task 4)
- A payment confirmed so late that the promised time has passed: the next open window is used, never a past one. (Task 4)
- The webhook and the app confirming the same payment: one date, one notification. (Task 4)
- A product switched to pre-order while an in-stock order is open, which is then cancelled: its stock stays 0. (Task 2)
- An option switched off or deleted while it is in a cart: the order is refused and names the product; old orders keep the option's name. (Task 3)

## Files
- `prisma/schema.prisma`, `prisma/migrations/20261217090000_variable_products/migration.sql`
- `src/modules/marketplace/product-attributes.service.ts`: save, list and resolve attributes
- `src/modules/marketplace/marketplace.service.ts`: the in-stock / pre-order rules
- `src/modules/orders/preorder-window.ts`: date maths, pure
- `src/modules/orders/orders.service.ts`: choices on orders, making and dating pre-orders
- `src/modules/payments/`, `notifications/`, `preorders/`, `settings/`: small changes

---

### Task 1: Attributes on products

**Files:** Modify `prisma/schema.prisma`, `marketplace.service.ts`, `marketplace.controller.ts`, `marketplace.module.ts`. Create the migration, `product-attributes.service.ts`, `dto/set-attributes.dto.ts`. Test `product-attributes.spec.ts`.

**Interfaces (produces):**
- `ProductAttribute { id, productId, name, sortOrder }`, cascade with the product.
- `ProductAttributeOption { id, attributeId, label, imageId?, isActive = true, sortOrder }`; `imageId` points to `ProductImage`, set null on delete.
- `OrderItem.attributes Json?`, `Order.isPreOrder Boolean @default(false)`, `Order.preOrderDateSetAt DateTime?`: added in this one migration, used later.
- `ProductAttributesService.set(productId: string, attributes: AttributeInput[]): Promise<AttributeView[]>`
- `ProductAttributesService.list(productId: string): Promise<AttributeView[]>`, including options that are off
- `AttributeInput = { id?: string; name: string; options: { id?: string; label: string; imageId?: string | null; isActive?: boolean }[] }`
- `AttributeView = { id, name, options: { id, label, isActive, imageId, imageUrl: string | null }[] }`
- `PUT` and `GET /marketplace/products/:id/attributes`, admins only. `PUT` replaces the list, as `PUT .../sizes` does; `[]` makes the product simple.
- `GET /marketplace/products` and `/:id` add `attributes: AttributeView[]` with active options only. `variants` stays for older apps.

- [ ] **Step 1: Write failing tests** in `product-attributes.spec.ts`, mocking Prisma as `product-sizes.spec.ts` does:
  - `keeps options sent with an id, adds new ones, removes the rest, in order`
  - `trims names and keeps their case` ("  Dark  brown " becomes "Dark brown")
  - 400 codes: 6 attributes, or 5 plus sizes `TOO_MANY_ATTRIBUTES`; 31 options `TOO_MANY_OPTIONS`; empty or 31-character name `ATTRIBUTE_NAME_INVALID`; "color" and "Color", or a repeated option `ATTRIBUTE_DUPLICATE`; no active option `ATTRIBUTE_NEEDS_OPTION`; an attribute named "size" in any case `ATTRIBUTE_NAME_RESERVED`; a photo of another product `IMAGE_NOT_FOUND`
  - `setSizes` refuses to add sizes to a product with 5 attributes: `TOO_MANY_ATTRIBUTES`
  - `the public product leaves out options that are off; list() keeps them`
- [ ] **Step 2:** `npx jest product-attributes` fails: module not found.
- [ ] **Step 3:** Change the schema. Make the SQL with `npx prisma migrate diff --from-schema-datamodel <old schema copy> --to-schema-datamodel prisma/schema.prisma --script`, which needs no database. It must only add tables and columns. Run `npx prisma generate`.
- [ ] **Step 4:** Implement the service, DTO and routes.
- [ ] **Step 5:** `npx jest src/modules/marketplace` passes.
- [ ] **Step 6:** Commit the schema with its migration, then the service with its routes.

### Task 2: In stock or pre-order, never both

**Files:** Modify `marketplace.service.ts`, `orders.service.ts` (`cancelAndRestock`). Test `product-kind.spec.ts`.

**Interfaces (produces):** `allowsPreOrder: true` means a pre-order product. Its `stock` and every size's `stock` are 0.

- [ ] **Step 1: Write failing tests:**
  - `creating a pre-order product saves stock 0 whatever was sent`
  - `switching a product to pre-order sets its stock and its sizes' stock to 0`
  - `setSizes on a pre-order product saves every size with stock 0`
  - `switching back to in stock uses the stock sent, and 0 when none is sent`
  - `a pre-order product needs a confirmed weight class`: create, or switch on, with no `massClass` sent and no `massClassSetAt` gives 400 `WEIGHT_CLASS_REQUIRED`
  - `releaseStock and cancelAndRestock give nothing back to a pre-order product`
- [ ] **Step 2:** `npx jest product-kind` fails.
- [ ] **Step 3:** Implement. Restocking filters on `allowsPreOrder: false` inside the same update, so a switch at the same moment can't slip through.
- [ ] **Step 4:** `npx jest src/modules/marketplace src/modules/orders` passes.
- [ ] **Step 5:** Commit.

### Task 3: Choices on orders

**Files:** Modify `dto/create-order.dto.ts`, `orders.service.ts`, `marketplace.service.ts` (`getProductsByIds` includes attributes), `product-attributes.service.ts`. Test `order-choices.spec.ts`.

**Interfaces:**
- Consumes: Task 1 tables, Task 2 meaning of `allowsPreOrder`.
- Produces:
  - `OrderItemInput.optionIds?: string[]`, at most 5
  - `resolveChoices(product, optionIds?: string[]): ChosenAttribute[]`, exported from `product-attributes.service.ts`
  - `ChosenAttribute = { attributeId: string; name: string; optionId: string; label: string }`, in attribute order, saved in `OrderItem.attributes`; null for a simple product

- [ ] **Step 1: Write failing tests:**
  - `saves the names of the chosen options on the line`
  - `the same product in Red and in Blue is two lines; Red twice is one line of 2`, with ids in any order
  - `two lines of one product can't take more than its stock`
  - 400 `OPTION_REQUIRED` when an attribute has no choice. Message: `Choose a Color for Leather bag. If you can't see the choices, update the app.`
  - 400 `OPTION_NOT_AVAILABLE` for an option that is off, deleted or from another product, and for two options of one attribute. Message: `That choice for Leather bag is no longer available. Choose again.`
  - 400 `PREORDER_ONLY` for a normal order of a pre-order product. Message: `Leather bag is made to order. Pre-order it instead.`
  - 400 for `optionIds` on a food item
  - `an app that sends no optionIds still orders simple and sized products`
- [ ] **Step 2:** `npx jest order-choices` fails.
- [ ] **Step 3:** Implement. The line key becomes product, size and sorted option ids.
- [ ] **Step 4:** Check that the customer, admin and logistics order responses all return `items[].attributes`; add it where a `select` leaves it out.
- [ ] **Step 5:** `npx jest` passes. Commit.

### Task 4: Direct pre-orders

**Files:** Create `preorder-window.ts`, `dto/create-preorder.dto.ts`. Modify `orders.service.ts`, `orders.controller.ts`, `payments.service.ts`, the payment provider interface and Paystack provider, `notifications.service.ts`. Test `preorder-window.spec.ts`, `direct-preorder.spec.ts`, and the payments and notifications specs.

**Interfaces:**
- Consumes: `resolveChoices` (Task 3), `commitmentFee`, `preOrderPayBy`, `makeWindow`, `isDeliveryDay`.
- Produces:
  - `preOrderWindow(paidAt: Date, slot: WindowSlot, rules: DeliveryDayRules, now: Date): DeliveryWindow`
  - `GET /orders/preorder-preview?productId=&quantity=` returns `{ fee, dueOnDelivery, payWithinHours: 48, windows: { MORNING, AFTERNOON } }`, each window as `presentWindow`, for paying now
  - `POST /orders/preorder` with `{ productId, sizeId?, optionIds?, quantity, slot, addressId?, addressLabel?, notes? }` and an optional `Idempotency-Key` returns the order
  - Orders return `isPreOrder` and `preOrderDateSetAt` (null means the date is still an estimate)
  - Event `preorder.scheduled { orderId, customerId, window }`

- [ ] **Step 1: Write failing tests for `preOrderWindow`:**

| Paid (UTC) | Slot and rules | Window starts |
|---|---|---|
| Mon 2026-12-21 00:00 | MORNING | Thu 24 Dec 10:00 |
| Mon 2026-12-21 23:59 | AFTERNOON | Thu 24 Dec 16:00 |
| Tue 2026-12-22 08:00 | MORNING, 25 Dec closed | Sat 26 Dec 10:00 |
| Tue 2026-12-22 08:00 | MORNING, 25 Dec and Saturdays closed | Sun 27 Dec 10:00 |
| Mon 2026-12-21 09:00, now Thu 24 Dec 11:00 | MORNING | Fri 25 Dec 10:00 |

- [ ] **Step 2:** `npx jest preorder-window` fails; implement; it passes; commit. The slot is kept when the day moves.
- [ ] **Step 3: Write failing tests for making the order**, for a GHS 200 bag, NORMAL, quantity 2, commitment switch off:
  - the order has `isPreOrder: true`, `deliveryFee: 15`, `amountDueOnDelivery: 400`, `totalAmount: 415`, one line with its choices, and the estimated window for the slot
  - no stock is taken, and cancelling gives none back
  - 400 `NOT_A_PREORDER` for an in-stock product. Message: `Leather bag is in stock. Add it to your cart instead.`
  - a size must belong to the product, but its stock of 0 doesn't matter
  - 400 `ADDRESS_REQUIRED` without an address; the unpaid order limit and maintenance mode both apply
  - a full delivery window is still accepted
  - the same `Idempotency-Key` returns the first order
- [ ] **Step 4:** Implement `createDirectPreOrder(customerId, dto, idempotencyKey?)` and `previewPreOrder`. Put both routes above `:id`. Tests pass; commit.
- [ ] **Step 5: Write failing tests for paying and lapsing:**
  - the fee's `payment.successful` sets the window from `payment.paidAt` and the estimated window's slot, along with `originalWindowStart` and `preOrderDateSetAt`, then emits `preorder.scheduled`
  - a second event, or the payment of the balance, changes nothing
  - `settle` saves the provider's paid time when it gives one, otherwise the current time
  - the sweep dates any paid pre-order still without `preOrderDateSetAt`, in case the event was missed
  - unpaid at 47 hours it stays, and at 48 hours 31 minutes it is cancelled; the ordinary 30-minute expiry skips it
  - paying after 48 hours gives 409 `PREORDER_LAPSED`. Message: `The time to pay this fee has passed. Place the pre-order again if you still want it.`
  - moving the delivery before the fee is paid gives 409 `FEE_NOT_PAID`; after that the ordinary rule applies
  - the customer cancels: fee kept; Fastermall cancels: fee refunded
- [ ] **Step 6:** Implement. The date update is conditional on `preOrderDateSetAt: null`, so only one caller wins. Tests pass; commit.
- [ ] **Step 7: Notification, test first.** `preorder.scheduled` sends the title `Pre-order confirmed` and the body `Your order arrives on Thu 24 Dec, 10:00 AM – 12:00 PM. You pay GHS 400.00 when it arrives.` The ordinary "payment received" message is not sent for that fee. Commit.

### Task 5: Switch for custom requests, and docs

**Files:** Modify `settings.service.ts`, `dto/update-settings.dto.ts`, `preorders.service.ts`, `BUSINESS_LOGIC.md`, `BACKEND_WORK_LOG.md`, `QUESTIONS_FOR_GIDEON.md`. Test the settings and preorders specs.

**Interfaces (produces):** admin setting `customPreOrdersEnabled: boolean`, default `true`.

- [ ] **Step 1: Write failing tests:** when it is off, `POST /preorders` gives 409 `CUSTOM_PREORDERS_OFF` with `Update the app to pre-order.`; quotes already sent can still be accepted, declined and cancelled; when it is on, nothing changes.
- [ ] **Step 2:** Implement; tests pass; commit.
- [ ] **Step 3:** Update the docs: the new rules, the endpoints and error codes above for the app teams, and that `preOrderLeadDays` and `priceDelta` are no longer used. Commit.
- [ ] **Step 4: Final check.** `npx jest`, `npm run lint` and `npm run build` all pass. Read the migration once more: it only adds. Ask the user before pushing, because a push to `main` goes live and runs the migration.
