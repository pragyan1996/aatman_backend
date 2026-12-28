# Atmann Quick Booking | Frontend integration

Use this contract for the website and the new six-step admin admission. The [Postman collection](quick-booking.postman_collection.json) includes all 27 operations and a separate staff admission example. See the [test report](quick-booking-test-report.md) for local verification and remaining provider checks.

## Connect

```dotenv
VITE_USE_MOCK_API=false
VITE_API_BASE_URL=http://localhost:3002/api/v1
```

For production use `https://api.atmannyogasports.in/api/v1`. Configure the website origin in backend `CORS_ORIGINS`. Switch off mocks after the six-step form and provider setup are ready. Gallery URLs already start with /api/v1. Resolve them against the API origin.

- JSON success is `{"success":true,"data":{...}}` with an optional message. Arrays appear directly under data. Errors are `{"success":false,"message":"...","error":{"code":"PRICE_CHANGED","price":600}}`. Use error.code for branching. Handle PDF/image bodies and 204 separately.
- Customer requests use `Authorization: Bearer <token>`. Staff JWTs select the admin contract on shared paths. Omit authorization on public calls. Clear customer state on 401. Keep tokens, OTPs, medical and payment-link data out of logs and analytics.
- **K** below means a required `Idempotency-Key` UUID header. Generate with `crypto.randomUUID()` once per action, keep it for network retries with the same payload, and generate another for an intentional new action. An idempotent replay returns the original response. Fetch current status separately.
- Use YYYY-MM-DD and Asia/Kolkata calendar dates. Parse ISO instants with their offsets. Treat IDs as opaque strings. Hours may contain .5 for 30-minute starts. Booking prices are INR **rupees**. Customer membership prices and orders are **paise**. Staff collection and payment-link inputs are **rupees**.
- In Postman set date, phone, playerPhone and OTP. Pick a real available facility and price, and configure a plan before joining. Set staffToken and customerId for admin requests. Request scripts store returned identifiers. Set idempotencyKey to replay a request or leave blank for a fresh UUID. Run individual flows on test data. Desk payment and link checkout are alternatives. The signed webhook fixture is for backend tests only.

## Browse and sign in

| Screen | Request | Result and behaviour |
|---|---|---|
| Home | GET /sports | Array of id, facilities, durations, capacityBased and nullable nextOpening with hour, facility and spotsLeft |
| Slots | GET /availability?sportId=badminton&date=2027-01-01&durationMinutes=60&people=1 | facilities, bands, slots, closedReason, days and limits. Requery when duration or people change. Use slots[].price for the selected combination. Only status=open is bookable. |
| Site | GET /site-info | deskPhone, openingHours, cancellationPolicy, bookingTermsVersion and consentVersion |
| Gallery | GET /gallery | photos[] with id, caption, url, thumbUrl |
| Image | GET /gallery/:id/image | Published binary, cached for one day |
| Login | POST /auth/send-otp | Send `{"name":"Asha Test","phone":"+919999990061","gender":"female"}`. Use expiresInSeconds=300 and resendInSeconds=30. |
| Verify | POST /auth/verify-otp | Repeat profile fields with string code and boolean smsConsent. Save token and expiresAt from data alongside customer. Sessions last 30 days. |
| Sign out | POST /auth/customer/logout | Customer bearer, 204. Remove local session. |

Public lists share a 60 requests/minute IP limit. The date window includes today and covers 14 days for turf, 7 otherwise. Render days[].freeSlots, closedReason and per-facility bands. spotsLeft is null for exclusive resources. Server-side availability wins over a stale selection.

## Booking checkout

1. **POST /bookings/hold** (customer, K, 201). Build slotId as `facilityId-date-startHour` using the returned public ID. Example body and response data follow.
   
   ```json
   {"sportId":"badminton","facilityId":"badminton-court-1","date":"2027-01-01","slotId":"badminton-court-1-2027-01-01-18","startHour":18,"durationMinutes":60,"people":1,"displayedPrice":400}
   ```
   ```json
   {"bookingId":"AQB-ABC","slotId":"badminton-court-1-2027-01-01-18","status":"held","holdExpiresAt":"2026-12-31T10:10:00Z","price":{"base":400,"total":400}}
   ```
