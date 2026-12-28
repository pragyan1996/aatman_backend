import jwt from "jsonwebtoken";
import PDFDocument from "pdfkit";
import { pool, one, transaction, required } from "../common.js";
import { env } from "../../config/env.js";
import sms from "../notifications/sms.provider.js";
import { verifyDocument } from "../notifications/notifications.service.js";
import { linkUrl } from "./money.js";
import { reject } from "./common.js";
import logger from "../../utils/logger.js";
export function receiptUrl(m) {
  const token = jwt.sign({ kind: "receipt" }, env.jwtSecret, {
    subject: String(m.membership_id),
    audience: "facility-documents",
    issuer: "aatman-api",
    expiresIn: "15m",
    algorithm: "HS256",
  });
  return (
    (process.env.PUBLIC_API_URL || "https://api.atmannyogasports.in").replace(
      /\/$/,
      "",
    ) +
    "/api/v1/receipts/" +
    m.membership_code +
    "?token=" +
    token
  );
}
// Each worker claims one item at a time. Other workers skip the locked row.
export async function deliver() {
  return transaction(async (db) => {
    const job = await one(
      db,
      `SELECT q.*,m.membership_code,m.end_date,m.status,m.plan_snapshot,c.phone,l.expires_at
 FROM facility.quick_sms q JOIN facility.memberships m ON m.id=q.membership_id JOIN facility.customers c ON c.id=m.customer_id
 LEFT JOIN facility.payment_links l ON l.code=q.link_code
 WHERE q.sent_at IS NULL AND q.next_try<=now() AND q.attempts<6
 AND ((q.link_code IS NULL AND m.status='ACTIVE' AND m.sms_sent_at IS NULL) OR (l.expires_at>now() AND m.status='PENDING_PAYMENT'))
 ORDER BY q.id LIMIT 1 FOR UPDATE OF q SKIP LOCKED`,
    );
    if (!job) return false;
    try {
      if (job.link_code)
        await sms.send(
          job.phone,
          { payment_url: linkUrl(job.link_code) },
          process.env.MSG91_PAYMENT_LINK_TEMPLATE_ID || null,
        );
      else
        await sms.send(
          job.phone,
          {
            sport: job.plan_snapshot.sport,
            reference: job.membership_code,
            valid_till: job.end_date,
            receipt: receiptUrl(job),
          },
          process.env.MSG91_MEMBERSHIP_TEMPLATE_ID || null,
        );
    } catch {
      await db.query(
        "UPDATE facility.quick_sms SET attempts=attempts+1,next_try=now()+interval '1 minute'*power(2,attempts) WHERE id=$1",
        [job.id],
      );
      logger.warn({ job: job.id }, "Quick Booking SMS delivery failed");
      return true;
    }
    await db.query("UPDATE facility.quick_sms SET sent_at=now() WHERE id=$1", [
      job.id,
    ]);
    if (!job.link_code)
      await db.query(
        "UPDATE facility.memberships SET sms_sent_at=now() WHERE id=$1",
        [job.membership_id],
      );
    return true;
  });
}
let running = false;
export async function drain() {
  if (running) return;
  running = true;
  try {
    for (let i = 0; i < 20; i++) if (!(await deliver())) break;
  } catch {
    logger.error("Quick Booking delivery queue failed");
  } finally {
    running = false;
  }
}
export async function receipt(req, res) {
  const publicLink = !!req.params.code;
  if (publicLink && !req.query.token) reject("UNAUTHENTICATED", 401);
  const row = required(
    await one(
      pool,
      `SELECT m.id,m.membership_code,m.start_date,m.end_date,m.plan_snapshot,m.admission->'member'->>'firstName' AS player,p.receipt_no,p.amount,p.method,p.paid_at,p.transaction_reference
 FROM facility.memberships m JOIN facility.membership_payments p ON p.membership_id=m.id AND p.status='SUCCESS' WHERE ` +
        (publicLink ? "m.membership_code" : "m.id") +
        "=$1",
      [req.params.code || req.input.params.id],
    ),
  );
  if (publicLink) verifyDocument("receipt", row.id, req.query.token);
  res
    .type("application/pdf")
    .attachment(row.receipt_no + ".pdf")
    .set("Cache-Control", "no-store");
  const doc = new PDFDocument({ size: "A4", margin: 54 });
  doc.on("error", () => res.destroy());
  doc.pipe(res);
  doc
    .fillColor("#13584e")
    .fontSize(15)
    .text("ATMANN  /  YOGA & SPORTS")
    .moveDown()
    .fontSize(26)
    .text("Membership receipt")
    .moveDown(0.4)
    .fontSize(13)
    .text(row.receipt_no)
    .moveDown(2);
  for (const [label, value] of Object.entries({
    Membership: row.membership_code,
    Player: row.player,
    Plan: row.plan_snapshot.name,
    Validity: row.start_date + " to " + row.end_date,
    Method: row.method,
    Reference: row.transaction_reference || "—",
    Paid: row.paid_at.toISOString(),
  })) {
    const y = doc.y;
    doc
      .fillColor("#607474")
      .fontSize(11)
      .text(label, 54, y)
      .fillColor("#152a32")
      .text(value, 180, y, { width: 350 })
      .moveDown();
  }
  doc
    .moveDown()
    .fontSize(18)
    .fillColor("#13584e")
    .text("Total paid     INR " + row.amount, 54);
  doc.end();
}
