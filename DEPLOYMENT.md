# Deploying the backend

Everything needed to put this backend live on Render (Supabase Postgres + Storage), and what to do in the apps and admin console afterwards. Written for the November 2026 release (work breakdown features + partner applications); the steps hold for later releases too.

Production API: `https://fastermall-super-app-backend.onrender.com/api/v1`

### Release checklist

- [ ] Database backed up (section 1)
- [ ] `npm test` and `npm run build` pass on the commit being deployed (section 1)
- [ ] New migrations tried on a copy of the database (section 1)
- [ ] Environment variables set in Render (section 2)
- [ ] Render build, pre-deploy, start and health check set (section 3)
- [ ] Migrations applied; `npx prisma migrate status` says up to date (section 3)
- [ ] Paystack webhook and callback URLs point at this API (section 4)
- [ ] Seed FAQs; `partner-documents` bucket exists (section 4)
- [ ] Smoke tests pass (section 5)
- [ ] Admin console content filled in (section 6)
- [ ] Known issues read (section 8)

---

## 1. Before you deploy

1. **Back up the database.** Supabase → Database → Backups (or `pg_dump` with `DIRECT_URL`). Every migration in this release only adds tables, columns and enums, but take the backup anyway.
2. **Check what's pending.** From your machine, with the production `DATABASE_URL` / `DIRECT_URL` in `.env`:
   ```bash
   npx prisma migrate status
   ```
   It lists the migrations not yet applied (see section 3).
3. **Set any new environment variables** (section 2) in Render *before* the deploy, so the new code starts with them.
4. **Run the tests and the build** on the exact commit you are deploying:
   ```bash
   npm ci && npx prisma generate && npm test && npm run build
   ```
   On 13 Nov 2026 (`c26445c`): 708/708 tests pass and the build is clean.
5. **Try the new migrations on a copy first.** On 13 Nov 2026 all 40 migrations were applied to a throwaway Postgres: from empty, and on top of a database holding pre-multivendor laundry data (its catalog and orders moved onto `fastermall-laundry` as intended). Both ended with no drift from `schema.prisma`. That doesn't replace a run against a copy of *your* data: restore the backup into a spare Supabase project or a local Postgres, point `DATABASE_URL` / `DIRECT_URL` at it, and run `npx prisma migrate deploy` there. Then run `npx prisma migrate diff --from-url "$DIRECT_URL" --to-schema-datamodel prisma/schema.prisma --exit-code`, which should report no difference.

---

## 2. Environment variables (Render → Environment)

**New or newly important in this release are marked ★.** Names only; never commit real values.

### Required

