import { pool, one, required } from "../common.js";
export const settings = async (db = pool) =>
  (await db.query("SELECT key,value FROM facility.settings ORDER BY key")).rows;
export const saveSetting = (db, key, value) =>
  db.query(
    "INSERT INTO facility.settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=$2,updated_at=now()",
    [key, JSON.stringify(value)],
  );
export const lockResources = (db) =>
  db.query("SELECT id FROM facility.resources ORDER BY id FOR UPDATE");
export const closedDays = async () =>
  (await pool.query("SELECT * FROM facility.closed_days ORDER BY date")).rows;
export const closed = (db, date) =>
  one(db, "SELECT * FROM facility.closed_days WHERE date=$1", [date]);
export const overlaps = (db, s, e) =>
  one(
    db,
    "SELECT id FROM facility.bookings WHERE start_at<$2 AND end_at>$1 AND (status='CONFIRMED' OR (status='HELD' AND hold_expires_at>now())) LIMIT 1",
    [s, e],
  );
export const addClosed = (db, data, actor) =>
  one(
    db,
    "INSERT INTO facility.closed_days(date,reason,created_by) VALUES($1,$2,$3) RETURNING *",
    [data.date, data.reason, actor],
  );
export const deleteClosed = (id) =>
  one(pool, "DELETE FROM facility.closed_days WHERE id=$1 RETURNING *", [
    id,
  ]).then(required);
export const advisoryDay = (db, date) =>
  db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    "facility-day:" + date,
  ]);
export const closing = (db, date) =>
  one(db, "SELECT * FROM facility.day_closings WHERE date=$1", [date]);
export const dayBookings = async (db, s, e) =>
  (
    await db.query(
      "SELECT * FROM facility.booking_details WHERE start_at>=$1 AND start_at<$2 ORDER BY start_at,id",
      [s, e],
    )
  ).rows;
export const markNoShow = (db, id) =>
  one(
    db,
    "UPDATE facility.bookings SET status='NO_SHOW',reason_code='no_show',updated_at=now() WHERE id=$1 RETURNING *",
    [id],
  );
export const saveClosing = (db, data, snapshot, actor) =>
  one(
    db,
    `INSERT INTO facility.day_closings(date,status,snapshot,notes,closed_by) VALUES($1,'CLOSED',$2,$3,$4) ON CONFLICT(date) DO UPDATE SET status='CLOSED',snapshot=$2,notes=$3,closed_by=$4,closed_at=now(),reopened_by=NULL,reopened_at=NULL,reopen_reason=NULL RETURNING *`,
    [data.date, snapshot, data.notes, actor],
  );
export const reopen = (db, date, actor, reason) =>
  one(
    db,
    "UPDATE facility.day_closings SET status='REOPENED',reopened_by=$2,reopened_at=now(),reopen_reason=$3 WHERE date=$1 RETURNING *",
    [date, actor, reason],
  );
export const closeEvent = (db, id, type, data, actor) =>
  db.query(
    "INSERT INTO facility.day_close_events(closing_id,event_type,data,performed_by) VALUES($1,$2,$3,$4)",
    [id, type, data, actor],
  );
export const history = async (q) =>
  (
    await pool.query(
      "SELECT c.*,u.name AS closed_by_name FROM facility.day_closings c LEFT JOIN facility.users u ON u.id=c.closed_by ORDER BY date DESC LIMIT $1 OFFSET $2",
      [q.limit, (q.page - 1) * q.limit],
    )
  ).rows;
export const closeEvents = async (id) =>
  (
    await pool.query(
      "SELECT * FROM facility.day_close_events WHERE closing_id=$1 ORDER BY id",
      [id],
    )
  ).rows;
