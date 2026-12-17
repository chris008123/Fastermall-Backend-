# Questions for Gideon

Written 8 Dec 2026. Four features can't be built until these are answered. Each question has a suggested answer: if it is right, "yes" is enough.

---

## 1. Sizes for marketplace products (XL, XXL…)

**Today:** a product has one price and one stock count. There are no sizes.

1. **Which products have sizes?** Suggested: any product the admin chooses, and the admin types that product's own list (S, M, L, XL for a shirt; 40, 41, 42 for shoes).
2. **Is stock counted per size?** For example 3 left in XL and 0 in M, so M shows as sold out. Suggested: yes. The alternative is one stock count for the whole product, which is simpler but lets a customer order a size that isn't there.
3. **Can a size cost more?** For example XXL is GH₵ 5 more. Suggested: no, every size costs the same.
4. **Must the customer choose a size before adding to the cart?** Suggested: yes, for every product that has sizes.
5. **Can the customer change the size after ordering?** Suggested: no. They cancel and order again while the order can still be cancelled.

**Answered (decided and built 9 Dec 2026, on the suggested answers):**
1. Any product the admin chooses, each with its own list of sizes (up to 30).
2. Yes. Stock is counted per size, the product's stock is their total, and a size with none left shows as sold out.
3. No. Every size costs the product's price.
4. Yes. A product with sizes can't go in the cart without one.
5. No. They cancel and order again; cancelling puts that size's stock back.

## 2. Paying for a pre-order

**Today:** the customer asks for something, an admin answers with a price and a date, and the customer accepts or declines. Accepting only records the agreement. Nothing is paid and no delivery is created.

6. **Deposit or full payment?** Suggested: full payment. If a deposit, what share (for example half), and is the rest paid on delivery?
7. **When must they pay?** Suggested: straight after accepting, and the quote lapses if it isn't paid within 48 hours.
8. **If the customer cancels after paying, what do they get back?** Suggested: everything, until an admin marks the order as "being made". After that, nothing (or the deposit is kept).
9. **If Fastermall can't deliver it, or is late?** Suggested: a full refund if Fastermall cancels. For lateness, the customer may cancel for a full refund once the promised date has passed.
10. **How does it reach the customer?** Suggested: like a marketplace order. An admin delivers it, the customer picks a delivery window when it is ready, and the normal delivery fee is added to the quoted price.

**Answered (decided 12 Dec 2026, built 14 Dec 2026): pre-orders work like commitment orders.** The 48 hours count from accepting; the fee must also be paid before the chosen delivery window starts.
6. The customer pays a **commitment fee** now and the quoted price **on delivery** (Mobile Money or card). When quoting, the admin picks the weight class (NORMAL, MEDIUM or HEAVY); the fee follows the same table and seasonal discount as marketplace orders. This applies **always**, even when the marketplace commitment switch is off.
7. The fee is paid after accepting the quote. If it isn't paid within **48 hours**, the quote lapses.
8. Customer cancels: the fee is **kept** (anything else paid is refunded), as with commitment orders.
9. Fastermall cancels or can't deliver: the fee and anything paid are refunded automatically. **Lateness alone doesn't change this**: a customer who cancels after the 3 days still loses the fee.
10. Delivered **within 3 days of paying the fee** (this replaces the quote's date). The customer picks a delivery window within those 3 days; an admin delivers.

## 3. Rider pay

**Today:** a rider earns a flat amount per completed food delivery (GH₵ 15, an admin can change it). The rider pays the restaurant from their own money and is paid back the food total. The customer pays whatever delivery fee the restaurant has set.

11. **Is the flat amount right when the customer's delivery fee is different?** If a restaurant's delivery fee is GH₵ 8, the customer pays 8 and the rider still earns 15, so Fastermall covers the other 7. Suggested: decide between (a) keep the flat amount, or (b) the rider earns the delivery fee the customer paid.
12. **Should customers rate the rider after a delivery?** Suggested: yes, 1 to 5 stars, optional, and the rider sees only their average.
13. **If yes, does a low rating lead to anything?** Suggested: nothing automatic. Admins can see it and decide.
14. **Will riders keep paying restaurants from their own money?** Suggested: yes for now. The alternative is Fastermall paying restaurants itself, which needs agreed payment times with each restaurant.

**Answered (decided and built 16 Dec 2026):**
12. Yes, for food deliveries (the only ones riders do): 1 to 5 stars and an optional comment, once per order, within 7 days. The rider sees only their average, and only once they have 5 ratings.
13. Nothing automatic. Admins see every rating and decide; they can remove abusive ones.

## 4. Choosing a design at normal checkout

**Today:** a product can have designs, each with a name, a photo and a price difference. A customer can only ask for a design through a pre-order. In the normal cart they buy the plain product.

15. **Should a customer be able to pick a design and buy it straight away?** Suggested: yes, for designs that are in stock.
16. **Is stock counted per design?** Suggested: yes. A design with no stock shows a "pre-order" button instead of "add to cart".
17. **Is the price the product price plus the design's difference?** That is how designs are priced today. Suggested: yes.
18. **When a product has both designs and sizes, does the customer choose both?** For example "red, XL". Suggested: yes, and stock is counted for each pair. This is the most work of everything here, so say if designs and sizes never appear on the same product.

**Answered (decided 16 Dec 2026, backend built 17 Dec 2026):** see `docs/superpowers/specs/2026-12-16-variable-products-and-preorders-design.md`.
15. Yes. In-stock items are paid for in full at checkout. Pre-orders need no quote: the customer pays the **commitment fee** now and the full price **on delivery**, exactly **3 days** after paying the fee. A product is either in stock or pre-order (made after ordering), never both; the admin chooses. Custom requests will be hidden.
16. No. Sizes keep their own stock, as today.
17. No. Every design costs the product price.
18. Yes. Products can have any attributes (color, size and others), and the customer chooses one option from each.
