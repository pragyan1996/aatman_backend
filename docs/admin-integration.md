# Admin app integration additions

This implements the non-payment gaps in the two-page integration status report (28 October 2026). All endpoints below use `/api/v1`, JSON success/error envelopes and staff JWT authentication unless marked public. Existing booking/payment endpoints remain available. New payment processing, membership desk collection/payment links and partial-refund execution are intentionally deferred.

## Apply and seed

```sh
npm ci
npm run db:migrate
npm run db:seed:sports
# Full initial setup, including the env-configured admin:
npm run db:seed
```

The additive migrations preserve existing data. `db:seed:sports` needs no admin password, is repeatable and creates Turf, Pickleball, Turf A, Pickleball Court 1 and Pickleball Court 2 with seven days of 06:00–23:00 hours. All three resources are EXCLUSIVE and use RESOURCE pricing. Example hourly rates are INR 1200 for Turf and INR 500 per Pickleball court; capacities are 14 and 4. Confirm the centre's real rates. Configure TURF_PRICE_PER_HOUR, TURF_CAPACITY and PICKLEBALL_PRICE_PER_HOUR before initial seeding. Re-seeding preserves existing rates/capacities/hours; use PATCH /resources/:id for changes. The local non-production database was migrated and seeded during this update.

## Existing API additions

