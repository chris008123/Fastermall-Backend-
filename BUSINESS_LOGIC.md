# Fastermall Business Logic

The rules this backend enforces, in plain English. Updated 2 Dec 2026 from the code on `main`.

- `README.md` covers setup.
- `APP_CHANGES.md` covers the API contracts for the app teams.
- `BACKEND_WORK_LOG.md` records what was built and when.
- `DEPLOYMENT.md` covers releasing.

This file explains **how the business works**. Each section names the file where the rule lives.

Money is in Ghana cedis (GHS), and every amount is worked out in whole pesewas so nothing drifts. Times are Ghana time, which is UTC all year.

---

## 1. Who uses the system

| Who | Signs in with | What they do |
| --- | --- | --- |
| **Customer** | Email + password (with an emailed code), or Google | Shops, orders food, sends laundry, pays, tracks, reviews, opens support tickets |
| **Delivery partner** | Staff login | Takes **food** deliveries, earns per delivery, cashes out |
| **Vendor** | Staff login | Manages their own food vendor's menu, options and photos |
| **Laundry staff** | Staff login | Moves their own laundry vendor's orders through the washing stages |
| **Admin** | Staff login | Runs everything: catalogue, orders, marketplace and laundry deliveries, refunds, payouts, settings, promotions, partners |

Customers and staff are separate account tables with separate logins (`identity/` and `staff/`).

---

## 2. The four businesses

### 2.1 Marketplace (products)

`marketplace/`, `orders/orders.service.ts`, `orders/commitment.ts`

- **Products** have:
  - a price and a stock count;
  - up to 5 photos, which an admin can crop on upload;
  - a rating (the old designs, `variants`, are no longer used and their price difference is ignored);
  - optional **sizes** (S, M, XL; 40, 41, 42), set by an admin per product (decided 9 Dec 2026):
    - each size has **its own stock**, and the product's stock is their total;
    - every size costs **the product's price**;
    - the customer **must pick a size**, and can't change it after ordering (cancel and order again);
  - optional **attributes** (Color, Material, anything; decided 16 Dec 2026, `marketplace/product-attributes.service.ts`):
    - at most 5 per product, sizes counting as one, with up to 30 options each;
    - every option costs **the product's price** and has **no stock of its own**; an admin switches off one that can't be had;
    - the customer **must pick one option from each**, and the names are copied onto the order (`OrderItem.attributes`);
  - **in stock or pre-order, never both** (`allowsPreOrder`): a pre-order product is made after someone orders it, so it and its sizes have no stock. Running out doesn't make a product pre-order;
  - a **weight class**, `massClass`: NORMAL, MEDIUM or HEAVY. An admin sets it, and it defaults to NORMAL.
- **Checkout**
  - Lines for the same product are merged.
  - At most 100 of one item.
  - Stock is checked and taken atomically: all lines or none.
- **Delivery window**: there are two windows a day, **MORNING 10–12** and **AFTERNOON 4–6** (`shared/utils/delivery-windows.ts`).
  - At checkout the customer **picks** one of six windows: the earliest available one and the five after it, so about three days.

    | Order placed | Earliest window |
    | --- | --- |
    | before 09:00 | same day, MORNING |
    | 09:00 – 14:59 | same day, AFTERNOON |
    | 15:00 or later | next day, MORNING |

  - **Admin limits:**
    - **Closed days:** weekdays closed every week (e.g. Sundays) and single dates (holidays). No windows are offered on them.
    - **Most orders per window** (`marketplaceWindowCapacity`, 0 = no limit). Each morning and afternoon counts on its own. A full window stops being offered.
    - Two customers can't both take the last place: one gets "that time just filled up".
    - Closing a day doesn't move orders already booked on it.
  - Any time not offered is refused. If the app sends no window (older apps), the earliest available one is used. If nothing is available, the order can't be placed.
  - Rescheduling: the customer may move to the chosen window or one of the next two windows on open days that still have room, until the current window starts and before pickup.
