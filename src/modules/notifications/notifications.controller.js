import PDFDocument from "pdfkit";
import { ok } from "../common.js";
import * as s from "./notifications.service.js";
// Generate a document from persisted booking/membership facts; never claim a pending payment was paid.
export async function render(kind, id, res) {
  const row = await s.document(kind, id);
  res
    .type("application/pdf")
    .attachment((row.booking_code || row.membership_code) + ".pdf")
    .set("Cache-Control", "no-store");
  const pdf = new PDFDocument({
    size: "A4",
    margin: 50,
    info: {
      Title: kind === "booking" ? "Booking receipt" : "Membership confirmation",
    },
  });
  pdf.on("error", () => res.destroy());
  pdf.pipe(res);
  pdf
    .fontSize(22)
    .text(kind === "booking" ? "Booking receipt" : "Membership confirmation");
  pdf.moveDown().fontSize(12);
  const fields =
    kind === "booking"
      ? [
          ["Reference", row.booking_code],
          ["Customer", row.customer_name],
          ["Resource", row.resource_name],
          ["Start", new Date(row.start_at).toISOString()],
          ["End", new Date(row.end_at).toISOString()],
          ["Status", row.status],
          ["Total INR", row.total_amount],
          ["Net paid INR", row.paid_amount],
          ["Outstanding INR", row.outstanding_amount],
        ]
      : [
          ["Reference", row.membership_code],
          ["Customer", row.customer_name],
          ["Plan", row.plan_name],
          ["Start date", new Date(row.start_date).toISOString().slice(0, 10)],
          ["End date", new Date(row.end_date).toISOString().slice(0, 10)],
          ["Status", row.effective_status],
          ["Plan amount INR", row.total_amount],
        ];
  for (const [label, value] of fields)
    pdf.text(label + ": " + String(value ?? ""), { width: 490 }).moveDown(0.5);
  if (kind === "membership")
    pdf
      .moveDown()
      .text(
        "Membership form. Please refer to the payment receipt for proof of payment.",
      );
  pdf.end();
}
export const bookingPdf = (req, res) =>
  render("booking", req.input.params.id, res);
export const membershipPdf = (req, res) =>
  render("membership", req.input.params.id, res);
export const requestReset = async (req, res) =>
  ok(res, await s.requestReset(req.input.body.email), 202);
export const reset = async (req, res) =>
  ok(res, await s.resetPassword(req.input.body));
export const requestPhone = async (req, res) =>
  ok(res, await s.requestPhone(req.input.params.id), 202);
export const verifyPhone = async (req, res) =>
  ok(res, await s.verifyPhone(req.input.params.id, req.input.body.code));
export const bookingSms = async (req, res) =>
  ok(res, await s.send("booking", req.input.params.id, req.user.id), 202);
export const receiptSms = async (req, res) =>
  ok(
    res,
    await s.send("booking", req.input.params.id, req.user.id, { pdf: true }),
    202,
  );
export const reminder = async (req, res) =>
  ok(res, await s.send("membership", req.input.params.id, req.user.id), 202);
export const membershipSms = async (req, res) =>
  ok(
    res,
    await s.send("membership", req.input.params.id, req.user.id, { pdf: true }),
    202,
  );
export const bulk = async (req, res) =>
  ok(res, await s.bulkReminders(req.user.id));
export async function publicDocument(req, res) {
  const { kind, id } = req.input.params;
  s.verifyDocument(kind, id, req.input.query.token);
  return render(kind, id, res);
}