export const revenue = async (s, e, q = {}) =>
  (
    await pool.query(
      `SELECT (p.paid_at AT TIME ZONE $3)::date AS date,p.method,sum(CASE WHEN p.status='REFUNDED' THEN -p.amount ELSE p.amount END)::numeric(12,2) AS net_amount,sum(CASE WHEN p.status='SUCCESS' THEN p.amount ELSE 0 END)::numeric(12,2) AS gross_amount,sum(CASE WHEN p.status='REFUNDED' THEN p.amount ELSE 0 END)::numeric(12,2) AS refunded_amount,count(*)::int AS transaction_count FROM facility.payments p JOIN facility.bookings b ON b.id=p.booking_id JOIN facility.resources r ON r.id=b.resource_id WHERE ($4::bigint IS NULL OR r.sport_id=$4) AND ($5::bigint IS NULL OR b.resource_id=$5) AND p.status IN ('SUCCESS','REFUNDED') AND p.paid_at>=$1 AND p.paid_at<$2 GROUP BY 1,2 ORDER BY 1,2`,
      [
        s,
        e,
        process.env.FACILITY_TIMEZONE || "Asia/Kolkata",
        q.sport_id,
        q.resource_id,
      ],
    )
  ).rows;
export const dashboardCounts = (s, e) =>
  one(
    pool,
    `SELECT count(*)::int bookings,count(*) FILTER(WHERE status='CONFIRMED')::int confirmed,count(*) FILTER(WHERE status='NO_SHOW')::int no_show,count(*) FILTER(WHERE status='CANCELLED')::int cancelled,COALESCE(sum(total_amount) FILTER(WHERE status IN ('CONFIRMED','COMPLETED','NO_SHOW')),0)::numeric(12,2) booked_amount FROM facility.bookings WHERE start_at>=$1 AND start_at<$2`,
    [s, e],
  );
export const timetable = async (db = pool) =>
  (
    await db.query(
      "SELECT t.*,r.name AS resource_name,r.sport_id FROM facility.timetable t JOIN facility.resources r ON r.id=t.resource_id ORDER BY day_of_week,start_time,t.id",
    )
  ).rows;
export const removeTimetable = (db) =>
  db.query("DELETE FROM facility.timetable");
export const insertClass = (db, c) =>
  one(
    db,
    "INSERT INTO facility.timetable(resource_id,title,instructor,day_of_week,start_time,end_time,capacity,is_active) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
    [
      c.resource_id,
      c.title,
      c.instructor,
      c.day_of_week,
      c.start_time,
      c.end_time,
      c.capacity,
      c.is_active,
    ],
  );
export const futureClassConflict = (db, c, zone) =>
  one(
    db,
    `SELECT id FROM facility.bookings WHERE resource_id=$1 AND end_at>now() AND EXTRACT(DOW FROM start_at AT TIME ZONE $5)=$2 AND (start_at AT TIME ZONE $5)::time<$4::time AND (end_at AT TIME ZONE $5)::time>$3::time AND (status='CONFIRMED' OR (status='HELD' AND hold_expires_at>now())) LIMIT 1`,
    [c.resource_id, c.day_of_week, c.start_time, c.end_time, zone],
  );
export const gallery = async () =>
  (
    await pool.query(
      "SELECT id,title,caption,sort_order,is_published,content_type,octet_length(image_data) AS size_bytes,created_at FROM facility.gallery ORDER BY id DESC",
    )
  ).rows;
export const image = (id) =>
  one(pool, "SELECT * FROM facility.gallery WHERE id=$1", [id]).then(required);
export const upload = (data, actor, bytes) =>
  one(
    pool,
    "INSERT INTO facility.gallery(title,content_type,image_data,created_by,caption,sort_order,is_published) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,title,content_type,created_at",
    [
      data.title,
      data.content_type,
      bytes,
      actor,
      data.caption,
      data.sort_order ?? 0,
      data.is_published ?? true,
    ],
  );
export const deleteImage = (id) =>
  one(pool, "DELETE FROM facility.gallery WHERE id=$1 RETURNING id", [id]).then(
    required,
  );

export const dayCollections = async (db, s, e) =>
  (
    await db.query(
      "SELECT method,sum(CASE WHEN status='SUCCESS' THEN amount ELSE -amount END)::numeric(12,2) AS net_amount FROM facility.payments WHERE status IN ('SUCCESS','REFUNDED') AND paid_at>=$1 AND paid_at<$2 GROUP BY method",
      [s, e],
    )
  ).rows;
export const updateGallery = (id, data) =>
  one(
    pool,
    "UPDATE facility.gallery SET caption=coalesce($2,caption),sort_order=coalesce($3,sort_order),is_published=coalesce($4,is_published) WHERE id=$1 RETURNING id,caption,sort_order,is_published",
    [id, data.caption, data.sort_order, data.is_published],
  ).then(required);