| Variable | What it is |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Supabase **transaction pooler** URL |
| `DIRECT_URL` | Supabase **direct** connection URL (used by migrations) |
| `JWT_SECRET` | 32+ random characters; the server refuses to start in production otherwise |
| `DELIVERY_CODE_ENCRYPTION_KEY` | 64 hex characters (32 bytes) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Storage: product, promotion, pre-order and document files |
| `SUPABASE_ANON_KEY` | Supabase project anon key |
| `PAYMENT_PROVIDER` | `paystack` (`mock` is refused in production) |
| `PAYSTACK_SECRET_KEY` | Paystack live secret key |
| `PAYMENT_CALLBACK_URL` | This API's payment callback route |
| ★ `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Email. Now also sends **partner approval emails with the setup code**. Without it, approved partners get no email and can't set a password themselves (an admin must set one in Staff). |
| ★ `EMAIL_FROM` | Sender, e.g. `Fastermall <hello@fastermall.app>`. Falls back to `SMTP_USER`. |

### Optional (defaults shown)

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `3000` | Render sets this |
| `JWT_EXPIRES_IN` | `7d` | Customer tokens |
| `STAFF_ACCESS_TOKEN_EXPIRES_IN` / `STAFF_REFRESH_TOKEN_DAYS` | `12h` / `30` | |
| `CORS_ORIGINS` | *(any)* | Set to the admin console's origin(s), comma-separated |
| `PAYMENT_CURRENCY` | `GHS` | |
| `PAYSTACK_BASE_URL` | `https://api.paystack.co` | Leave unset; only for pointing at a test double |
| `MARKETPLACE_DELIVERY_FEE` | `5` | Starting value; admins change it in Settings |
| `GOOGLE_WEB_CLIENT_ID`, `GOOGLE_IOS_CLIENT_ID` | | Google sign-in |
| `ADMIN_BOOTSTRAP_SECRET` | | Only to create the very first admin |
| `CRON_SECRET` | | Turns on `POST /internal/jobs/run` for an outside scheduler (32+ random characters) |
| `CASH_OUT_MIN_PESEWAS` / `CASH_OUT_FEE_PESEWAS` | `1000` / `0` | Partner wallet |
| `CASH_OUT_SECOND_APPROVAL_ABOVE_PESEWAS` | `20000` | Cash-outs above this (GHS 200) need a second admin's approval; `0` turns it off (for example while there is only one admin) |
| `MAX_ACTIVE_FOOD_DELIVERIES` | `3` | Food jobs one partner can carry at once |
| `PARTNER_REQUIRE_VERIFICATION` | `false` | ★ Turn on once partners have uploaded documents (the Delivery app now uploads them for real). Then only partners with approved documents can accept jobs. |
| `PARTNER_AUTO_OFFLINE` / `PARTNER_OFFLINE_AFTER_SECONDS` | `false` / `180` | Leave off: live location was removed |
| `DOCUMENTS_BUCKET` / `DOCUMENT_MAX_BYTES` | `partner-documents` / 5 MB | Private bucket |
| ★ `PRODUCT_IMAGES_BUCKET` / `PRODUCT_IMAGE_MAX_BYTES` / `PRODUCT_IMAGES_MAX` | `product-images` / 5 MB / `5` | Public bucket. Uploads are converted to WebP (max 1600 px) with a 400 px thumbnail; the size limit applies to the file the admin uploads |
| ★ `PROMOTION_IMAGES_BUCKET` | `promotion-images` | Public bucket (popup images and Lottie animations) |
| `PROMOTION_LOTTIE_MAX_BYTES` | `524288` | Largest Lottie file for a promotion (default 512 KB) |
| ★ `PREORDER_IMAGES_BUCKET` / `PREORDER_IMAGES_MAX` | `preorder-references` / `5` | Private bucket |
| ★ `FOOD_IMAGES_BUCKET` | `food-images` | Public bucket for food vendor and menu item photos (Dec 2026) |
| ★ `CLAMAV_HOST` / `CLAMAV_PORT` / `CLAMAV_TIMEOUT_MS` | *(off)* / `3310` / `30000` | Virus-scan partner documents with ClamAV (clamd). Empty host = no scanning. Run e.g. the `clamav/clamav` Docker image as a private Render service and point this at it. While set, a scanner outage makes document uploads answer 503 until it is back |
| `APP_MIN_VERSION_PARTNER`, `APP_MIN_VERSION_CUSTOMER`, `APP_UPDATE_URL_PARTNER`, `APP_UPDATE_URL_CUSTOMER` | | Force-update prompt in the apps (see section 7) |
| `MAINTENANCE_MODE`, `MAINTENANCE_MESSAGE`, `SUPPORT_PHONE`, `SUPPORT_EMAIL` | | Served at `GET /app/config` |
| ★ `PRIVACY_URL`, `TERMS_URL` | | Served at `GET /app/config`. Set to `https://fastermall-super-app-backend.onrender.com/api/v1/legal/privacy/page` and `…/legal/terms/page`: the pages admins edit in the console (Settings → Legal pages) |

`ORDER_PAYMENT_TIMEOUT_MINUTES` (default `30`): unpaid orders with no payment started are cancelled and restocked after this many minutes. Before 13 Nov 2026 this variable was ignored.

`ORDER_STARTED_PAYMENT_TIMEOUT_MINUTES` (default `120`): orders where an online payment was started but never finished are cancelled after this many minutes (24 hours before Dec 2026). A payment that lands after that is listed under `needsRefund`.

`ORDER_MAX_UNPAID` (default `2`): the most unpaid marketplace/food orders one customer may have open at once.

---

