import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { validate, params } from "../common.js";
import { authenticate, admin } from "../auth/auth.service.js";
import * as v from "./notifications.validation.js";
import * as c from "./notifications.controller.js";
export const publicRoutes = Router();
const limit = () =>
  rateLimit({
    windowMs: 900000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      success: false,
      message: "Too many requests",
      error: { code: "RATE_LIMITED" },
    },
  });
publicRoutes.post(
  "/auth/password-reset/request",
  limit(),
  validate(v.requestReset),
  c.requestReset,
);
publicRoutes.post(
  "/auth/password-reset/verify",
  limit(),
  validate(v.reset),
  c.reset,
);
publicRoutes.get(
  "/documents/:kind/:id",
  validate(v.documentParams, "params"),
  validate(v.token, "query"),
  c.publicDocument,
);
const r = Router();
r.use(authenticate);
r.post(
  "/customers/:id/phone-verification/request",
  limit(),
  params,
  c.requestPhone,
);
r.post(
  "/customers/:id/phone-verification/verify",
  limit(),
  params,
  validate(v.verify),
  c.verifyPhone,
);
r.get("/bookings/:id/receipt.pdf", params, c.bookingPdf);
r.post("/bookings/:id/sms", limit(), params, c.bookingSms);
r.post("/bookings/:id/receipt/sms", limit(), params, c.receiptSms);
r.get("/memberships/:id/pdf", params, c.membershipPdf);
r.post("/memberships/:id/send-pdf", limit(), params, c.membershipSms);
r.post("/memberships/:id/reminders", limit(), params, c.reminder);
r.post("/memberships/reminders/bulk", admin, limit(), c.bulk);
export default r;
