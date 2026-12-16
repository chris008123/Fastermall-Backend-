# Rider Ratings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Customers rate the rider of a delivered food order; riders see only an average, admins see everything.

**Architecture:** One `RiderRating` row per delivery in the backend; averages are worked out there. Each app reads only what its user may see.

**Tech Stack:** NestJS + Prisma (Postgres), two Expo apps, React + Vite admin console.

**Spec:** `docs/superpowers/specs/2026-12-16-rider-ratings-design.md`

## Global Constraints
- Whole stars 1 to 5; optional comment up to 1000 characters.
- Food only; once per delivered order; within 7 days of `Delivery.verifiedAt`; never changed afterwards.
- Riders get average and count only, both `null` below 5 ratings. No single rating or comment reaches a rider route.
- Removing a rating keeps the row (`removedAt`, comment cleared) so it can't be given again.
- Nothing automatic follows a low rating.
- The local `.env` points at production: never run a migration or the server against it.
- Small commits, user as only author. Backend on `main`. Nothing is pushed without the user's yes.

## Review Focus
- Two taps at once: one rating, the second gets 409 `ALREADY_RATED`.
- Another customer's order: 404, nothing revealed.
- Exactly 7 days is still allowed; a millisecond later is not.
- A removed rating: not counted, not shown, can't be given again.
- App newer than the server (404 on the new routes): the card and the stars stay hidden.

### Task 1: Backend
**Files:** `prisma/schema.prisma`, `prisma/migrations/20261216090000_rider_ratings/`; create in `src/modules/logistics/`: `rider-ratings.service.ts`, `.controller.ts`, `.service.spec.ts`, `dto/rider-rating.dto.ts`; modify `logistics.module.ts`, `partner-account.service.ts`, `admin.service.ts` and specs.

**Interfaces (produces):**
- `GET /orders/:id/rider-rating` → `{ canRate, rateBy: ISO | null, rating: { rating, comment, createdAt } | null }`
- `POST /orders/:id/rider-rating` `{ rating, comment? }` → same shape. 404 unknown order, 403 `RATING_NOT_ALLOWED`, 409 `RATING_CLOSED`, 409 `ALREADY_RATED`
- `GET /logistics/me/rating` → `{ average, count }`, both `null` below 5
- `GET /admin/partners/:staffId/ratings?page=&pageSize=` → `{ data: [{ id, rating, comment, createdAt, orderId, customer: { id, fullName } }], page, pageSize, hasMore, total }`
- `DELETE /admin/rider-ratings/:id` → `{ deleted: true }`
- `GET /admin/partners` rows add `rating: number | null`, `ratingCount: number`

- [ ] Failing service tests for every rule above and each Review Focus line; see them fail
- [ ] Schema, migration (`prisma migrate diff` between the two schemas), service, controllers
- [ ] Admin list and the partner's data export (average and count under the same rule)
- [ ] `npx jest`, `npm run build`; commit in pieces

### Task 2: Customer app v2
**Files:** create `src/services/riderRating.ts`, `riderRating.test.ts`, `src/features/orders/RateRiderCard.tsx`; modify `app/(main)/orders/[orderId].tsx`.
**Interfaces:** `getRiderRating(orderId): Promise<RiderRatingState | null>` (null on 404), `rateRider(orderId, { rating, comment? }): Promise<RiderRatingState>`.

- [ ] Failing service tests, then the service
- [ ] Card "How was your rider?" on delivered food orders: form, then "You gave your rider N stars"; hidden when it can't be rated
- [ ] typecheck, lint, jest; commit

### Task 3: Delivery app
**Files:** create `src/services/rating.ts`, `__tests__/rating.test.ts`; modify profile, active and jobs screens, `jobsStore.ts`, `types/job.ts`, `BACKEND_CHANGES_NEEDED.md`.
**Interfaces:** `fetchMyRating(): Promise<{ average: number; count: number } | null>`.

- [ ] Branch `feat/rider-ratings` from `origin/master` (master is checked out elsewhere)
- [ ] Failing tests, then the service; profile uses it
- [ ] Remove per-job stars, `Job.rating`, `selectPartnerRating`
- [ ] typecheck, lint, jest; commit

### Task 4: Admin console
**Files:** create `src/lib/riderRatings.ts`, `src/hooks/useRiderRatings.ts`, `src/components/RiderRatings.tsx`, `src/__tests__/riderRatings.test.ts`; modify `contracts.ts`, `endpoints.ts`, `People.tsx`, `ADMIN_WORK_LOG.md`.

- [ ] Failing parser tests, then parsers (older backend: `rating` null, `ratingCount` 0)
- [ ] Rating column; ratings with order, customer, comment, paging and Remove in the partner drawer
- [ ] typecheck, `BACKEND_DIR=<backend> npm test`, build; commit

### Task 5: Docs
- [ ] `APP_CHANGES.md`, `BUSINESS_LOGIC.md`, `QUESTIONS_FOR_GIDEON.md` (12 and 13), `BACKEND_WORK_LOG.md`, privacy policy line
