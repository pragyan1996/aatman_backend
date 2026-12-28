import { pool, one, required } from "../common.js";
const details = `SELECT m.*,c.full_name AS customer_name,c.phone,c.email,c.gender,p.name AS plan_name,CASE WHEN m.status<>'ACTIVE' THEN m.status WHEN m.start_date>($1 AT TIME ZONE $2)::date THEN 'UPCOMING' WHEN m.end_date<($1 AT TIME ZONE $2)::date THEN 'EXPIRED' ELSE 'ACTIVE' END AS effective_status FROM facility.memberships m JOIN facility.customers c ON c.id=m.customer_id JOIN facility.membership_plans p ON p.id=m.plan_id`;
export const plans = async () =>
  (await pool.query("SELECT * FROM facility.membership_plans ORDER BY id"))
    .rows;
export const plan = (id, db = pool) =>
  one(db, "SELECT * FROM facility.membership_plans WHERE id=$1", [id]).then(
    required,
  );
export const createPlan = (data) =>
  one(
    pool,
    "INSERT INTO facility.membership_plans(name,sport_id,duration_days,price,description,is_active,duration_months) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *",
    [
      data.name,
      data.sport_id,
      data.duration_days,
      data.price,
      data.description,
      data.is_active,
      data.duration_months,
    ],
  );
export const updatePlan = (id, data) => {
  const keys = Object.keys(data);
  return one(
    pool,
    `UPDATE facility.membership_plans SET ${keys.map((k, i) => k + "=$" + (i + 2)).join(",")},updated_at=now() WHERE id=$1 RETURNING *`,
    [id, ...Object.values(data)],
  ).then(required);
};
export async function list(q, zone) {
  const params = [new Date(), zone],
    where = [];
  const add = (val, expr) => {
    params.push(val);
    where.push(expr.replaceAll("?", "$" + params.length));
  };
  if (q.search)
    add(
      "%" + q.search + "%",
      "(customer_name ILIKE ? OR phone ILIKE ? OR membership_code ILIKE ?)",
    );
  if (q.phone) add(q.phone, "phone=?");
  if (q.status) add(q.status, "effective_status=?");
  const filter = where.length ? "WHERE " + where.join(" AND ") : "";
  const count = await one(
    pool,
    `SELECT count(*)::int total FROM (${details}) d ${filter}`,
    params,
  );
  const { rows } = await pool.query(
    `SELECT * FROM (${details}) d ${filter} ORDER BY created_at DESC,id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, q.limit, (q.page - 1) * q.limit],
  );
  return {
    items: rows,
    pagination: {
      page: q.page,
      limit: q.limit,
      total: count.total,
      pages: Math.ceil(count.total / q.limit),
    },
  };
}
export const detail = (id, zone, db = pool) =>
  one(db, details + " WHERE m.id=$3", [new Date(), zone, id]).then(required);
export const summary = (zone) =>
  one(
    pool,
    `SELECT count(*)::int total,count(*) FILTER(WHERE status='ACTIVE' AND start_date<=(now() AT TIME ZONE $1)::date AND end_date>=(now() AT TIME ZONE $1)::date)::int active,count(*) FILTER(WHERE status='ACTIVE' AND end_date<(now() AT TIME ZONE $1)::date)::int expired,count(*) FILTER(WHERE status='CANCELLED')::int cancelled FROM facility.memberships`,
    [zone],
  );
export const lockCustomer = (db, id) =>
  one(db, "SELECT id FROM facility.customers WHERE id=$1 FOR UPDATE", [
    id,
  ]).then(required);
export const overlap = (db, data, end) =>
  one(
    db,
    "SELECT id FROM facility.memberships WHERE customer_id=$1 AND plan_id=$2 AND status='ACTIVE' AND start_date<=$4 AND end_date>=$3 LIMIT 1",
    [data.customer_id, data.plan_id, data.start_date, end],
  );
export const insert = (db, data, plan, end, actor, code) =>
  one(
    db,
    "INSERT INTO facility.memberships(membership_code,customer_id,plan_id,plan_snapshot,start_date,end_date,total_amount,notes,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",
    [
      code,
      data.customer_id,
      plan.id,
      plan,
      data.start_date,
      end,
      plan.price,
      data.notes,
      actor,
    ],
  );
export const lock = (db, id) =>
  one(db, "SELECT * FROM facility.memberships WHERE id=$1 FOR UPDATE", [
    id,
  ]).then(required);
export const update = (db, id, data) => {
  const keys = Object.keys(data);
  return one(
    db,
    `UPDATE facility.memberships SET ${keys.map((k, i) => k + "=$" + (i + 2)).join(",")},updated_at=now() WHERE id=$1 RETURNING *`,
    [id, ...Object.values(data)],
  );
};
export const event = (db, id, type, before, after, actor) =>
  db.query(
    "INSERT INTO facility.membership_events(membership_id,event_type,previous_data,new_data,performed_by) VALUES($1,$2,$3,$4,$5)",
    [id, type, before, after, actor],
  );
export const events = async (id) =>
  (
    await pool.query(
      "SELECT e.*,u.name AS performed_by_name,u.role AS performed_by_role FROM facility.membership_events e LEFT JOIN facility.users u ON u.id=e.performed_by WHERE membership_id=$1 ORDER BY e.id",
      [id],
    )
  ).rows;
export const expiring = async (through, from) =>
  (
    await pool.query(
      "SELECT id FROM facility.memberships WHERE status='ACTIVE' AND end_date BETWEEN $1 AND $2 ORDER BY id LIMIT 100",
      [from, through],
    )
  ).rows;

export const correctionOverlap = (db, id, data, start, end) =>
  one(
    db,
    "SELECT id FROM facility.memberships WHERE id<>$1 AND customer_id=$2 AND plan_id=$3 AND status='ACTIVE' AND start_date<=$5 AND end_date>=$4 LIMIT 1",
    [id, data.customer_id, data.plan_id, start, end],
  );
