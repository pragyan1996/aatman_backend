import { pool, one, required, Joi, text } from "../common.js";
import { env } from "../../config/env.js";
import { today } from "../../utils/date-time.js";
import { input, secret, reject, paise, orderInfo } from "./common.js";
import { createOrder } from "../payments/provider.js";
import { event } from "../memberships/membership.repository.js";
const lock = async (db, id) =>
  required(
    await one(db, "SELECT * FROM facility.memberships WHERE id=$1 FOR UPDATE", [
      id,
    ]),
  );
function payable(m) {
  if (m.status === "ACTIVE") reject("ALREADY_PAID");
  if (m.status !== "PENDING_PAYMENT") reject("NOT_PAYABLE");
}
export async function membershipOrder(db, m, method) {
  payable(m);
  let p = await one(
    db,
    "SELECT * FROM facility.membership_payments WHERE membership_id=$1 AND status IN ('PENDING','FAILED') ORDER BY id DESC LIMIT 1",
    [m.id],
  );
  if (p?.status === "FAILED")
    await db.query(
      "UPDATE facility.membership_payments SET status='PENDING' WHERE id=$1",
      [p.id],
    );
  if (!p) {
    const order = await createOrder(paise(m.total_amount), m.membership_code);
    p = await one(
      db,
      "INSERT INTO facility.membership_payments(membership_id,amount,method,status,provider,provider_order_id,gateway_method) VALUES($1,$2,'ONLINE','PENDING',$3,$4,$5) RETURNING *",
      [m.id, m.total_amount, env.provider, order.id, method],
    );
  }
  return {
    ...orderInfo(p),
    membershipId: m.id,
    code: m.membership_code,
    amount: paise(m.total_amount),
  };
}
async function activate(db, m, p, reference, method) {
  payable(m);
  const receipt =
    "ATM-R-" +
    today().slice(0, 4) +
    "-" +
    String(
      (await one(db, "SELECT nextval('facility.receipt_no_seq') AS n")).n,
    ).padStart(6, "0");
  const row = await one(
    db,
    "UPDATE facility.membership_payments SET status='SUCCESS',paid_at=now(),receipt_no=$2,transaction_reference=$3,gateway_method=coalesce($4,gateway_method) WHERE id=$1 RETURNING id,receipt_no,status,paid_at",
    [p.id, receipt, reference, method],
  );
  await db.query(
    "UPDATE facility.memberships SET status='ACTIVE',updated_at=now() WHERE id=$1",
    [m.id],
  );
  await db.query(
    "UPDATE facility.payment_links SET paid_at=now() WHERE membership_id=$1",
    [m.id],
  );
  await db.query(
    "INSERT INTO facility.quick_sms(membership_id,dedupe) VALUES($1,$2) ON CONFLICT DO NOTHING",
    [m.id, "confirmation:" + m.id],
  );
  await event(db, m.id, "PAYMENT_VERIFIED", null, row, p.taken_by);
  return row;
}
const amount = Joi.number().strict().positive().precision(2).required();
async function deskMember(req, db, data) {
  const m = await lock(db, req.input.params.id);
  payable(m);
  if (paise(m.total_amount) !== paise(data.amount))
    reject("PRICE_CHANGED", 409, { price: Number(m.total_amount) });
  return m;
}
export async function desk(req, db) {
  const data = input(
    Joi.object({
      amount,
      method: text.valid("CASH", "UPI", "CARD").required(),
      transaction_reference: text.allow(null),
    }),
    req.body,
  );
  const m = await deskMember(req, db, data);
  const p = await one(
    db,
    "INSERT INTO facility.membership_payments(membership_id,amount,method,status,taken_by) VALUES($1,$2,$3,'PENDING',$4) RETURNING *",
    [m.id, m.total_amount, data.method, req.user.id],
  );
  return activate(db, m, p, data.transaction_reference);
}
export const linkUrl = (code) =>
  (process.env.QUICK_BOOKING_URL || "https://atmannyogasports.in").replace(
    /\/$/,
    "",
  ) +
  "/pay/" +
  code;
