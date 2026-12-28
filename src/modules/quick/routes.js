import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { params, required } from "../common.js";
import { authenticate } from "../auth/auth.service.js";
import { customer, either, get, write, legacy, isCustomer } from "./common.js";
import * as auth from "./auth.js";
import * as browse from "./browse.js";
import * as b from "./booking.js";
import * as a from "./admission.js";
import * as m from "./money.js";
import { receipt } from "./delivery.js";
const r = Router();
r.use((req, res, next) => {
  res.vary("Authorization");
  if (
    req.get("Authorization") ||
    req.method === "POST" ||
    req.path.startsWith("/pay/")
  )
    res.set("Cache-Control", "no-store");
  next();
});
const limit = rateLimit({
  windowMs: 60000,
  limit: 60,
  message: {
    success: false,
    message: "Too many requests",
    error: { code: "RATE_LIMITED" },
  },
});
r.get("/sports", legacy, limit, get(browse.sports));
r.get("/availability", legacy, limit, get(browse.available));
r.get("/gallery", legacy, limit, get(browse.gallery));
r.get("/gallery/:id/image", legacy, params, browse.image);
r.get("/site-info", limit, get(browse.site));
r.get("/membership-plans", limit, get(browse.plans));
r.post("/auth/send-otp", get(auth.send));
r.post("/auth/verify-otp", get(auth.verify));
r.post("/auth/customer/logout", customer, auth.logout);
r.post("/bookings/hold", customer, write(b.hold));
r.post("/bookings/:id/accept-terms", customer, get(b.accept));
r.get("/bookings/me", customer, get(b.list));
r.get("/bookings/:id", legacy, customer, get(b.detail));
r.get("/bookings/:id/receipt", customer, b.receipt);
r.post("/payments/create-order", customer, write(b.order, 200));
r.post(
  "/memberships",
  (req, res, next) =>
    isCustomer(req) || req.body?.member || req.body?.consents
      ? next()
      : next("route"),
  either,
  write(a.join),
);
r.get("/memberships/me", customer, get(a.mine));
r.get(
  "/memberships/by-code/:code",
  customer,
  get(async (req) => required((await a.mine(req))[0])),
);
r.post("/memberships/:id/renew", customer, params, write(a.renew));
r.route("/memberships/:id/photo")
  .get(either, params, a.photo)
  .post(either, params, a.photo);
r.post("/memberships/:id/payments", authenticate, params, write(m.desk));
r.post("/memberships/:id/payment-link", authenticate, params, write(m.issue));
r.get("/memberships/:id/receipt", authenticate, params, receipt);
r.get("/pay/:code", limit, get(m.page));
r.post("/pay/:code", write(m.pay, 200));
r.get("/receipts/:code", receipt);
export default r;
