# Admin integration follow-up

Source: the two-page API integration status report dated 28 October 2026. The report is a gap inventory; the current user request excludes payment integration. Existing payment endpoints are retained. New payment operations, partial-refund execution, membership collection and payment links are deferred.

1. Add stable sport codes, Turf/Pickleball repeatable seed data and daily operating hours.
2. Extend booking/customer/audit responses, cancellation reasons, no-show handling, collection totals, duration/people limits and real price-band calculations.
3. Add non-payment membership, reporting/day-close, settings/closures, timetable/classes, gallery and staff controls.
4. Add downloadable PDFs and provider-backed SMS operations with explicit configuration errors when delivery is unavailable. Never claim that an SMS/PDF was sent when it was not.
5. Apply additive migrations and exercise the complete API in an isolated test database. Document contracts and any external setup.

No assumptions about the unprovided spreadsheet or gallery branch are made. Example Turf/Pickleball prices are configurable and must be confirmed by the operator.

## Completed verification

- All non-payment screens were explicitly included by the user.
- Additive migrations 002–004 applied to the configured local non-production database. The sports-only seed ran twice without duplicates or changing existing prices/hours.
- Turf A: EXCLUSIVE, capacity 14, example INR 1200/hour; Pickleball Courts 1 and 2: EXCLUSIVE, capacity 4, example INR 500/hour; all seven days 06:00–23:00.
- 34 Vitest/Supertest/pure-rule tests passed, with real PostgreSQL concurrency checks and stubbed external SMS calls. The preserved legacy suite passed 12 checks with its isolated HTTP flow enabled.
- Real Express startup/health/SIGTERM shutdown passed against the migrated local database.
- Booking receipt and membership PDF endpoints produced valid one-page PDFs; text and rendered layouts were inspected.
- Added 53 non-payment Postman requests; JSON validation, formatting checks and git diff whitespace checks passed. Dependency audit reports zero known vulnerabilities after compatible fixes.
- SMS code is implemented against MSG91, but actual handset delivery/template approval is not tested without live operator configuration. New payment collection, membership payment links and partial refund execution remain deferred as requested.
