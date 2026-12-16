# Variable products and direct pre-orders: design

Approved 16 Dec 2026, with in-stock and pre-order items kept completely separate. Answers questions 15 to 18 in `QUESTIONS_FOR_GIDEON.md`. It replaces the quote step and the "within 3 days" rule (questions 6 to 10) for new pre-orders.

**Why:** customers should be able to choose exactly what they want (color, size and so on) and pre-order it from the marketplace without waiting for a quote. Pre-orders exist because some items are only made once someone orders them, so they take days; in-stock items are ready to go.

## What was decided
- The admin makes a product **simple** (nothing to choose) or **variable**. A variable product has any attributes the admin adds (Color, Size, Material...), each with its own options.
- The customer chooses one option from every attribute. This applies to in-stock items and pre-orders.
- Every option costs the product's price.
- Stock is not counted per design. Sizes keep their own stock, as today.
- A product is either **in stock** or **pre-order**, never both. The admin chooses which. Custom requests are hidden.
- A pre-order needs no quote. The customer pays the commitment fee now and the full price when it arrives.
- It arrives exactly 3 days after the fee is paid. The customer is told this before paying.
- In-stock items are still paid for in full at checkout.

## Variable products

**Admin.** The product form, for adding and editing, has a Simple / Variable choice. Variable shows the attributes:

```
Color      [Black x] [Brown x] [Red: off]      + option
Size       [M  stock 4] [XL  stock 2]          + option
Material   [Leather x] [Canvas x]              + option
                                         + add attribute
```

- An option can have a photo, picked from the product's own photos.
- An option can be switched off without deleting it, for example when Red runs out.
- Size is the one attribute with stock per option, on in-stock products only. The product's stock stays the total of its sizes.
- This replaces the separate designs section and its price difference.
- *Our call:* up to 5 attributes and 30 options each, names up to 30 characters, no repeated names. A variable product needs at least one attribute, and each attribute at least one option switched on.

**Customer.**
- The product page shows each attribute as a row of buttons. Choosing an option with a photo shows that photo.
- The order buttons ask for anything not yet chosen.
- The same product with different choices is two lines in the cart.
- Cart, checkout, order page and "order again" show the choices, for example "Brown, XL, Leather". "Order again" asks for a new choice if one is gone.

**Server.**
- It checks that every attribute has exactly one option, and that the option is switched on and belongs to the product.
- The names are copied onto the order, so later edits don't change old orders. Staff see them on the order.

## Pre-orders

**In the marketplace**

| Product | Tag | Customer can |
|---|---|---|
| In stock, some left | none | Add to cart or buy now |
| In stock, none left | Out of stock | Nothing until it is restocked |
| Pre-order | Pre-order | Pre-order only |

- The admin picks "In stock" or "Pre-order (made after ordering)" on the product form. This replaces the "Can be pre-ordered" switch.
- A pre-order product has no stock count, and neither do its sizes. The form hides the stock boxes.
- An in-stock product that runs out does **not** become a pre-order.
- The server refuses a pre-order for an in-stock product, and a normal order for a pre-order product.
- *Our call:* the admin can change a product from one to the other. Orders already placed are not affected. Going back to in stock, the admin enters the stock again.

**Ordering**
1. The customer chooses the options and a quantity, and taps Pre-order.
2. They pick an address, and morning (10:00 to 12:00) or afternoon (16:00 to 18:00).
3. They see the message below and pay the fee.
4. On delivery they pay the full price by Mobile Money or card.

> Pay a GHS 15 commitment fee now. Your order arrives on Sat 19 Dec, 3 days after you pay. You pay GHS 200 when it arrives. If you cancel, the fee is not refunded.

A short version is on the product page. The order page shows the date and what is left to pay.

**The date**
- It is 3 calendar days after the day the fee is paid, in Ghana time: pay on Monday at any hour, arrives on Thursday.
- It is set when the payment succeeds. Before that the app shows the date for paying today.
- If that day is closed for deliveries, it moves to the next open day, and the customer sees that date before paying.
- The customer gets a notification with the final date after paying.
- *Our call:* a full delivery window doesn't move or block a pre-order, because the date is a promise. Pre-orders still count towards the limit for other orders.
- *Our call:* the customer can still move the delivery to one of the next two windows, as with any marketplace order.

**Fee and rules**
- The fee follows the product's weight class (GHS 15, 30 or 50 today, less any seasonal discount), once per order. It applies whatever the marketplace commitment switch says.
- An admin must confirm the weight class before a product can be set as pre-order.
- Unchanged: the fee must be paid within 48 hours or the order lapses. The fee is kept if the customer cancels, even if the delivery is late. Everything is refunded if Fastermall cancels.
- *Our call:* unpaid pre-orders now count towards the limit on unpaid orders, since no admin checks them first.
- *Our call:* one product per pre-order, with any quantity. Pre-orders don't go in the cart, because the cart is paid in full.

**What goes away**
- The app hides custom requests, "My own design" and the request form. The Pre-orders page shows the customer's pre-orders and a button to the items that can be pre-ordered.
- The "usual days" setting goes, since it is always 3.
- Requests and quotes already in progress finish under the old rules.
- The backend code for custom requests stays, behind an admin setting. It is on at first, and switched off once the new app is out.

## Approaches
**Storing the choices**
1. **Attributes and options as their own records, with sizes kept where they are (picked).** Options can be switched off one by one, size stock keeps working, and older apps still understand sizes.
2. A record for every combination ("Brown, XL, Leather") with its own stock: the usual way when stock is counted per combination, which was decided against. Far more for admins to fill in.
3. One block of text on the product: quickest, but weak checks and hard to change safely.

**Making the pre-order**
1. **A marketplace order marked as a pre-order (picked).** It reuses the fee, pay-on-delivery, cancel and refund rules, and shows up with the customer's other orders.
2. A pre-order request that is quoted automatically: keeps a quote step nobody needs.

## Order of work
1. **Backend first.** The new parts are added beside the old ones, so current apps keep working.
2. **Admin console:** attributes, choices on orders, a pre-order mark on orders, the custom requests setting.
3. **Customer app:** choices, tags, pre-order checkout, hidden custom requests. Needs a new app build.
4. **Then** add attributes to real products, switch off custom requests, and ask older apps to update.

Until a customer updates, the server refuses their order for a product with attributes other than size, and asks them to update the app. That is why real products wait for step 4.

On 16 Dec 2026 none of the 12 live products had a size, an active design or pre-order switched on, so no live product needs converting. They all start as in stock.

## Checks
- Choices: missing, switched off, from another product, and two choices of one product in the cart.
- Date: paid just before and after midnight, paid a day late, closed days, a payment confirmed late.
- Separation: a pre-order for an in-stock product and a normal order for a pre-order product are both refused.
- Money: fee only at first, full price on delivery, customer cancels, Fastermall cancels, unpaid after 48 hours.
- Old app versions: simple products and products with sizes still order normally.

## Not doing
Different prices per option, stock per combination, pre-orders in the cart, commitment fees for in-stock items, customer photos on pre-orders.

## Left to the builder
Endpoint and field names, and layout within each app's existing style.