2. Count down from holdExpiresAt. An intentional repeat with a new key refreshes an identical active hold for ten minutes. **POST /bookings/:id/accept-terms** with `{"version":"2026-10"}` using the current displayed version after the user ticks. Returns booking detail with termsAccepted.
3. **POST /payments/create-order** (K) with `{"bookingId":"AQB-ABC","method":"upi"}`. Supported options are upi, card, netbanking and wallet. Response data includes orderId, gateway, gatewayKey, amount, currency, method and bookingId. Use the returned Razorpay key and order ID. Convert booking amount to paise once for checkout. Mock gateway has a null key.
4. **GET /bookings/:id** with the booking code after checkout. Poll every 2 seconds for up to 30 seconds, then offer refresh. Display held, payment_pending, payment_failed, confirmed, expired, cancelled, completed or no_show. Only a verified capture confirms payment. A timeout remains unresolved. Avoid automatically charging again.
5. **GET /bookings/me** lists newest first. Both reads include sportId, facilityId, facilityName, date, startHour, durationMinutes, people, price, customer, holdExpiresAt, termsAccepted, payment and timeline. **GET /bookings/:id/receipt** returns a paid booking PDF. Fetch with bearer authorization and download the blob.

The gateway alone calls **POST /webhooks/payments**. The browser never posts a success event. A late capture can require manual reconciliation. Show a desk contact option when payment was debited but the hold expired.

## Membership admission and renewal

**GET /membership-plans** returns data such as `{"sports":[{"sport":"badminton","sold":true,"prices":{"3":450000,"6":null,"9":null,"12":null}}],"updatedAt":"2026-12-28T10:00:00Z"}`. Hide unsold lengths. Display prices divided by 100.

**POST /memberships** (customer, K, 201). Collect player, guardian and emergency details, plan and training, health, consent, then review and pay. Replace all sample values with actual selections.

```json
{
  "sport": "badminton",
  "planMonths": 3,
  "startDate": "2027-01-01",
  "price": 450000,
  "member": {
    "firstName": "Aarav",
    "middleName": "",
    "lastName": "Test",
    "phone": "+919999990062",
    "email": "",
    "dateOfBirth": "2015-06-01",
    "gender": "male",
    "address": {
      "line": "12 Test Street",
      "city": "Solapur",
      "pin": "413001",
      "state": "Maharashtra"
    },
    "idType": "aadhaar",
    "idLast4": "1234",
    "bloodGroup": "B+",
    "school": ""
  },
  "guardian": {
    "name": "Asha Test",
    "relation": "mother",
    "phone": "+919999990061",
    "email": ""
  },
  "emergency": {
    "sameAsGuardian": true
  },
  "pickup": "Asha Test",
  "training": {
    "membershipType": "coaching",
    "level": "beginner",
    "bestTime": "evening",
    "experience": "under1",
    "otherSports": ""
  },
  "medical": {
    "conditions": [
      "None"
    ],
    "note": "",
    "consent": true,
    "details": {
      "heightCm": "",
      "weightKg": "",
      "injuries": "",
      "allergies": "",
      "medicines": "",
      "doctor": ""
    }
  },
  "consents": {
    "version": "2026-12",
    "agreed": [
      "rules",
      "declaration",
      "medicalHelp",
      "parent"
    ]
  },
  "photoConsent": false
}
```

For an adult, omit guardian or send null and provide emergency name, relation, phone and optional email. A minor requires guardian and parent permission. Always require rules, declaration and medicalHelp. Send an explicit photoConsent boolean. None is exclusive among medical conditions. Submit only the last four identity digits. The signed-in account owns the admission even if the player has another phone.

Example response data for online admission, renewal and link orders follows.

```json
{"orderId":"order_example","gateway":"razorpay","membershipId":"142","code":"ATM-M-ABC","amount":450000,"currency":"INR","gatewayKey":"rzp_test_example"}
```

Pass amount directly to Razorpay. The membership remains pending_payment until capture. Repeating an identical pending online admission can resume its order.

| Operation | Request | Integration |
|---|---|---|
| Optional photo | POST /memberships/:id/photo | Owner or staff. Send content_type and data_base64 without a data URL prefix. JPEG, PNG or WebP up to 5 MiB. 201 returns url. Fetch that URL with authorization. |
| Family | GET /memberships/me | Newest first. Each row includes id, code, firstName, phone, sport, planMonths, startDate, endDate, status, price, daysLeft, renewal, consentVersion, paidAt and payment. Legacy planMonths may be null. |
| Result | GET /memberships/by-code/:code | Owner only. Same shape as a family row. Poll as for bookings until active. Expired and cancelled are terminal. |
| Renewal | POST /memberships/:id/renew | K, 201. Send `{"planMonths":3,"startDate":"2027-04-01","price":450000,"termsAccepted":true}`. Start after the existing end date. Require renewed agreement if consentVersion changed. |
| SMS payment page | GET /pay/:code | Public. Show membership.firstName, sport, planMonths, price and expiresAt. The code is the secret URL component, distinct from membership code. |
| Link checkout | POST /pay/:code | Public, K. Send `{"method":"upi"}`. Repeated requests reuse an order until paid. Recheck GET for ALREADY_PAID after checkout. |
| SMS receipt | GET /receipts/:code?token=… | Open the complete signed URL sent by SMS. Membership code alone does not grant access. Link lasts 15 minutes. Staff can provide a fresh PDF. |