## 3. Database migrations

Render must run `prisma migrate deploy` **before** the new code starts. Set in Render:

- **Build command:** `npm ci && npm run build`
- **Pre-deploy command:** `npx prisma migrate deploy`
- **Start command:** `npm run start:prod`
- **Health check path:** `/api/v1/settings` (public and cheap; it answers 200 once the app has started). It falls back to default settings if the database is unreachable, so also check the Render logs after a deploy.
- **Node version:** 20 or newer (`package.json` requires 18+). Pin it with `NODE_VERSION=20` in the environment or an `.nvmrc`, so Render doesn't change it underneath you.

(No pre-deploy command on your plan? Run `npx prisma migrate deploy` from your machine against production first, then deploy.)

Migrations added in this release, all additive (new tables, nullable or defaulted columns, new enums):

| Migration | Adds |
| --- | --- |
| `20261110120000_merge_support_messages_into_replies` | Support replies (from the partner-app merge) |
| `20261110150000_add_faqs` | FAQ table |
| `20261110180000_add_delivery_windows` | Delivery window columns on orders |
| `20261110210000_add_product_images` | Product photos table |
| `20261110230000_add_promotions` | Promotions table + 2 enums |
| `20261111000000_add_menu_item_options` | Food choices / add-ons (2 tables, 1 column) |
| `20261111030000_add_pre_orders` | Pre-orders, designs (variants), reference images |
| `20261111060000_laundry_multivendor` | Laundry vendors + reviews; creates **Fastermall Laundry** (`fastermall-laundry`) and moves existing catalog and orders onto it |
| `20261112090000_add_partner_applications` | Partner applications table + enum |
| `20261113120000_product_image_thumbnails` | Thumbnail, width and height on product photos; thumbnail on products (nullable columns) |
| `20261113150000_add_legal_pages` | Legal pages table, filled with the draft privacy policy and terms of use (new table only) |
| `20261120120000_promotion_lottie_and_stats` | Lottie animation and view/click/dismiss counters on promotions (new columns) |

December 2026 release (2 Dec), also additive:

| Migration | Adds |
| --- | --- |
| `20261202090000_laundry_cancelled_status` | `CANCELLED` laundry status (unpaid laundry orders now expire) |
| `20261202093000_delivery_failure_reason` | `deliveries.failureReason` (nullable) |
| `20261202110000_marketplace_commitment` | `MassClass` enum, `products.massClass` (default NORMAL), `orders.amountDueOnDelivery` (default 0), `payments.balanceOrderId` (nullable, unique) |
| `20261202130000_laundry_commission` | Commission columns on laundry orders (nullable) and the `laundry_vendor_payouts` table |
| `20261202150000_staff_account_deletion` | `staff_users.deletedAt` (nullable). Staff lookups select it, so run the migration **before** starting the new code or staff login fails |
| `20261202170000_food_images` | Photo path and thumbnail columns on food vendors and menu items (nullable) |

3 Dec 2026, also additive:

| Migration | Adds |
| --- | --- |
| `20261203090000_commitment_fee_forfeited` | `orders.feeForfeited` (default false) |
| `20261203100000_partner_deletion_requests` | `staff_users.deletionRequestedAt`, `deletionScheduledFor` (nullable), `deletionForfeitsBalance` (default false). Staff lookups select them: migrate **before** starting the new code |

These were checked against `prisma migrate diff` (old schema → new schema) but not run on a real database: try them on a copy first (section 1).

Check afterwards: `npx prisma migrate status` should say *Database schema is up to date*.

---

## 4. One-off data steps

1. **Starter FAQs** (8 questions; only added if missing, never overwrites edits). Use `SEED_ONLY=faqs`: a full seed would also add the demo catalog and bring back demo items an admin deleted. `ts-node` is a dev dependency, so run it from your machine with production env vars, not on Render:
   ```bash
   SEED_ONLY=faqs npx prisma db seed
   ```
   (PowerShell: `$env:SEED_ONLY='faqs'; npx prisma db seed`.) Since this release the seed never overwrites existing rows, so a mistaken full run doesn't undo admin edits.