export async function issue(req, db) {
  const data = input(Joi.object({ amount }), req.body);
  const m = await deskMember(req, db, data);
  const code = secret();
  await db.query(
    "UPDATE facility.payment_links SET expires_at=now() WHERE membership_id=$1 AND expires_at>now()",
    [m.id],
  );
  const link = await one(
    db,
    "INSERT INTO facility.payment_links(code,membership_id,amount,expires_at,created_by) VALUES($1,$2,$3,now()+interval '24 hours',$4) RETURNING expires_at",
    [code, m.id, m.total_amount, req.user.id],
  );
  await db.query(
    "INSERT INTO facility.quick_sms(membership_id,link_code,dedupe) VALUES($1,$2,$2)",
    [m.id, code],
  );
  return { url: linkUrl(code), expires_at: link.expires_at };
}
async function readLink(db, code, writing) {
  const link = required(
    await one(
      db,
      "SELECT membership_id FROM facility.payment_links WHERE code=$1",
      [code],
    ),
  );
  const m = writing
    ? await lock(db, link.membership_id)
    : required(
        await one(db, "SELECT * FROM facility.memberships WHERE id=$1", [
          link.membership_id,
        ]),
      );
  const row = required(
    await one(
      db,
      "SELECT *,expires_at<=clock_timestamp() AS expired FROM facility.payment_links WHERE code=$1",
      [code],
    ),
  );
  if (row.paid_at) reject("ALREADY_PAID");
  if (row.expired) reject("LINK_EXPIRED", 410);
  payable(m);
  return { m, row };
}
export async function page(req) {
  const { m, row } = await readLink(pool, req.params.code, false);
  return {
    membership: {
      code: m.membership_code,
      firstName: m.admission.member.firstName,
      sport: m.plan_snapshot.sport,
      planMonths: m.plan_snapshot.duration_months,
      price: paise(m.total_amount),
      status: "pending_payment",
    },
    expiresAt: row.expires_at,
  };
}
export async function pay(req, db) {
  const { method } = input(
    Joi.object({
      method: text.valid("upi", "card", "netbanking", "wallet").required(),
    }),
    req.body,
  );
  const { m } = await readLink(db, req.params.code, true);
  return membershipOrder(db, m, method);
}
export async function membershipEvent(db, e) {
  const refund = e.type === "refund.processed";
  const peek = required(
    await one(
      db,
      "SELECT * FROM facility.membership_payments WHERE provider=$1 AND " +
        (refund ? "transaction_reference" : "provider_order_id") +
        "=$2",
      [env.provider, refund ? e.paymentId : e.orderId],
    ),
  );
  const m = await lock(db, peek.membership_id);
  const p = await one(
    db,
    "SELECT * FROM facility.membership_payments WHERE id=$1 FOR UPDATE",
    [peek.id],
  );
  if (paise(p.amount) !== e.amount) reject("AMOUNT_MISMATCH", 422);
  if (refund) {
    if (p.status === "REFUNDED") return { duplicate: true };
    if (!["SUCCESS", "REQUIRES_REFUND"].includes(p.status))
      reject("INVALID_STATE", 422);
    await db.query(
      "UPDATE facility.membership_payments SET status='REFUNDED' WHERE id=$1",
      [p.id],
    );
    if (p.status === "SUCCESS")
      await db.query(
        "UPDATE facility.memberships SET status='CANCELLED',updated_at=now() WHERE id=$1",
        [m.id],
      );
    await event(
      db,
      m.id,
      "REFUND_VERIFIED",
      null,
      { reference: e.reference },
      null,
    );
  } else if (e.type === "payment.failed") {
    await db.query(
      "UPDATE facility.membership_payments SET status='FAILED' WHERE id=$1 AND status='PENDING'",
      [p.id],
    );
  } else if (p.transaction_reference) {
    if (p.transaction_reference !== e.reference) reject("PAYMENT_CONFLICT");
    return { duplicate: true };
  } else if (m.status !== "PENDING_PAYMENT") {
    await db.query(
      "UPDATE facility.membership_payments SET status='REQUIRES_REFUND',transaction_reference=$2,paid_at=now() WHERE id=$1",
      [p.id, e.reference],
    );
    await event(
      db,
      m.id,
      "LATE_PAYMENT_REQUIRES_REFUND",
      null,
      { reference: e.reference },
      null,
    );
    return { processed: true, requires_refund: true };
  } else await activate(db, m, p, e.reference, e.method);
  return { processed: true };
}
