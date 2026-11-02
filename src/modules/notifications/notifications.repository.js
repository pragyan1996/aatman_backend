import { pool, one, required } from "../common.js";
export const resetUser = (db, email) =>
  one(
    db,
    "SELECT * FROM facility.users WHERE email=$1 AND is_active FOR UPDATE",
    [email],
  );
export const resetChallenge = (db, email) =>
  one(
    db,
    "SELECT *,expires_at>now() AS valid,sent_at>now()-interval '60 seconds' AS cooling FROM facility.password_reset_challenges WHERE email=$1 FOR UPDATE",
    [email],
  );
export const saveReset = (db, email, phone) =>
  db.query(
    "INSERT INTO facility.password_reset_challenges(email,phone,expires_at) VALUES($1,$2,now()+interval '5 minutes') ON CONFLICT(email) DO UPDATE SET phone=$2,expires_at=now()+interval '5 minutes',sent_at=now(),attempts=0,consumed=false",
    [email, phone],
  );
export const attemptReset = (db, email) =>
  db.query(
    "UPDATE facility.password_reset_challenges SET attempts=attempts+1 WHERE email=$1",
    [email],
  );
export const consumeReset = (db, email) =>
  db.query(
    "UPDATE facility.password_reset_challenges SET consumed=true WHERE email=$1",
    [email],
  );
export const customer = (db, id) =>
  one(db, "SELECT * FROM facility.customers WHERE id=$1 FOR UPDATE", [id]).then(
    required,
  );
export const challenge = (db, id) =>
  one(
    db,
    "SELECT *,expires_at>now() AS valid,sent_at>now()-interval '60 seconds' AS cooling FROM facility.phone_verification_challenges WHERE customer_id=$1 FOR UPDATE",
    [id],
  );
export const saveChallenge = (db, id, phone) =>
  db.query(
    "INSERT INTO facility.phone_verification_challenges(customer_id,phone,expires_at) VALUES($1,$2,now()+interval '5 minutes') ON CONFLICT(customer_id) DO UPDATE SET phone=$2,expires_at=now()+interval '5 minutes',sent_at=now(),attempts=0,consumed=false",
    [id, phone],
  );
export const attempt = (db, id) =>
  db.query(
    "UPDATE facility.phone_verification_challenges SET attempts=attempts+1 WHERE customer_id=$1",
    [id],
  );
export const verify = (db, id) =>
  db.query(
    "UPDATE facility.customers SET phone_verified=true,updated_at=now() WHERE id=$1",
    [id],
  );
export const consume = (db, id) =>
  db.query(
    "UPDATE facility.phone_verification_challenges SET consumed=true WHERE customer_id=$1",
    [id],
  );
export const log = (kind, id, actor, status) =>
  pool.query(
    "INSERT INTO facility.notification_attempts(kind,entity_id,performed_by,status) VALUES($1,$2,$3,$4)",
    [kind, id, actor, status],
  );