| Endpoint | Added contract |
|---|---|
| GET/POST/PATCH /sports | Stable unique `code`, `durations` in minutes (default [60,90,120]), optional `max_people` |
| GET /resources and /resources/:id | `sport_code`, `durations`, `max_people`, `bands` |
| POST/PATCH /resources | `bands:[{start:"09:00",end:"10:00",days:[0,1,2,3,4,5,6],price:600,kind:"happy_hour"}]` |
| POST/PATCH /customers | Optional gender: MALE, FEMALE, OTHER, PREFER_NOT_TO_SAY; case normalized |
| POST /bookings | Optional `customer.gender`; matching phones reuse the existing customer, filling gender only if previously unknown |
| GET /bookings and /bookings/:id | `payment_method` (latest successful payment's actual method, null if none), `gender`, `phone_verified`, nested `customer`, `sport_code`, `reason_code`, `refunded_amount` |
| GET /bookings | `sort=customer_name`; payment_status also accepts REFUNDED/PARTIALLY_REFUNDED; booking_status also accepts NO_SHOW |
| GET /bookings/:id/events | `performed_by_name` and `performed_by_role` (null for system events) |
| PATCH /bookings/:id/cancel | Existing reason note plus `reason_code`: customer_request/weather/maintenance/duplicate/no_show/facility_closed/other; defaults to other for old clients |
| GET /bookings/summary | `collect_at_desk_amount`, a decimal string for outstanding confirmed desk balances |
| GET /availability | Each resource result includes durations, max_people and bands; slots include backend-calculated `price` |

Price bands are hourly rates, not flat slot charges. Days use 0=Sunday through 6=Saturday, and times use the facility timezone. Overlapping bands on the same day are rejected. A booking crossing bands is priced by integrating each interval, then rounding once to two decimals. Exclusive courts never multiply by participants with RESOURCE pricing. Sport duration/max_people rules are enforced at creation and reschedule, not only displayed. Outside supported durations, availability slots have available=false. Existing booked prices remain frozen unless explicitly rescheduled. New sports default to [60,90,120]; administrators can set other positive slot-aligned durations.

Refund status is based on successful credits and actual refund debits. The view recognizes partial refund records, but this change does **not** extend POST /bookings/:id/refunds with partial-refund processing. Do not send new partial-refund requests until that integration is implemented. `phone_verified` is server-managed; a caller cannot set it in customer/booking payloads. Changing a customer's phone resets verification.

## Memberships

| Method/path | Request or response |
|---|---|
| GET /memberships | search, phone, status (ACTIVE/UPCOMING/EXPIRED/CANCELLED), page, limit; items + pagination |
| GET /memberships/summary | Total, active, expired, cancelled counts |
| GET /memberships/lookup?phone=... | Normalized phone lookup; phone required |
| POST /memberships | `{customer_id,plan_id,start_date,notes?}`; Idempotency-Key supported; 201 |
| GET /memberships/:id | Customer/plan details, frozen plan_snapshot and amount, effective_status |
| PATCH /memberships/:id | ADMIN; `{start_date?,end_date?,status?,notes?,reason}`; audit reason required |
| GET /memberships/:id/events | Correction history and actor names/roles |
| GET /memberships/plans | Plan list |
| POST /memberships/plans | ADMIN; `{name,sport_id?,duration_days,price,description?,is_active?}` |
| PATCH /memberships/plans/:id | ADMIN; partial plan fields; existing memberships keep their original prices |
| GET /memberships/:id/pdf | Download a real PDF membership confirmation (not proof of payment) |
| POST /memberships/:id/send-pdf | Send a short-lived signed PDF link through configured SMS; 202 if provider accepts |
| POST /memberships/:id/reminders | Send one SMS reminder; 202 if provider accepts |
| POST /memberships/reminders/bulk | ADMIN; send up to 100 eligible reminders; individual accepted/error results |

Membership dates are inclusive facility calendar dates, returned as YYYY-MM-DD. end_date is start_date + plan.duration_days - 1. Creation locks the customer and rejects overlapping ACTIVE memberships for the same plan. Corrections also reject overlaps. Correcting dates does not automatically change the stored plan price. A cancelled membership cannot overlap another active membership when reactivated. These rules describe legacy submissions. See [six-step admissions and payment links](quick-booking-integration.md) for calendar plans and payment-required admissions.

Reminder settings are read with GET /settings and saved through PUT /settings `{reminders:{enabled:true,days_before:3}}`. Bulk reminders are explicit API actions, not an automatic scheduler, and return at most 100 memberships expiring between today and the configured cutoff. Repeated calls may send repeated reminders: the admin must trigger a batch once. Audit records track provider acceptance/failure without storing message bodies.

## Day close, dashboard and revenue

| Method/path | Request or response |
|---|---|
| GET /day-close?date=YYYY-MM-DD | Booking rows, booking summary and any persisted closing; date defaults to today |
| POST /day-close | ADMIN; `{date,notes?,cash_counted?,no_show_booking_ids?:[]}` |
| POST /day-close/reopen?date=... | ADMIN; `{reason,date?}`; body date takes precedence; audit history retained |
| GET /day-close/history?page=1&limit=25 | Most recent saved closings |
| GET /day-close/:id/events | Immutable close/reopen event history |
| GET /dashboard?date=... | Booking/status counts, booked_amount, booking summary and day collections |
| GET /revenue | date or date_from/date_to (inclusive), optional sport_id/resource_id; receipts grouped by local paid date and method |
| GET /revenue?format=csv | Same receipts as an attached CSV with gross/refunded/net amounts |

Day close refuses future dates or unfinished active reservations. Only confirmed bookings on that day can be marked NO_SHOW; it records booking events without generating refunds. A closing stores booking IDs, no-show counts, amounts actually collected/refunded during that day, payment-method totals, optional cash count and difference, and net amounts paid against those bookings (which may have been collected on a different date). Closing a day prevents booking edits/new bookings until reopened. Reopening preserves no-show states and the prior close/reopen audit records. Payments are not altered by closing/reopening. Later financial adjustments do not silently rewrite historical close snapshots; reopen and close again to snapshot corrections.

Booking writers share a facility-date advisory lock; day closure/centre closure takes the exclusive lock after resource locks. This also protects against concurrent bookings on newly created resources. Existing exclusive/shared resource protections remain in effect. Revenue is a read-only report over already-recorded payments; it does not initiate, collect, or settle payments. CSV generation uses fixed columns and quoted values.

## Desk sports and settings

| Method/path | Request or response |
|---|---|
| GET /desk-sports/timetable | Weekly class templates |
| PUT /desk-sports/timetable | ADMIN; `{entries:[{resource_id,title,instructor?,day_of_week,start_time,end_time,capacity,is_active?}]}`; atomic full replacement |
| GET /desk-sports/classes?date=... | Classes expanded to facility-day UTC intervals; optional sport_id/resource_id |
| GET /settings | cancellation_policy, desk_phone, reminders |
| PUT /settings | ADMIN; partial settings; cancellation_policy is `{refund_percent,cutoff_hours}`, desk_phone is normalized E.164 or null |
| GET /settings/closed-days | Centre-wide closed dates and reasons |
| POST /settings/closed-days | ADMIN; `{date,reason}` |
| DELETE /settings/closed-days/:id | ADMIN; remove a closure |

Timetable hours must align with the slot interval, fit resource hours/capacity, and cannot overlap another active class or a future active reservation. A class reserves the whole resource for its interval, including shared resources; individual class enrollment is not part of this API. Timetable template IDs can change after full replacement. Centre-wide closures require existing reservations to be resolved first, then block booking creation/reschedule and availability on all resources. Closed days return no class occurrences. These settings expose cancellation policy for the app; payment/refund enforcement is deferred.

## Gallery

| Method/path | Request or response |
|---|---|
| GET /gallery | Metadata with authenticated image URLs |
| POST /gallery | ADMIN; JSON `{title,content_type,data_base64}`; PNG/JPEG/WebP, maximum decoded size 5 MB |
| GET /gallery/:id/image | Authenticated binary image with the declared validated content type |
| DELETE /gallery/:id | ADMIN; delete the image and its database bytes |

Images use BYTEA storage so this runs without cloud credentials. Uploads validate base64, size and format signatures. JSON uploads use a dedicated 8 MB parser; other API requests retain their smaller body limit. SVG and arbitrary remote URLs are not accepted. A future frontend gallery branch can consume this documented contract without depending on a local filesystem path.

## Staff passwords and permissions

| Method/path | Request or response |
|---|---|
| POST /auth/change-password | `{current_password,new_password}`; revokes all current JWTs, including the caller's |
| POST /auth/logout-all | Revoke all caller sessions |
| PATCH /auth/users/:id/password | ADMIN; `{password}`; password change and global session revocation |
| POST /auth/users/:id/logout-all | ADMIN; revoke all sessions for that staff user |
| PATCH /auth/users/:id/phone | ADMIN; `{phone}`; set the phone eligible for password reset |
| PUT /auth/users/:id/permissions | ADMIN; `{permissions:{memberships:false,revenue:false,...}}` |
| POST /auth/password-reset/request | PUBLIC, rate limited; `{email}`; generic accepted response for eligible/unknown accounts |
| POST /auth/password-reset/verify | PUBLIC, rate limited; `{email,code,new_password}`; server-verified SMS OTP |

Per-tab flags: bookings, schedule, customers, memberships, day_close, dashboard, revenue, desk_sports, settings, gallery, staff. false denies that route group to STAFF; absent/true preserves its existing role-based access. Flags do not elevate STAFF into ADMIN-only configuration actions. ADMIN bypasses tab restrictions. GET /auth/me and /auth/users expose current permissions. A token_version in signed JWTs enables immediate session revocation after password changes/reset or logout-all. JWTs issued before this deployment lack the version claim and must log in again.

Passwords require at least 12 characters and at most 72 UTF-8 bytes. Reset OTPs expire after five minutes, permit five attempts and are single-use. The target phone comes from the staff account, never from a public request. Staff reset phone enrollment is ADMIN-only. Without OTP configuration, reset requests return an explicit 503 for all emails, avoiding configuration-dependent account enumeration.

## Phone verification, receipts and SMS setup

| Method/path | Request or response |
|---|---|
| POST /customers/:id/phone-verification/request | STAFF, rate limited; send provider OTP to stored customer phone |
| POST /customers/:id/phone-verification/verify | STAFF, rate limited; `{code}`; mark verified only after provider verification |
| GET /bookings/:id/receipt.pdf | Download an actual receipt PDF showing recorded totals, net paid and outstanding amounts |
| POST /bookings/:id/sms | Send booking confirmation SMS |
| POST /bookings/:id/receipt/sms | Send a short-lived signed receipt link |
| GET /documents/:kind/:id?token=... | PUBLIC only with a valid signed 15-minute document token; kind booking/membership |

Set MSG91_AUTH_KEY and MSG91_TEMPLATE_ID for OTP delivery/verification. Set MSG91_FLOW_TEMPLATE_ID for transactional SMS; the merchant-approved template must map the variables `name`, `reference`, `document_url`, `kind`. Set PUBLIC_API_URL to the publicly reachable API origin for SMS document links. These links authorize access only to the indicated document and expire after 15 minutes. Serve them over HTTPS in deployment. Shared links are bearer capabilities until expiry; protect them like receipts. Responses use no-store caching.

A 202 means the SMS provider accepted the request, not that the handset received it. Missing configuration returns 503, provider errors return 502, and no fake success is emitted. Tests stub the provider and verify OTP state and signed links without sending real messages. Live MSG91/template delivery still needs operator credentials and provider acceptance testing. PDFs are generated locally and do not require a payment gateway or cloud storage.

## Verification

```sh
TEST_DATABASE_URL=postgresql://localhost/aatman_test npm test
npm run format:check
```

The database name must end in `_test`; integration tests reset only that disposable database's facility schema. The expanded suite covers the original booking/payment behavior and these non-payment integrations. No existing payment processing module was extended by this update.
