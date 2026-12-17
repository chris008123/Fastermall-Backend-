# Variable Products and Pre-orders: Admin Console Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins create simple or variable products, choose in stock or pre-order, and see customers' choices and pre-orders on orders.

**Architecture:** Parsing and checks go in `src/lib` as plain functions with tests, as sizes do. The editor for attributes is its own component, because `Commerce.tsx` is already about 1,290 lines. The backend is live; nothing there changes.

**Tech Stack:** React 19, Vite, TanStack Query, Node's test runner.

**Spec:** `docs/superpowers/specs/2026-12-16-variable-products-and-preorders-design.md`. Endpoints and error codes: `APP_CHANGES.md`, "Variable products and pre-orders without a quote". Both are in the backend repo.

**Repo:** `C:\Users\user\Desktop\FastermallWeb\Fastermall-Admin`, branch `feat/variable-products` from `main`. Paths below are relative to it.

## Global Constraints
- A product is in stock or pre-order, never both. Pre-order products show no stock boxes, and neither do their sizes.
- Every option costs the product's price. No price field on options.
- At most 5 attributes, sizes counting as one; 30 options each; names 1 to 30 characters; no repeats ignoring case; not "Size". Each attribute has at least one option switched on.
- Option photos are picked from the product's own photos, never uploaded or typed as a link.
- Nothing is sent that the backend doesn't know: it refuses unknown fields.
- Wording: "In stock", "Pre-order (made after ordering)", "Simple", "Variable".
- Small commits, the user as only author, no co-author line. Nothing is merged or pushed without the user's yes.

## Review Focus
- Switching a product with stock to pre-order: the admin is warned, with the number, before the stock is lost. (Task 3)
- Switching Variable to Simple with choices saved: asks first, then removes attributes and sizes. (Task 3)
- The product is created, but its photos or choices then fail to save: the admin is told what is missing, and trying again doesn't create it twice. (Task 3)
- A size stock typed while the saved product is still pre-order: the box isn't there, so it can't be lost silently. (Task 3)
- An unpaid pre-order's delivery day: shown as not set yet, not as a date staff would plan around. (Task 4)

---

### Task 1: Reading and checking attributes

**Files:** Create `src/lib/productAttributes.ts`, `src/__tests__/productAttributes.test.ts`. Modify `src/lib/contracts.ts`, `src/lib/endpoints.ts`, `src/hooks/useMarketplace.ts`, `src/__tests__/backend-sync.test.ts`.

**Interfaces (produces):**
- In `contracts.ts`: `ProductAttribute = { id: string; name: string; options: ProductOption[] }`, `ProductOption = { id: string; label: string; isActive: boolean; imageId: string | null; imageUrl: string | null }`, `Product.attributes: ProductAttribute[]` (`[]` when missing), `parseAttributes(raw: unknown): ProductAttribute[]`
- In `productAttributes.ts`:
  - `OptionRow = { id?: string; label: string; imageId: string | null; isActive: boolean }`, `AttributeRow = { id?: string; name: string; options: OptionRow[] }`
  - `checkAttributes(rows: AttributeRow[], hasSizes: boolean): { attributes?: AttributeRow[]; error?: string }`, names trimmed and single-spaced, case kept
  - `toAttributeRows(attributes: ProductAttribute[]): AttributeRow[]`
  - `isVariable(p: Pick<Product, 'attributes' | 'sizes'>): boolean`
- `ENDPOINTS.marketplaceProductAttributes(id)`, used with `GET` and `PUT`
- `useProductAttributes(id: string)` reads every option, switched-off ones included; `useSetProductAttributes()` takes `{ id, attributes }` and refreshes that and the product list

- [ ] **Step 1: Failing tests:** options parse with a missing photo as null; a product without `attributes` gives `[]`; `checkAttributes` cleans "  Dark  brown " to "Dark brown" and keeps ids, photos and on/off; one test per limit in Global Constraints, each error naming the attribute or option; 5 attributes pass without sizes and fail with them.
- [ ] **Step 2:** `npm test` fails on the missing module.
- [ ] **Step 3:** Implement, and add the endpoint to `USES` in the backend sync test.
- [ ] **Step 4:** `npm run typecheck` and `BACKEND_DIR=<backend> npm test` pass. Commit.

### Task 2: Attributes editor

**Files:** Create `src/components/ProductAttributes.tsx`. Modify `src/screens/Commerce.tsx`: remove `ProductDesigns` and `DesignForm`. Remove from `usePreorders.ts`, `contracts.ts`, `endpoints.ts` and the tests whatever only those used.

**Interfaces:**
- Consumes: Task 1.
- Produces: `<AttributesEditor rows={AttributeRow[]} onChange={(rows) => void} photos={ProductImage[]} disabled={boolean} error={string | null} />`, which holds no state of its own and saves nothing, so the add and edit forms can both use it.

- [ ] **Step 1:** Build it: name per attribute, add, remove, move up and down; options with name, on/off switch, photo picker and remove. With no photos yet, the picker says "Add photos to the product first". Icon buttons have labels, as in the sizes section.
- [ ] **Step 2:** Remove designs. `grep -rn "Variant" src` finds nothing.
- [ ] **Step 3:** Typecheck, tests and build pass. Commit the removal and the editor separately.