## Admin changes

- Use existing customer create/update APIs with full_name, phone, gender and email. Send the same six-step JSON above plus customer_id and optional notes with a **staff** token and K. The 201 result includes id, membership_code, status=PENDING_PAYMENT and total_amount in rupees. Switch from the old notes marker to structured fields. Legacy customer_id, plan_id, start_date and notes requests retain immediate activation.
- **POST /memberships/:id/payments** (staff, K, 201) with `{"method":"CASH","amount":4500,"transaction_reference":null}`. CASH, UPI and CARD are supported. Use a unique reference when available. Display id, receipt_no, status and paid_at.
- **POST /memberships/:id/payment-link** (staff, K, 201) with `{"amount":4500}`. Returns url and expires_at. Delivery is queued. Reissuing invalidates earlier unpaid links. Valid for 24 hours.
- **GET /memberships/:id/receipt** (staff) returns the same A4 paid receipt PDF as the SMS link. A 404 before payment is expected.
- Configure sport_id, duration_days, duration_months (3, 6, 9 or 12), is_active and positive rupee price through staff plan creation or PATCH /memberships/plans/:id. Only explicit month plans are listed for sale. Legacy day lengths are preserved. Six-step dates use calendar months minus one day, inclusive.
- PATCH /gallery/:id accepts caption, sort_order and is_published. PUT /settings supports opening_hours, booking_terms_version and consent_version. Resource operating hours control booking availability.

## Error recovery

| HTTP and code | Action |
|---|---|
| 400 OTP_INVALID | Display error.attemptsLeft. Request a fresh code at zero. |
| 410 OTP_EXPIRED, 429 RATE_LIMITED | Restart verification or respect the cooldown. Maximum three sends per phone per 15 minutes. |
| 401, 403, 404 | Reauthenticate, check role or show unavailable. Other customers' records return 404. |
| 409 PRICE_CHANGED | Show error.price in the request’s units and reconfirm with a new key. |
| 409 SLOT_TAKEN, HOLD_EXPIRED, HOLD_PRICE_LOCKED | Refresh availability. For a locked old quote, wait for expiry or choose another slot. |
| 409 TERMS_NOT_ACCEPTED, TERMS_CHANGED, CONSENT_CHANGED | Refresh site info and display current terms before asking again. |
| 409 MEMBERSHIP_OVERLAP, ADMISSION_REQUIRED | Check family history. A legacy record without a complete form needs a new admission. |
| 409 ALREADY_PAID, 410 LINK_EXPIRED | Stop checkout. Show paid or ask the desk to issue a new link. |
| 409 IDEMPOTENCY_CONFLICT | Check the original action before starting a different one. |
| 422 INVALID, OUTSIDE_BOOKING_WINDOW | Highlight error.field if present or reselect a date. |
| Network or 5xx | Retry the identical request with its original key. Check status before another payment. |

## Deployment and verification

Run `npm run db:migrate` with the intended database before starting the new server. Confirm local opening hours (default 06:00–22:00), desk phone, cancellation policy and consent versions with the centre. Assign calendar durations to existing sellable plans. Set QUICK_BOOKING_URL and PUBLIC_API_URL to the frontend and API origins without /api/v1.

Configure MSG91_AUTH_KEY and approved flow IDs. MSG91_QUICK_OTP_TEMPLATE_ID uses otp, MSG91_PAYMENT_LINK_TEMPLATE_ID uses payment_url, and MSG91_MEMBERSHIP_TEMPLATE_ID uses sport, reference, valid_till and receipt in this exact DLT template.

> Atmann: Your {#var#} membership is confirmed. Membership no {#var#}, valid till {#var#}. Receipt: {#var#}

The server polls facility.quick_sms every five seconds. Investigate unsent jobs with attempts=6 and reconcile provider acceptance before retrying ambiguous sends. Inspect LATE_PAYMENT_REQUIRES_REFUND events and REQUIRES_REFUND membership payments with the gateway. Refunds require operator action. Configure PAYMENT_PROVIDER=razorpay, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET. Verify real test-mode checkout, callbacks and device SMS delivery in staging before release.
