import { DateTime } from "luxon";
import { randomBytes } from "node:crypto";
import { pool, one, required, Joi, text, phone, id } from "../common.js";
import { dayBounds, today } from "../../utils/date-time.js";
import { input, reject, setting, paise } from "./common.js";
import { membershipOrder } from "./money.js";
import { event, lockCustomer } from "../memberships/membership.repository.js";
import { imageBytes } from "../operations/operations.service.js";
import { gallery } from "../operations/operations.validation.js";
const optional = text.allow("");
const email = Joi.string().trim().email().allow("");
const yesNo = Joi.boolean().strict();
const contact = Joi.object({
  name: text.required(),
  relation: text.required(),
  phone: phone.required(),
  email,
});
const calendar = Joi.string()
  .trim()
  .pattern(/^\d{4}-\d\d-\d\d$/);
const selection = {
  planMonths: Joi.number().valid(3, 6, 9, 12).required(),
  startDate: calendar.required(),
  price: id.required(),
};
const form = Joi.object({
  ...selection,
  sport: text.required(),
  member: Joi.object({
    firstName: text.required(),
    middleName: optional,
    lastName: text.required(),
    phone: phone.required(),
    email,
    dateOfBirth: calendar.required(),
    gender: text
      .lowercase()
      .valid("male", "female", "other", "prefer_not_to_say")
      .required(),
    address: Joi.object({
      line: Joi.string().trim().max(500).required(),
      city: text.required(),
      pin: Joi.string()
        .trim()
        .pattern(/^\d{6}$/)
        .required(),
      state: text.required(),
    }).required(),
    idType: optional,
    idLast4: Joi.string()
      .trim()
      .pattern(/^\d{4}$/)
      .allow(""),
    bloodGroup: optional,
    school: optional,
  }).required(),
  guardian: contact.allow(null),
  emergency: Joi.alternatives()
    .try(
      Joi.object({ sameAsGuardian: yesNo.valid(true).required() }),
      contact.keys({ sameAsGuardian: yesNo.valid(false) }),
    )
    .required(),
  pickup: optional,
  training: Joi.object({
    membershipType: text
      .lowercase()
      .valid("coaching", "training", "fitness")
      .required(),
    level: text.required(),
    bestTime: text.required(),
    experience: text.required(),
    otherSports: optional,
  }).required(),
  medical: Joi.object({
    conditions: Joi.array().items(text).unique().min(1).required(),
    note: Joi.string().trim().max(1000).allow(""),
    consent: yesNo.required(),
    details: Joi.object({
      heightCm: Joi.number().positive().allow(""),
      weightKg: Joi.number().positive().allow(""),
      injuries: optional,
      allergies: optional,
      medicines: optional,
      doctor: optional,
    }),
  }).required(),
  consents: Joi.object({
    version: text.required(),
    agreed: Joi.array()
      .items(text.valid("rules", "declaration", "medicalHelp", "parent"))
      .unique()
      .required(),
  }).required(),
  photoConsent: yesNo.required(),
});
function validate(v) {
  dayBounds(v.member.dateOfBirth);
  if (v.member.dateOfBirth > today())
    reject("INVALID", 422, { field: "member.dateOfBirth" });
  const minor =
    DateTime.fromISO(v.member.dateOfBirth).plus({ years: 18 }).toISODate() >
    today();
  if ((minor || v.emergency.sameAsGuardian) && !v.guardian)
    reject("INVALID", 422, { field: "guardian" });
  if (minor && !v.consents.agreed.includes("parent"))
    reject("INVALID", 422, { field: "guardianConsent" });
  for (const key of ["rules", "declaration", "medicalHelp"])
    if (!v.consents.agreed.includes(key))
      reject("INVALID", 422, { field: key });
  if (
    v.medical.conditions.length > 1 &&
    v.medical.conditions.some((c) => c.toLowerCase() === "none")
  )
    reject("INVALID", 422, { field: "medical.conditions" });
}
export async function join(req, db) {
  const staff = !!req.user;
  const schema = staff
    ? form.keys({
        customer_id: id.required(),
        notes: Joi.string().trim().max(5000).allow(""),
      })
    : form;
  const { customer_id, notes, ...v } = input(schema, req.body);
  validate(v);
  return save(db, req.owner || customer_id, v, req.user?.id, notes);
}
async function save(db, owner, v, actor, notes, previous) {
  dayBounds(v.startDate);
  if (v.startDate < today()) reject("INVALID", 422, { field: "startDate" });
  await lockCustomer(db, owner);
  const plan = required(
    await one(
      db,
      `SELECT p.*,s.code AS sport FROM facility.membership_plans p JOIN facility.sports s ON s.id=p.sport_id WHERE p.is_active AND s.is_active AND s.code=$1 AND p.duration_months=$2 AND p.price>0 FOR SHARE`,
      [v.sport, v.planMonths],
    ),
  );
  if (paise(plan.price) !== v.price)
    reject("PRICE_CHANGED", 409, { price: paise(plan.price) });
  if (v.consents.version !== (await setting(db, "consent_version")))
    reject("CONSENT_CHANGED");
  const end = DateTime.fromISO(v.startDate)
    .plus({ months: v.planMonths })
    .minus({ days: 1 })
    .toISODate();
  const match = await one(
    db,
    `SELECT *,admission=$8::jsonb AS same_form FROM facility.memberships WHERE customer_id=$1 AND plan_snapshot->>'sport'=$2 AND status<>'CANCELLED' AND start_date<=$3 AND end_date>=$4 AND lower(admission#>>'{member,firstName}')=lower($5) AND lower(admission#>>'{member,lastName}')=lower($6) AND admission#>>'{member,dateOfBirth}'=$7 FOR UPDATE`,
    [
      owner,
      v.sport,
      end,
      v.startDate,
      v.member.firstName,
      v.member.lastName,
      v.member.dateOfBirth,
      v,
    ],
  );
  if (
    !actor &&
    match?.same_form &&
    match.source === "ONLINE" &&
    match.status === "PENDING_PAYMENT" &&
    String(match.renewal_of ?? "") === String(previous ?? "")
  )
    return membershipOrder(db, match);
  if (match) reject("MEMBERSHIP_OVERLAP");
  const row = await one(
    db,
    `INSERT INTO facility.memberships(membership_code,customer_id,plan_id,plan_snapshot,start_date,end_date,total_amount,status,notes,created_by,source,membership_type,renewal_of,admission,consent_version,consents_accepted_at,photo_consent)
 VALUES($1,$2,$3,$4,$5,$6,$7,'PENDING_PAYMENT',$8,$9,$10,$11,$12,$13,$14,now(),$15) RETURNING *`,
    [
      "ATM-M-" + randomBytes(8).toString("hex").toUpperCase(),
      owner,
      plan.id,
      plan,
      v.startDate,
      end,
      plan.price,
      notes,
      actor,
      actor ? "DESK" : "ONLINE",
      v.training.membershipType.toUpperCase(),
      previous,
      v,
      v.consents.version,
      v.photoConsent,
    ],
  );
  await event(db, row.id, "CREATED", null, { status: row.status }, actor);
  if (actor)
    return {
      id: row.id,
      membership_code: row.membership_code,
      status: row.status,
      total_amount: row.total_amount,
    };
  return membershipOrder(db, row);
}
export async function renew(req, db) {
  const { termsAccepted, ...selectionData } = input(
    Joi.object({ ...selection, termsAccepted: yesNo }),
    req.body,
  );
  const m = required(
    await one(
      db,
      "SELECT * FROM facility.memberships WHERE id=$1 AND customer_id=$2",
      [req.input.params.id, req.owner],
    ),
  );
  if (
    m.status !== "ACTIVE" ||
    !m.admission?.member ||
    !m.admission?.consents ||
    !m.admission?.training
  )
    reject("ADMISSION_REQUIRED");
  if (selectionData.startDate <= m.end_date) reject("MEMBERSHIP_OVERLAP");
  const version = await setting(db, "consent_version");
  if (m.consent_version !== version && !termsAccepted)
    reject("CONSENT_CHANGED");
  const v = input(form, {
    ...m.admission,
    ...selectionData,
    consents: { ...m.admission.consents, version },
  });
  validate(v);
  return save(db, req.owner, v, null, null, m.id);
}
export async function mine(req) {
  const rows = (
    await pool.query(
      `SELECT m.*,s.code,c.full_name,c.phone,p.paid_at,p.method,p.gateway_method,p.transaction_reference,greatest(m.end_date-$2::date,0) AS remaining
 FROM facility.memberships m JOIN facility.customers c ON c.id=m.customer_id JOIN facility.membership_plans plan ON plan.id=m.plan_id LEFT JOIN facility.sports s ON s.id=plan.sport_id
 LEFT JOIN facility.membership_payments p ON p.membership_id=m.id AND p.status='SUCCESS'
 WHERE m.customer_id=$1 AND ($3::text IS NULL OR m.membership_code=$3) ORDER BY m.created_at DESC,m.id DESC`,
      [req.owner, today(), req.params.code],
    )
  ).rows;
  return rows.map((m) => ({
    id: m.id,
    code: m.membership_code,
    firstName: m.admission?.member?.firstName || m.full_name.split(" ")[0],
    phone: m.admission?.member?.phone || m.phone,
    sport: m.plan_snapshot.sport || m.code,
    planMonths: m.plan_snapshot.duration_months ?? null,
    startDate: m.start_date,
    endDate: m.end_date,
    status:
      m.status === "ACTIVE" && m.end_date < today()
        ? "expired"
        : m.status.toLowerCase(),
    price: paise(m.total_amount),
    daysLeft: m.remaining,
    renewal: !!m.renewal_of,
    paidAt: m.paid_at,
    payment: m.method
      ? {
          method: m.gateway_method || m.method.toLowerCase(),
          reference: m.transaction_reference,
        }
      : null,
    consentVersion: m.consent_version,
  }));
}
export async function photo(req, res) {
  const { id } = required(
    await one(
      pool,
      "SELECT id FROM facility.memberships WHERE id=$1 AND ($2::bigint IS NULL OR customer_id=$2)",
      [req.input.params.id, req.owner],
    ),
  );
  if (req.method === "POST") {
    const data = input(gallery.keys({ title: Joi.forbidden() }), req.body);
    await pool.query(
      "INSERT INTO facility.member_photos(membership_id,content_type,image_data) VALUES($1,$2,$3) ON CONFLICT(membership_id) DO UPDATE SET content_type=excluded.content_type,image_data=excluded.image_data,created_at=now()",
      [id, data.content_type, imageBytes(data)],
    );
    return res.status(201).json({
      success: true,
      data: { url: "/api/v1/memberships/" + id + "/photo" },
    });
  }
  const p = required(
    await one(
      pool,
      "SELECT * FROM facility.member_photos WHERE membership_id=$1",
      [id],
    ),
  );
  res
    .type(p.content_type)
    .set("Cache-Control", "private, no-store")
    .send(p.image_data);
}
