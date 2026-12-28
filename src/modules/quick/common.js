import { Joi, one, pool, fail, transaction, ok } from "../common.js";
import { idempotent } from "../bookings/booking.service.js";
import { createHash, randomBytes } from "node:crypto";
import { authenticate } from "../auth/auth.service.js";

import Decimal from "decimal.js";
export const digest = (v) => createHash("sha256").update(v).digest("hex");
export const secret = () => randomBytes(32).toString("base64url");
export const paise = (amount) => new Decimal(amount).times(100).toNumber();
export function reject(code, status = 409, details = {}) {
  throw Object.assign(fail(status, code.replaceAll("_", " "), code), {
    quickDetails: details,
  });
}
export function input(schema, value) {
  const result = schema.required().validate(value);
  if (result.error)
    reject("INVALID", 422, { field: result.error.details[0].path.join(".") });
  return result.value;
}
export const setting = async (db, key) =>
  (await one(db, "SELECT value FROM facility.settings WHERE key=$1", [key]))
    ?.value;
export const isCustomer = (req) =>
  req.get("Authorization")?.startsWith("Bearer qb_");
export async function customer(req, res, next) {
  const token = req.get("Authorization")?.slice(7);
  if (!isCustomer(req)) reject("UNAUTHENTICATED", 401);
  const row = await one(
    pool,
    "SELECT id,customer_id FROM facility.customer_sessions WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()",
    [digest(token)],
  );
  if (!row) reject("UNAUTHENTICATED", 401);
  req.owner = row.customer_id;
  req.sessionId = row.id;
  next();
}
export const either = (req, res, next) =>
  (isCustomer(req) ? customer : authenticate)(req, res, next);
export const legacy = (req, res, next) =>
  req.get("Authorization") && !isCustomer(req) ? next("route") : next();
export const get =
  (fn, status = 200) =>
  async (req, res) =>
    ok(res, await fn(req), status);
export const write = (fn, status = 201) =>
  get(async (req) => {
    const key = input(Joi.string().guid(), req.get("Idempotency-Key"));
    const scope =
      "quick:" +
      (req.owner
        ? "customer:" + req.owner
        : req.user
          ? "staff:" + req.user.id
          : "link") +
      ":" +
      digest(req.path);
    return transaction((db) =>
      idempotent(db, scope, key, req.body ?? null, () => fn(req, db)),
    );
  }, status);
export const orderInfo = (p) => ({
  orderId: p.provider_order_id,
  gateway: p.provider,
  gatewayKey: p.provider === "razorpay" ? process.env.RAZORPAY_KEY_ID : null,
  currency: "INR",
});
