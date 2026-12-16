# Rider ratings: design

Approved 16 Dec 2026. Answers questions 12 and 13 in `QUESTIONS_FOR_GIDEON.md`.

**Why:** Fastermall can see which riders do well and which don't (our reading; approved with the design).

## Rules
- Food deliveries only: admins deliver marketplace and laundry orders.
- The customer gives 1 to 5 whole stars and an optional comment (up to 1000 characters). Rating is optional.
- One rating per delivered order, within 7 days of delivery. It can't be changed afterwards. Failed or cancelled deliveries can't be rated.
- The rider sees only their average and the number of ratings, and only from 5 ratings on. Never comments or single ratings, including in notifications or delivery lists.
- Admins see each rider's average, and every rating with its order, customer and comment. They can remove abusive ones; a removed rating can't be given again.
- A low rating does nothing automatically.

## Approaches
1. **A rating row per delivery, average worked out on the server (picked).** Keeps single ratings off the rider's phone.
2. Reuse product reviews: they are public and one per product, not per delivery.
3. Average worked out in the delivery app: riders would be sent their single ratings.

## Parts
- Backend: storage, customer endpoint, rider average, admin list and removal. Ships first.
- Customer app v2: "How was your rider?" on a delivered food order.
- Delivery app: profile average from the server; the per-job stars and "rated this delivery" text go.
- Admin console: average in the rider list, ratings when a rider is opened, with Remove.

## Not doing
Automatic warnings or pauses, public rider ratings, rating reminders, rating admin deliveries.

## Left to the builder
Endpoint names, layout within each app's existing style.
