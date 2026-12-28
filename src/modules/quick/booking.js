import { randomBytes } from "node:crypto";
import { DateTime } from "luxon";
import { pool, one, required, Joi, text, id, transaction } from "../common.js";
import { env } from "../../config/env.js";
import { local } from "../../utils/date-time.js";
import { check, locked } from "../bookings/booking.service.js";
import * as repo from "../bookings/booking.repository.js";
import * as payments from "../payments/payment.repository.js";
import { createOrder } from "../payments/provider.js";
import { render } from "../notifications/notifications.controller.js";
import { dates } from "./browse.js";
import { input, reject, setting, orderInfo, paise } from "./common.js";
const price = (b) => ({
  base: Number(b.total_amount),
  total: Number(b.total_amount),
});
export async function hold(req, db) {
  const v = input(
    Joi.object({
      sportId: text.required(),
      facilityId: text.required(),
      date: text.required(),
      slotId: Joi.string().trim().required(),
      startHour: Joi.number().min(0).less(24).required(),
      durationMinutes: id.required(),
      people: id.required(),
      displayedPrice: Joi.number().min(0).required(),
    }),
    req.body,
  );
  dates(v.sportId, v.date);
  if (v.slotId !== [v.facilityId, v.date, v.startHour].join("-"))
    reject("INVALID", 422, { field: "slotId" });
  const start = DateTime.fromISO(v.date, { zone: env.timezone }).plus({
    minutes: v.startHour * 60,
  });
  const data = {
    booking_source: "ONLINE",
    participants: v.people,
    start_at: start.toISO(),
    end_at: start.plus({ minutes: v.durationMinutes }).toISO(),
  };
  const resource = required(
    await one(
      db,
      "SELECT r.id FROM facility.resources r JOIN facility.sports s ON s.id=r.sport_id WHERE r.public_code=$1 AND s.code=$2",
      [v.facilityId, v.sportId],
    ),
  );
  const r = await repo.lockResource(db, resource.id);
  await repo.expireResource(db, r.id);
  const prior = await one(
    db,
    "SELECT * FROM facility.bookings WHERE customer_id=$1 AND resource_id=$2 AND start_at=$3 AND end_at=$4 AND participants=$5 AND booking_source='ONLINE' AND status='HELD' FOR UPDATE",
    [req.owner, r.id, data.start_at, data.end_at, v.people],
  );
  let amount;
  try {
    amount = await check(db, r, data, prior?.id);
  } catch (e) {
    if (e.status === 409) reject("SLOT_TAKEN");
    throw e;
  }
  if (Number(amount) !== v.displayedPrice)
    reject("PRICE_CHANGED", 409, { price: Number(amount) });
  if (prior && Number(prior.total_amount) !== Number(amount))
    reject("HOLD_PRICE_LOCKED");
  const row = prior
    ? await one(
        db,
        "UPDATE facility.bookings SET hold_expires_at=clock_timestamp()+interval '10 minutes',updated_at=now() WHERE id=$1 RETURNING *",
        [prior.id],
      )
    : await repo.insert(db, {
        code: "AQB-" + randomBytes(8).toString("hex").toUpperCase(),
        customer: { id: req.owner },
        resource: r,
        data,
        amount,
        online: true,
        held: true,
        holdMinutes: 10,
      });
  await repo.event(
    db,
    row.id,
    prior ? "HOLD_REFRESHED" : "CREATED",
    null,
    row,
    null,
  );
  return {
    bookingId: row.booking_code,
    slotId: v.slotId,
    status: "held",
    holdExpiresAt: row.hold_expires_at,
    price: price(row),
  };
}
async function owned(db, owner, code) {
  const row = required(
    await one(
      db,
      "SELECT id FROM facility.bookings WHERE booking_code=$1 AND customer_id=$2",
      [code, owner],
    ),
  );
  const b = await locked(db, row.id);
  if (
    b.status !== "HELD" ||
    b.booking_source !== "ONLINE" ||
    b.payment_collection_type !== "ONLINE"
  )
    reject("HOLD_EXPIRED");
  return b;
}
export async function accept(req) {
  const { version } = input(Joi.object({ version: text.required() }), req.body);
  await transaction(async (db) => {
    const b = await owned(db, req.owner, req.params.id);
    if (version !== (await setting(db, "booking_terms_version")))
      reject("TERMS_CHANGED");
    await db.query(
      "UPDATE facility.bookings SET terms_version=$2,terms_accepted_at=now() WHERE id=$1",
      [b.id, version],
    );
  });
  return detail(req);
}
export async function order(req, db) {
  const { bookingId, method } = input(
    Joi.object({
      bookingId: text.required(),
      method: text
        .lowercase()
        .valid("upi", "card", "netbanking", "wallet")
        .required(),
    }),
    req.body,
  );
  const b = await owned(db, req.owner, bookingId);
  if (
    !b.terms_accepted_at ||
    b.terms_version !== (await setting(db, "booking_terms_version"))
  )
    reject("TERMS_NOT_ACCEPTED");
  if (!paise(b.total_amount)) reject("INVALID_AMOUNT", 422);
  let p = await payments.pending(db, b.id);
  if (!p)
    p = await one(
      db,
      "UPDATE facility.payments SET status='PENDING',gateway_method=$2 WHERE id=(SELECT id FROM facility.payments WHERE booking_id=$1 AND provider=$3 AND status='FAILED' ORDER BY id DESC LIMIT 1) RETURNING *",
      [b.id, method, env.provider],
    );
  if (!p) {
    const gateway = await createOrder(paise(b.total_amount), bookingId);
    p = await payments.online(
      db,
      b.id,
      b.total_amount,
      env.provider,
      gateway.id,
    );
    await db.query(
      "UPDATE facility.payments SET gateway_method=$2 WHERE id=$1",
      [p.id, method],
    );
    await repo.event(db, b.id, "PAYMENT_INITIATED", null, p, null);
  }
  return {
    ...orderInfo(p),
    bookingId,
    method: p.gateway_method || method,
    amount: Number(b.total_amount),
  };
}
export async function list(req) {
  const rows = (
    await pool.query(
      `SELECT b.*,c.full_name,c.phone,r.name,r.public_code,s.code,p.status AS payment_status,p.paid_at,p.transaction_reference,coalesce(p.gateway_method,lower(p.method)) AS method
 FROM facility.bookings b JOIN facility.customers c ON c.id=b.customer_id JOIN facility.resources r ON r.id=b.resource_id JOIN facility.sports s ON s.id=r.sport_id
 LEFT JOIN LATERAL (SELECT * FROM facility.payments WHERE booking_id=b.id ORDER BY (status='SUCCESS') DESC,id DESC LIMIT 1) p ON true
 WHERE b.customer_id=$1 AND ($2::text IS NULL OR b.booking_code=$2) ORDER BY b.created_at DESC,b.id DESC`,
      [req.owner, req.params.id],
    )
  ).rows;
  return rows.map((b) => {
    const start = local(b.start_at);
    let status = b.status.toLowerCase();
    if (status === "held") {
      if (b.hold_expires_at <= new Date()) status = "expired";
      else if (b.payment_status)
        status = "payment_" + b.payment_status.toLowerCase();
    }
    return {
      bookingId: b.booking_code,
      status,
      sportId: b.code,
      facilityId: b.public_code,
      facilityName: b.name,
      date: start.toISODate(),
      startHour: start.hour + start.minute / 60,
      durationMinutes: (b.end_at - b.start_at) / 60000,
      people: b.participants,
      price: price(b),
      customer: { name: b.full_name, phone: b.phone },
      holdExpiresAt: b.hold_expires_at,
      termsAccepted: b.terms_accepted_at
        ? { version: b.terms_version, acceptedAt: b.terms_accepted_at }
        : null,
      payment: b.method
        ? { method: b.method, reference: b.transaction_reference }
        : null,
      timeline: {
        heldAt: b.created_at,
        paidAt: b.paid_at,
        confirmedAt: ["confirmed", "completed"].includes(status)
          ? b.paid_at || b.created_at
          : null,
      },
    };
  });
}
export const detail = async (req) => required((await list(req))[0]);
export async function receipt(req, res) {
  const b = required(
    await one(
      pool,
      "SELECT id FROM facility.bookings WHERE customer_id=$1 AND booking_code=$2 AND EXISTS(SELECT FROM facility.payments WHERE booking_id=bookings.id AND status='SUCCESS')",
      [req.owner, req.params.id],
    ),
  );
  return render("booking", b.id, res);
}