- **Paying: two ways, chosen by the admin switch `marketplaceCommitmentEnabled`**

  | | Switch off (default) | Switch on: **commitment** |
  | --- | --- | --- |
  | Delivery fee | Flat `marketplaceDeliveryFee` (default 5) | Fee of the **heaviest item's weight class, charged once**, less the seasonal discount |
  | Paid online at checkout | Items + delivery fee | **Only the delivery fee** |
  | Paid on delivery | Nothing | **The items, by Mobile Money** (cash may be added later) |

  - Commitment fees default to NORMAL 15, MEDIUM 30 and HEAVY 50. An admin can change the amounts and the seasonal discount (0–100 %).
  - **Example:** cups (NORMAL) + a fridge (HEAVY) + a fan (MEDIUM) gives a fee of 50, paid now. The items are paid on delivery.
  - **Order of events with the commitment:**
    1. The customer pays the fee.
    2. The order is confirmed, and the stock is held.
    3. The admin delivers.
    4. The customer pays the items by MoMo in the app.
    5. Only then can the admin mark the order delivered (`BALANCE_NOT_PAID` otherwise).
  - **The fee is the customer's commitment:** if the customer cancels, it is **kept** (items already paid are refunded). If Fastermall cancels (out of stock, say), the fee and any paid items are refunded automatically.
  - Items are paid on delivery by **Mobile Money or card**, both through Paystack. Never cash.
  - The switch stays **off until the customer app can pay the items on delivery**.