2. **Paystack URLs** (Paystack dashboard → Settings → API Keys & Webhooks, in **Live** mode):
   - **Webhook URL:** `https://fastermall-super-app-backend.onrender.com/api/v1/payments/webhook`. The backend checks Paystack's signature with `PAYSTACK_SECRET_KEY` and then re-confirms each payment with Paystack. Without the webhook, a payment is only marked paid when the app calls `GET /payments/verify/:reference`, so a customer who closes the app mid-payment never gets a delivery.
   - **Callback URL:** the same value as `PAYMENT_CALLBACK_URL` (`…/api/v1/payments/callback`).
   - Test keys (`sk_test_…`) and live keys have separate webhook settings. Set the one matching the key in Render.
3. **First admin (new environment only).** If the database has no admin yet, set `ADMIN_BOOTSTRAP_SECRET` (32+ random characters) and call once:
   ```bash
   API=https://fastermall-super-app-backend.onrender.com/api/v1
   curl -s -X POST "$API/staff/bootstrap-admin" -H "Content-Type: application/json" \
     -d '{"secret":"<ADMIN_BOOTSTRAP_SECRET>","email":"you@example.com","password":"<8+ chars, use a long one>","fullName":"Your Name"}'
   ```
   It refuses once any admin exists. Remove `ADMIN_BOOTSTRAP_SECRET` from Render afterwards. Production already has an admin, so skip this there.
4. **Storage buckets.** Public buckets (`product-images`, `promotion-images`) and the private pre-order bucket are created automatically on first upload. Create the **private** `partner-documents` bucket yourself in Supabase → Storage if it doesn't exist (do **not** make it public).

---

## 5. Smoke tests after deploy

```bash
API=https://fastermall-super-app-backend.onrender.com/api/v1

curl -s "$API/settings"            # 200: fees, whatsappUrl (null until set), acceptedPaymentMethods (no CASH)
curl -s "$API/faqs"                # 200: { items, categories } (empty until seeded)
curl -s "$API/promotions/active"   # 200: [] until an admin adds one
curl -s -X POST -H "Content-Type: application/json" -d '{}' "$API/partner-applications"   # 400 (validation), not 404
curl -s -X POST -H "Content-Type: application/json" -d '{}' "$API/payments/webhook"        # 401: unsigned webhooks are refused
curl -s "$API/app/config"          # 200: minimum versions, maintenance, support contacts
```

Then, in the admin console:

- **Partner application end to end:** apply in the Delivery app (or with `POST /partner-applications`) using an email you can read → approve in **Delivery Partners** → the toast should say the code was emailed → in the Delivery app use **Set up account or reset password** with that code → sign in → deactivate the test account in **Staff**.
- Place one marketplace order with Mobile Money or card (cash is refused) and check it shows a delivery window. Pay it, check the payment shows as successful in **Payments** (this proves the webhook works), then cancel it from the app: it should be refunded. If Paystack refuses the refund, the app is told `refund: "PENDING_ADMIN"`, every admin gets a **Refund needed** notification, and the payment is listed by `GET /admin/payments?needsRefund=true` (the dashboard's `refundsNeeded` counts them): refund it by hand in **Payments**.

---

## 6. Admin console tasks after deploy

The new features are empty until someone fills them in:

1. **Settings → Platform settings → Support and WhatsApp number.** Until set, the apps hide *Call us*, *WhatsApp*, and the partner safety call.
2. **Settings → fees.** Check the marketplace delivery fee and laundry pickup fee; the apps now show the server's values.
3. **FAQ**: review the seeded answers.
4. **Promotions**: add any live promotion (with theme/animation); it pops up on app launch. Optionally upload a Lottie JSON animation, and check it with the preview before it goes live.
5. **Products**: add photos (up to 5 each); mark made-to-order products as pre-orderable and add designs.
6. **Food**: add option groups / add-ons to dishes (add *required* groups only after the new customer app is out, or old versions can't order those dishes).
7. **Laundry vendors**: add and approve vendors with their own price lists.
8. **Delivery Partners → Applications**: review pending applications.
9. **Privacy policy:** mention that the rider carrying an order sees the customer's phone number.

December 2026 release:

10. **Settings → laundry cut-off** (`laundryPickupCutoffHour`, default 17). Laundry is collected and returned only 5–8 PM: orders before the cut-off are collected the same evening and come back the next evening.
11. **Products → weight class** (`massClass`: NORMAL, MEDIUM, HEAVY). Set it on heavy items (fridges and the like) **before** switching the commitment on; every product starts as NORMAL.
12. **Settings → marketplace commitment.** Check the fees (`commitmentFeeNormal/Medium/Heavy`, default 15/30/50) and the seasonal discount (`commitmentDiscountPercent`). Leave `marketplaceCommitmentEnabled` **off until the new customer app can pay the items on delivery** (`POST /payments/initialize` with `purpose: "BALANCE"`). With it on and an old app, customers can't pay for their items and admins can't mark those orders delivered.
13. **Laundry vendor commission**: set `commissionRate` on the vendor (only one for now). Statements and payouts are under `/admin/laundry/vendors/:id/statement` and `/payouts`.
14. **Partner documents gate** (`partnerDocumentsRequired`): it can now be switched on from Settings (before, the request was refused).
15. **Food photos**: upload vendor and dish photos (`POST /food/vendors/:id/image`, `/food/menu-items/:id/image`).
16. **Delivery days and limits**: set `marketplaceClosedWeekdays` (e.g. `[0]` for Sundays), holidays in `marketplaceClosedDates`, and `marketplaceWindowCapacity` (0 = no limit). Closing a day doesn't move orders already booked on it.
17. **Laundry commission**: leave `commissionRate` empty on Fastermall Laundry (it is Fastermall's own service).

---

## 7. Apps

Both mobile apps need new builds (EAS) for this release:

- **Super App:** `expo-location` and `react-native-maps` were removed; cash, maps, delivery windows, promotions, food options, pre-orders, laundry vendors and product galleries depend on this backend.
- **Delivery app:** `expo-notifications` was added (push), plus real documents, applications and set-up/reset password.

Once the new builds are in the stores, set `APP_MIN_VERSION_PARTNER` / `APP_MIN_VERSION_CUSTOMER` (and the `APP_UPDATE_URL_*`) so older versions are asked to update.

The admin console deploys itself from `main` on Vercel.

---

## 8. Known issues in this release

From the audit of 13 Nov 2026 (`presentation/` has the full write-up). None blocks the release, but know them before going live:

| Issue | Effect | Workaround until fixed |
| --- | --- | --- |
| 11 known vulnerabilities left in dependencies (`npm audit --omit=dev`: 0 critical, 5 high, 6 moderate; down from 16 after `npm audit fix` and bcrypt 6) | All sit inside NestJS 10 and what it bundles (body-parser, multer, qs, lodash, file-type) | Plan the NestJS major upgrade and test it against a running server before deploying |
| Unpaid-order and partner-offline sweeps run inside the web server | They used to pause while the Render service was asleep (free plan) | Fixed 4 Dec 2026: they run once on every start, and an outside scheduler can run them. Set `CRON_SECRET`, then have a free scheduler (for example cron-job.org) send `POST https://<api>/internal/jobs/run` with header `x-cron-secret: <CRON_SECRET>` every 5 minutes. This also keeps the free service awake. |

## 9. If something goes wrong

- **Code problem:** redeploy the previous commit in Render. The migrations are additive, so older code keeps working with the newer database. One exception (Dec 2026): once a laundry order has expired as `CANCELLED`, code from before that release can't read it (its client doesn't know the value), so laundry lists would fail. Roll back only before any laundry order has expired, or set those orders back by hand first.
- **Migration failed part-way:** `npx prisma migrate status` shows which one. Fix the cause, then `npx prisma migrate resolve --rolled-back <name>` and deploy again. Restore the backup only if data is damaged.
- **No emails:** check the `SMTP_*` variables and the Render logs (`Failed to send partner approval email`). Approvals still succeed; set a password for the partner in **Staff** meanwhile.

More detail per feature: `APP_CHANGES.md` (API contracts) and `BACKEND_WORK_LOG.md` (what was built and why).
