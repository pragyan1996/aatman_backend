import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { DateTime } from "luxon";
import { transaction, fail } from "../common.js";
import { env } from "../../config/env.js";
import { today } from "../../utils/date-time.js";
import otp from "../../services/otp.service.js";
import sms from "./sms.provider.js";
import * as repo from "./notifications.repository.js";
import { setPassword } from "../auth/auth.repository.js";
import { detail as booking } from "../bookings/booking.service.js";
import { detail as membership } from "../memberships/membership.service.js";
import { expiring } from "../memberships/membership.repository.js";
import { settings } from "../operations/operations.service.js";
export const document = (kind, id) =>
  kind === "booking" ? booking(id) : membership(id);
export async function requestReset(email) {
  if (!process.env.MSG91_AUTH_KEY || !process.env.MSG91_TEMPLATE_ID)
    throw fail(503, "SMS service is not configured", "SMS_NOT_CONFIGURED");
  return transaction(async (db) => {
    const user = await repo.resetUser(db, email);
    if (!user?.phone)
      return {
        message: "If an eligible account exists, a reset code has been sent",
      };
    const c = await repo.resetChallenge(db, email);
    if (c?.cooling)
      return {
        message: "If an eligible account exists, a reset code has been sent",
      };
    await otp.sendOtp(user.phone.replace(/^\+/, ""));
    await repo.saveReset(db, email, user.phone);
    return {
      message: "If an eligible account exists, a reset code has been sent",
    };
  });
}
export async function resetPassword(data) {
  const result = await transaction(async (db) => {
    const user = await repo.resetUser(db, data.email),
      c = await repo.resetChallenge(db, data.email);
    if (
      !user ||
      !c ||
      !c.valid ||
      c.consumed ||
      c.attempts >= 5 ||
      c.phone !== user.phone
    )
      return { invalid: true };
    await repo.attemptReset(db, data.email);
    const valid = await otp.verifyOtp(c.phone.replace(/^\+/, ""), data.code);
    if (!valid) return { invalid: true };
    await setPassword(db, user.id, await bcrypt.hash(data.new_password, 12));
    await repo.consumeReset(db, data.email);
    return { password_changed: true, sessions_revoked: true };
  });
  if (result.invalid) throw fail(400, "Invalid or expired reset code");
  return result;
}
export async function requestPhone(id) {
  return transaction(async (db) => {
    const customer = await repo.customer(db, id),
      c = await repo.challenge(db, id);
    if (c?.cooling)
      throw fail(429, "Wait 60 seconds before requesting another code");
    await otp.sendOtp(customer.phone.replace(/^\+/, ""));
    await repo.saveChallenge(db, id, customer.phone);
    return { accepted: true };
  });
}
export async function verifyPhone(id, code) {
  const result = await transaction(async (db) => {
    const customer = await repo.customer(db, id),
      c = await repo.challenge(db, id);
    if (
      !c ||
      !c.valid ||
      c.consumed ||
      c.attempts >= 5 ||
      c.phone !== customer.phone
    )
      return { invalid: true };
    await repo.attempt(db, id);
    if (!(await otp.verifyOtp(c.phone.replace(/^\+/, ""), code)))
      return { invalid: true };
    await repo.verify(db, id);
    await repo.consume(db, id);
    return { phone_verified: true };
  });
  if (result.invalid) throw fail(400, "Invalid or expired verification code");
  return result;
}
export async function send(kind, id, actor, { pdf = false } = {}) {
  const record = await document(kind, id);
  let link = "";
  if (pdf) {
    if (!process.env.PUBLIC_API_URL)
      throw fail(503, "PUBLIC_API_URL is required for document delivery");
    const base = new URL(process.env.PUBLIC_API_URL);
    if (!["https:", "http:"].includes(base.protocol))
      throw fail(503, "PUBLIC_API_URL must be an HTTP(S) URL");
    const token = jwt.sign({ kind }, env.jwtSecret, {
      subject: String(id),
      audience: "facility-documents",
      issuer: "aatman-api",
      expiresIn: "15m",
      algorithm: "HS256",
    });
    link =
      base.toString().replace(/\/$/, "") +
      "/api/v1/documents/" +
      kind +
      "/" +
      id +
      "?token=" +
      encodeURIComponent(token);
  }
  try {
    const result = await sms.send(record.phone, {
      name: record.customer_name,
      reference: record.booking_code || record.membership_code,
      document_url: link,
      kind,
    });
    await repo.log(kind, id, actor, "SENT");
    return { ...result, document_link_expires_in: pdf ? 900 : undefined };
  } catch (e) {
    await repo.log(kind, id, actor, "FAILED");
    throw e;
  }
}
export function verifyDocument(kind, id, token) {
  let claims;
  try {
    claims = jwt.verify(token, env.jwtSecret, {
      algorithms: ["HS256"],
      audience: "facility-documents",
      issuer: "aatman-api",
    });
  } catch {
    throw fail(401, "Document link is invalid or expired");
  }
  if (claims.kind !== kind || claims.sub !== String(id))
    throw fail(401, "Document link is invalid or expired");
}
export async function bulkReminders(actor) {
  const config = (await settings()).reminders;
  if (!config.enabled) throw fail(422, "Membership reminders are disabled");
  const rows = await expiring(
    DateTime.fromISO(today()).plus({ days: config.days_before }).toISODate(),
    today(),
  );
  const results = [];
  for (const row of rows) {
    try {
      await send("membership", row.id, actor);
      results.push({ id: row.id, accepted: true });
    } catch (e) {
      results.push({
        id: row.id,
        accepted: false,
        error_code: e.code || "DELIVERY_FAILED",
      });
    }
  }
  return { results, limit: 100 };
}
