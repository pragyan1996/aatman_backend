# Quick Booking verification | 28 December 2026

**60 passed, 0 failed, 0 skipped** in the final local run of npm test. Node 26.7.0, isolated PostgreSQL quick_test, Asia/Kolkata, signed mock gateway callbacks and stubbed MSG91 delivery. No production database, live charges or real SMS were used.

| Suite | Passed | Coverage |
|---|---:|---|
| Node test runner | 12 | Includes the optional legacy HTTP login suite and nested tests |
| Existing Vitest cases | 34 | Staff regression, booking rules, shared capacity, payments, settings and operational flows |
| New Quick Booking Vitest cases | 14 | HTTP journeys and failure scenarios below |
| Total | 60 | All 27 specified endpoints exercised |

## New test cases

Each case passed. The suite in [tests/quick-booking.js](../tests/quick-booking.js) shares the guarded test setup in [tests/backend.test.js](../tests/backend.test.js).

1. Reject immediate OTP resend and consumed codes, decrement five wrong attempts and isolate customer and staff credentials.
2. Read published sports, site settings, gallery and seven days of availability. Conceal unpublished images.
3. Reject a stale price, race two customers for one court, replay and refresh a hold, enforce ownership and terms, check payment polling and download a paid PDF.
4. Publish the three-month price in paise and reject incomplete minor forms or stale amounts.
5. Keep family data under the verified owner, validate private photo access, reject incorrect payment amounts, replay captures, deliver one signed receipt and renew.
6. Collect cash, replay by UUID, refuse a second payment and download the staff receipt.
7. Replace a payment link, hide private fields, reuse one order across concurrent attempts and refuse a paid link.
8. Apply migration 005 to populated legacy tables in a rollback-only test schema. Preserve ordinary notes and malformed admission markers.
9. Enforce the three-send rolling limit and reject expired OTPs.
10. Retry a failed booking order, expire the hold and flag the late capture for reconciliation.
11. Deliver a payment link, settle at the desk, flag late online payment and recover a failed confirmation SMS without another successful delivery.
12. Admit an adult without a guardian, resume the same pending order, accept a 5 MiB image payload and reject one extra byte.
13. Refuse missing idempotency keys and revoke customer sessions after a staff phone change.
14. Revoke a customer session on logout.

The initial runs exposed missing public resource identifiers in the availability view and a large-input failure in Base64 validation. Both were corrected and retested. npm run format:check and git diff --check passed. Static checks parsed the handoff JSON, all 28 Postman request examples and script syntax, and verified collection variable references.

## Repeat locally

Use a disposable PostgreSQL database ending in `_test`. The integration setup drops the facility schema and migration history. The database role needs permission to create schemas and install btree_gist.

```sh
export TEST_DATABASE_URL=postgresql://localhost/quick_test
DATABASE_URL="$TEST_DATABASE_URL" RUN_DB_TESTS=1 LOG_LEVEL=silent npm test
npm run format:check
```

## Release checks still open

- Run Razorpay test-mode checkout and actual signed callbacks in staging. Verify full refund reconciliation and inspect late captures before issuing refunds.
- Check all three approved MSG91 flows on devices, including link length and exact DLT text. The queue deduplicates payment events. A provider acceptance followed by a network or database failure can still require manual delivery reconciliation.
- Confirm the operator's opening hours, plan month assignments and consent versions. Review A4 receipt appearance against the final artwork, which was unavailable. Automated receipt checks cover HTTP access and PDF response type.
- Import the [Postman collection](quick-booking.postman_collection.json) and exercise both deployed clients against staging. Browser integration, live provider calls and load testing were outside this local run.