- **Who delivers**: admins, not partners. An admin accepts the job (only once the order is paid) and marks it delivered.
- **Reviews**: one per customer per product, allowed only after an order containing it was delivered.
- **Pre-ordering a pre-order product** (decided 16 Dec 2026, `orders.service.ts` `createDirectPreOrder`, `orders/preorder-window.ts`)
  - No quote: one product in any quantity, outside the cart, as a marketplace order with `isPreOrder`.
  - The **commitment fee** (the weight class's fee, less the seasonal discount) is paid now and the price **on delivery**, whatever `marketplaceCommitmentEnabled` says.
  - It arrives **3 days after the day the fee is paid**, Ghana time, morning or afternoon as the customer chose. A closed day moves it to the next open one. Until the fee is paid the window is only an estimate (`preOrderDateSetAt` is null) and can't be moved.
  - A full delivery window doesn't block it, but it counts towards the limit for other orders.
  - The fee is due within **48 hours** or the order is cancelled. Unpaid ones count towards the unpaid order limit.
  - The customer cancels: the fee is **kept**, even if the delivery is late. Fastermall cancels: refunded.
- **Pre-orders by request and quote** (`preorders/`, being replaced by the above; new ones stop when an admin switches `customPreOrdersEnabled` off)
  - The customer asks for a product design or something fully custom.
  - An admin quotes a price and a date, and the customer accepts or declines.
  - **Paying for an accepted quote** (decided 12 Dec 2026, built 14 Dec 2026; accepting makes a marketplace commitment order linked by `Order.preOrderId`, not taken from stock; the request follows the order and becomes `EXPIRED` if the fee is not paid by `payBy`, see `preorders/preorder-payment.ts`): it works like a commitment order. The fee is set by the weight class the admin picks when quoting, and it is paid within 48 hours of accepting. The quoted price is paid on delivery. Delivery is within 3 days of paying the fee, in a window the customer picks. If the customer cancels, even after the 3 days, the fee is kept. If Fastermall cancels, everything is refunded. This always applies, whatever `marketplaceCommitmentEnabled` says. Details: `QUESTIONS_FOR_GIDEON.md` questions 6-10.

### 2.2 Food

`food/`, `food/menu-options.ts`, `orders/`

- **Vendors** have menus. Each vendor sets its **own delivery fee**.
- **Photos**: vendors and dishes each have one photo, with a thumbnail. An admin or the vendor's own account uploads it and can crop it.
- **One food order = one vendor.** Unavailable items are refused.
- **Options** (for example Gɔbɛ: beans portion, plantain, extras)
  - Each group has a minimum and maximum number of picks.
  - Each option can be taken 1 to `maxQuantity` times.
  - Prices are worked out on the server.
- **Total** = items + options + the vendor's delivery fee, **paid in full online**.
- **No delivery window.** Food goes out straight away.
- **Who delivers**: delivery partners (section 4).
  - The job is offered to riders **only once the order is paid**.
  - The customer gives the rider a **6-digit handover code**, and only that code marks the food delivered.
- **Rating the rider** (`logistics/rider-ratings.service.ts`): 1 to 5 stars and an optional comment, once per delivered order, within 7 days. It can't be changed.
  - The rider sees only their average and how many ratings, and only from 5 ratings on.
  - Admins see every rating and can remove abusive ones (the customer can't rate that delivery again). Nothing automatic follows a low rating.

### 2.3 Laundry

`laundry/`, `shared/utils/laundry-windows.ts`, `laundry/settlement.ts`

- **Vendors**
  - Customers see APPROVED vendors only, open ones first, then best rated.
  - There is **one vendor for now**, `fastermall-laundry`.
- **One laundry order = one vendor.**
- **Total** = items + a pickup fee when the customer chooses pickup mode (`laundryPickupFee`, default 5).
- **Collection and return happen only 5–8 PM.** The server sets the times; the app can't choose them.

  | Order placed | Collected | Returned |
  | --- | --- | --- |
  | before the cut-off (`laundryPickupCutoffHour`, default 17:00) | 5–8 PM **today** | 5–8 PM **tomorrow** |
  | at or after the cut-off | 5–8 PM tomorrow | 5–8 PM the day after |

  - Clothes brought to the counter are also only accepted 5–8 PM.
  - Staff get each evening's run sheet: what to collect and what to return.
- **Stages (13)**: PICKUP_REQUESTED → RECEIVED → INSPECTED → TAGGED → WASHING → DRYING → IRONING → FOLDING → QUALITY_CHECK → PACKAGED → READY_FOR_DELIVERY → OUT_FOR_DELIVERY → COMPLETED.
  - The customer is told at each stage.
- **Unpaid orders expire**: after 30 minutes with no payment started, or 2 hours with one started, the order becomes **CANCELLED**.
  - The customer is told.
  - The order can no longer be paid or worked on.
  - Staff can't set CANCELLED themselves.
- **Delivery**
  - Admins run collection and return.
  - The job is created **after payment succeeds**.
- **Commission**
  - Fastermall keeps the vendor's `commissionRate` % of the **washing price**. The pickup fee is all Fastermall's. The vendor earns the rest.
  - Each order keeps the rate in force when it was placed.
  - **Example:** washing GH₵ 100 at 15 % means Fastermall keeps 15 and the vendor earns 85.
  - Only COMPLETED orders that weren't refunded count.
  - Admins see a statement (period totals, what the vendor is owed) and record payouts. A payout can't exceed what is owed.
  - **Fastermall Laundry is Fastermall's own service, so its rate is left empty** (no commission). Its statement shows total washing income. Set a rate only for an outside laundry that Fastermall pays.
  - Customers never see the split.
- **Reviews**: one per customer per vendor, allowed only after a COMPLETED order with that vendor.

---

## 3. Orders and payments

### 3.1 Order life (`orders/order-status-rules.ts`)

```
PENDING → CONFIRMED → PREPARING → OUT_FOR_DELIVERY → DELIVERED
                (CANCELLED allowed any time before DELIVERED)
```

- Orders only move forward.
- DELIVERED, CANCELLED and REFUNDED are final.
- REFUNDED is never set by hand; an admin refunds the *payment*.
- Cancelling before the order goes out puts the stock back, once.

### 3.2 Customer cancelling

- Allowed while **PENDING or CONFIRMED**.
- Anything paid is refunded automatically through Paystack.
- If Paystack refuses, admins see the payment in `needsRefund` and are alerted.

### 3.3 Paying (`payments/`)

- **Online only, through Paystack: Mobile Money or Card.** Cash was removed in Nov 2026.
- A PENDING payment is created with the order. Its amount is what is due **at checkout**:
  - the full total;
  - or, for a commitment order, just the delivery fee.
- **Commitment orders have a second payment** for the items, paid on delivery, by MoMo only.
- **Confirmation**
  - The webhook signature is checked.
  - The result is re-confirmed with Paystack.
  - If the amount doesn't match, the payment is refused.
  - Only the first confirmation counts.
- **A paid order is what releases the delivery** to riders and admins.
- **Unpaid orders expire** (marketplace, food and laundry) after `ORDER_PAYMENT_TIMEOUT_MINUTES` (default 30) with no payment started, or after 2 hours with one started (`ORDER_STARTED_PAYMENT_TIMEOUT_MINUTES`).
- **At most 2 unpaid orders** per customer at once (`ORDER_MAX_UNPAID`); a third is refused with `TOO_MANY_UNPAID_ORDERS` until one is paid or cancelled.
  - Stock is returned.
  - A cancelled order can't be paid (`ORDER_CANCELLED`).
- **Refunds** (admin): only for SUCCESSFUL payments, claimed first so two admins can't both send one.

### 3.4 Safety on every order

- **Idempotency-Key**: a retried checkout returns the original order and never creates a second one.
- **Maintenance mode** blocks new orders.
- A saved address is **copied** onto the order, so later edits don't move it.

---

## 4. Deliveries and partners (`logistics/`)

### 4.1 Who does which delivery

| Order type | Done by | Finished by |
| --- | --- | --- |
| Food | Delivery partner | Customer's 6-digit handover code |
| Marketplace | Admin | Admin marks delivered (commitment orders: only after the items are paid) |
| Laundry | Admin | Admin marks delivered |

### 4.2 Delivery stages

```
ASSIGNED → EN_ROUTE_TO_PICKUP → (PAY_VENDOR) → PICKED_UP → EN_ROUTE_TO_CUSTOMER → DELIVERED
                    FAILED allowed from any in-progress stage
```

- When a delivery FAILS, the partner can give a **reason**, which is stored. Every admin is alerted to cancel, refund or send it out again.

### 4.3 Taking a job

- **Paid first**: nobody sees or accepts a job whose order isn't paid (`shared/utils/dispatch-ready.ts`).
- **Who is alerted**
  - Online, active partners are alerted to paid **food** jobs only.
  - Admins see every paid, unclaimed job.
- **Claiming**: two taps at once means exactly one wins.
- **Limit**: a partner can hold at most **3** unfinished food jobs (`MAX_ACTIVE_FOOD_DELIVERIES`).
- **Documents gate** (`partnerDocumentsRequired` setting)
  - When on, a partner can't go online or accept jobs until their ID and photo are approved. Motorcycle partners also need a licence, registration and insurance.
  - Documents are **virus-scanned** with ClamAV when `CLAMAV_HOST` is set. Infected files are deleted and refused.
- **Demand board**: partners see the busiest restaurants in the last hour, the jobs waiting at each, and the usual busy hours. There is no map and no customer data.

### 4.4 Handover code

- The code is checked only after pickup.
- 5 wrong tries lock the job for 5 minutes.
- Only the first correct entry completes the delivery.

### 4.5 Partner money (`logistics/wallet.service.ts`, `admin/`)

- **Earnings**: a **flat amount per completed delivery**, set by the admin (`partnerEarningPerDelivery`, default GH₵ 15).
- **Balance** = earned − cash-outs that are PENDING or PAID − payouts an admin recorded by hand. A FAILED cash-out gives the money back.
- **Cash-out**
  - The minimum is `CASH_OUT_MIN_PESEWAS` (default GH₵ 10).
  - The balance is locked while it is checked.
  - An admin sends the money and marks the cash-out PAID or FAILED.
  - **PAID needs the transaction id** of the transfer, which the partner sees too. Payouts recorded by hand need one as well, unless paid in cash.
  - **Above GHS 200** (`CASH_OUT_SECOND_APPROVAL_ABOVE_PESEWAS`), a second admin must approve the cash-out first, and the approver can't be the one who marks it paid.

### 4.6 Becoming and leaving

1. **Becoming a partner**: apply (18+), get approved by an admin, receive an emailed setup code (7 days), then set your own password.
2. **Leaving** (`partner-account.service.ts`)
   - A partner can **export all their data** at any time.
   - A partner can **ask to delete their account** with their password. It is deleted **48 hours later**, and they can cancel any time before then.
   - If they are still owed money, **it is paid out first** (changed 4 Dec 2026): asking creates one last cash-out of the whole balance (no minimum, no fee) to their mobile money number, and the account is only deleted once an admin has paid it. Nothing is written off.
   - The request is refused while they are carrying a delivery, or if they have no mobile money number saved and are owed money.
   - At deletion, personal details, documents (files too), devices, notifications and the application are wiped. Deliveries and money records stay for the books.
   - **Only an admin can delete at once**, and only through deliberate steps: a summary of what will happen, the partner's name typed exactly, "I understand", a reason and the admin's own password (a 5-minute confirmation). Not while the partner is still owed money.
   - A deleted account can't be reactivated.

---

## 5. Accounts and security

| Rule | Customers (`identity/`) | Staff (`staff/`) |
| --- | --- | --- |
| Email code lifetime | Sign-up 10 min, reset 15 min | Reset 15 min |
| Wrong-code limit | 5, then the code is thrown away | 5 |
| Wrong-password lockout | — | 5 tries, then locked for 15 min |
| "Does this email exist?" | Never revealed | Never revealed |
| Sessions | JWT | One session per device; refresh tokens work once |
| Delete own account | Yes (personal fields wiped) | Delivery partners (section 4.6) |

- Changing an admin's password or email needs the acting admin's own password.
- Two-factor login is **not built** (skipped for now).

---

## 6. Admin-controlled settings (`settings/settings.service.ts`)

| Setting | Default | Effect |
| --- | --- | --- |
| `marketplaceDeliveryFee` | 5 | Flat marketplace fee (when the commitment is off) |
| `marketplaceCommitmentEnabled` | off | Pay the fee now and the items on delivery (section 2.1) |
| `commitmentFeeNormal` / `Medium` / `Heavy` | 15 / 30 / 50 | Commitment fee per weight class |
| `commitmentDiscountPercent` | 0 | Seasonal discount on the commitment fee |
| `marketplaceWindowCapacity` | 0 (no limit) | Most marketplace orders per delivery window |
| `marketplaceClosedWeekdays` | none | Weekdays with no marketplace deliveries (0 = Sunday) |
| `marketplaceClosedDates` | none | Holidays with no marketplace deliveries |
| `laundryPickupFee` | 5 | Added when a laundry order is collected |
| `laundryPickupCutoffHour` | 17 | Laundry ordered before this hour is collected the same evening |
| `partnerEarningPerDelivery` | 15 | A partner's pay per completed delivery |
| `maintenanceMode` / `maintenanceMessage` | off | Blocks new orders |
| `whatsappContactNumber` | empty | "Contact us" link |
| `partnerDocumentsRequired` | off | Documents gate for partners |

If the settings table can't be read, the defaults are used, so ordering never stops.

---

## 7. Customer engagement

- **Notifications**: every status change is stored in the app and pushed. Broadcasts go to an audience. Partners' notification switches are respected.
- **Promotions**: scheduled popups with themes and animations. Announcing one pushes it at most once every 12 hours.
- **Support**: customers and partners open tickets; CLOSED tickets refuse replies.
- **Addresses**: up to 20 per customer, with one default.
- **FAQ and legal pages**: published by admins.

---

## 8. Still open

- Partner app items R4: vendor payout amounts. Restaurant pay-back (7 Dec 2026) and customer ratings (16 Dec 2026) are built.
- Picking a product design in normal checkout: the owner is asking Gideon (4 Dec 2026).
- Wallet, loyalty points, email/SMS notifications, Nsano, a separate delivery price and vendor integration: **paused** (4 Dec 2026).
- Two-factor login (skipped for now).
- The December migrations need a run on a copy of the database before going live.
