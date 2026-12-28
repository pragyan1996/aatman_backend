import { randomInt, createHmac } from "node:crypto";
import { Joi, one, phone, text, pool, transaction } from "../common.js";
import sms from "../notifications/sms.provider.js";
import { env } from "../../config/env.js";
import { digest, secret, input, reject } from "./common.js";
const profile = Joi.object({
  name: text.required(),
  phone: phone.required(),
  gender: Joi.string()
    .trim()
    .lowercase()
    .valid("male", "female", "other", "prefer_not_to_say")
    .required(),
});
const hash = (phone, code) =>
  createHmac("sha256", env.jwtSecret)
    .update("quick:" + phone + ":" + code)
    .digest("hex");
async function lock(db, phone) {
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    "otp:" + phone,
  ]);
}
export async function send(req) {
  const { phone } = input(profile, req.body);
  return transaction(async (db) => {
    await lock(db, phone);
    const limit = await one(
      db,
      "SELECT count(*)>=3 OR max(sent_at)>clock_timestamp()-interval '30 seconds' AS limited FROM facility.customer_otp_challenges WHERE phone=$1 AND sent_at>clock_timestamp()-interval '15 minutes'",
      [phone],
    );
    if (limit.limited) reject("RATE_LIMITED", 429);
    const code = String(randomInt(100000, 1000000));
    await db.query(
      "DELETE FROM facility.customer_otp_challenges WHERE phone=$1 AND sent_at<now()-interval '15 minutes'",
      [phone],
    );
    await db.query(
      "UPDATE facility.customer_otp_challenges SET consumed=true WHERE phone=$1",
      [phone],
    );
    await db.query(
      "INSERT INTO facility.customer_otp_challenges(phone,code_hash,expires_at) VALUES($1,$2,clock_timestamp()+interval '5 minutes')",
      [phone, hash(phone, code)],
    );
    await sms.send(
      phone,
      { otp: code },
      process.env.MSG91_QUICK_OTP_TEMPLATE_ID || null,
    );
    return { sent: true, expiresInSeconds: 300, resendInSeconds: 30 };
  });
}
export async function verify(req) {
  const { phone, name, gender, code, smsConsent } = input(
    profile.keys({
      code: Joi.string()
        .trim()
        .pattern(/^\d{6}$/)
        .required(),
      smsConsent: Joi.boolean().strict().required(),
    }),
    req.body,
  );
  const result = await transaction(async (db) => {
    await lock(db, phone);
    const c = await one(
      db,
      "SELECT *,expires_at<=clock_timestamp() AS expired FROM facility.customer_otp_challenges WHERE phone=$1 ORDER BY id DESC LIMIT 1 FOR UPDATE",
      [phone],
    );
    if (!c || c.expired || c.consumed || c.attempts >= 5)
      reject("OTP_EXPIRED", 410);
    if (hash(phone, code) !== c.code_hash) {
      await db.query(
        "UPDATE facility.customer_otp_challenges SET attempts=attempts+1 WHERE id=$1",
        [c.id],
      );
      return { attemptsLeft: 4 - c.attempts };
    }
    await db.query(
      "UPDATE facility.customer_otp_challenges SET consumed=true WHERE id=$1",
      [c.id],
    );
    const user = await one(
      db,
      `INSERT INTO facility.customers(full_name,phone,gender,phone_verified,sms_consent_at) VALUES($1,$2,$3,true,CASE WHEN $4 THEN now() END)
 ON CONFLICT(phone) DO UPDATE SET full_name=excluded.full_name,gender=excluded.gender,phone_verified=true,sms_consent_at=excluded.sms_consent_at,updated_at=now() RETURNING id`,
      [name, phone, gender.toUpperCase(), smsConsent],
    );
    const token = "qb_" + secret();
    const session = await one(
      db,
      "INSERT INTO facility.customer_sessions(customer_id,token_hash,expires_at) VALUES($1,$2,now()+interval '30 days') RETURNING expires_at",
      [user.id, digest(token)],
    );
    return {
      verified: true,
      customer: { phone, name, gender },
      token,
      expiresAt: session.expires_at,
    };
  });
  if (result.attemptsLeft !== undefined) reject("OTP_INVALID", 400, result);
  return result;
}
export async function logout(req, res) {
  await pool.query(
    "UPDATE facility.customer_sessions SET revoked_at=now() WHERE id=$1",
    [req.sessionId],
  );
  res.sendStatus(204);
}