### Task 3: Product form and list

**Files:** Create `src/lib/productForm.ts`, `src/__tests__/productForm.test.ts`. Modify `src/screens/Commerce.tsx`, `src/hooks/useMarketplace.ts`, `src/lib/productSizes.ts`.

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces, in `productForm.ts`:
  - `productKindFields(preOrder: boolean, stock: number, hasSizes: boolean, before?: Product): { allowsPreOrder?: boolean; stock?: number }`
  - `stockWarning(before: Product | undefined, preOrder: boolean): string | null`
- `checkSizes(rows, { withStock: boolean })`: without stock, the stock text is ignored and 0 is sent

- [ ] **Step 1: Failing tests:**
  - in stock without sizes sends `stock`; with sizes it doesn't
  - pre-order sends `allowsPreOrder: true` and never `stock`
  - a product that was and stays in stock sends no `allowsPreOrder`; one going back to in stock sends `false`, plus `stock` when it has no sizes
  - `stockWarning` for 5 in stock: `This sets the stock to 0 (now 5) and stops normal orders. The stock doesn't come back if you change it back.` It is null for a new product, for stock 0 and for one that is already pre-order
  - `checkSizes` without stock accepts an empty stock box and sends 0
- [ ] **Step 2:** Implement; tests pass; commit.
- [ ] **Step 3: The form:**
  - "How it is sold": In stock, or Pre-order (made after ordering), with the line "Customers pay a fee now and the full price when it arrives, 3 days after paying." Replaces the pre-order switch and the usual-days box. `preOrderLeadDays` is no longer sent.
  - "Choices": Simple or Variable. Variable shows sizes and the attributes editor, when adding a product too.
  - Saving a change to pre-order shows `stockWarning` in a confirm box first.
- [ ] **Step 4: Saving a new product:** create, then photos, then sizes, then attributes. Once it is created the form switches to editing that product, so a later failure says `<name> was added, but its <photos, sizes or choices> didn't save` and trying again only repeats what failed. Option photos can be picked once the product has photos.
- [ ] **Step 5: Editing:** sizes and attributes keep their own Save buttons, like sizes today. Size stock boxes follow the product as saved; if "How it is sold" was changed but not saved, the section says "Save the product first". Changing Variable to Simple asks "Remove all choices from <name>?", then saves both lists empty.
- [ ] **Step 6: The list:** a pre-order product shows "Made to order" in place of its stock and a "Pre-order" badge in place of In stock / Out of stock. The name shows the number of choices, such as "Color, Material, 3 sizes".
- [ ] **Step 7:** Typecheck, tests and build pass. Commit in pieces.

### Task 4: Orders

**Files:** Modify `src/lib/contracts.ts`, `src/lib/productSizes.ts`, `src/screens/Orders.tsx`. Test `productSizes.test.ts`, `admin-contracts.test.ts`.

**Interfaces (produces):** `OrderLine.choices: string[]` (the option names, in order); `AdminOrder.isPreOrder: boolean`; `AdminOrder.preOrderDateSet: boolean`; `withChoices(line): string` replaces `withSizeLabel`.

- [ ] **Step 1: Failing tests:** `withChoices` gives "Bag · XL · Brown · Leather", "Shirt · XL" and "Mug"; a line or order from an older backend gives no choices and `isPreOrder: false`; malformed `attributes` are skipped, not an error.
- [ ] **Step 2:** Implement; tests pass.
- [ ] **Step 3:** Order list and detail: a "Pre-order" badge. While the date isn't set, the delivery window reads "Set when the fee is paid" instead of a date. The detail shows the choices on each line.
- [ ] **Step 4:** Typecheck, tests and build pass. Commit.

### Task 5: Custom requests switch, and wrap-up

**Files:** Modify `src/lib/contracts.ts`, `src/components/DeliveryRulesCard.tsx`, `src/screens/Preorders.tsx`, `src/components/layout.tsx`, `ADMIN_WORK_LOG.md`. Test `admin-contracts.test.ts`.

**Interfaces (produces):** `PlatformSettings.customPreOrdersEnabled: boolean | null`, null on an older backend.

- [ ] **Step 1: Failing test** for the setting on, off and missing. Implement.
- [ ] **Step 2:** The settings card gets "Custom pre-order requests" with Turn on / Turn off. Turning off asks first: `Customers on the old app can't send new requests and are told to update. Do this once the new app is out. Requests already sent carry on.` Hidden when null.
- [ ] **Step 3:** The Pre-orders screen becomes "Custom requests", with a line saying pre-orders of products are on the Orders screen.
- [ ] **Step 4:** Work log entry. Typecheck, `BACKEND_DIR=<backend> npm test` and build pass. Commit.
- [ ] **Step 5: Look at it running** against a stand-in backend with made-up data, never the live one: add a variable product, switch one to pre-order, open an order with choices, at desktop and phone width. Then the final review, and ask the user before merging, because `main` is what gets released.
