import { pool, one, required } from "../common.js";
export const byEmail = (email) =>
  one(pool, "SELECT * FROM facility.users WHERE email=$1", [email]);
export const byToken = (subject, jti, version) =>
  one(
    pool,
    `SELECT id,name,email,role,permissions FROM facility.users WHERE id=$1 AND is_active AND token_version=$3 AND NOT EXISTS(SELECT 1 FROM facility.revoked_tokens WHERE jti=$2)`,
    [subject, jti, version],
  );
export const revoke = (jti, expires) =>
  pool.query(
    "INSERT INTO facility.revoked_tokens(jti,expires_at) VALUES($1,to_timestamp($2)) ON CONFLICT DO NOTHING",
    [jti, expires],
  );
export const users = async () =>
  (
    await pool.query(
      "SELECT id,name,email,role,is_active,permissions,phone FROM facility.users ORDER BY id",
    )
  ).rows;
export const createUser = ({ name, email, password_hash, role }) =>
  one(
    pool,
    "INSERT INTO facility.users(name,email,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id,name,email,role,is_active",
    [name, email, password_hash, role],
  );
export const updateUser = (id, { role, is_active }) =>
  one(
    pool,
    "UPDATE facility.users SET role=COALESCE($2,role),is_active=COALESCE($3,is_active),updated_at=now() WHERE id=$1 RETURNING id,name,email,role,is_active",
    [id, role, is_active],
  ).then(required);

export const passwordUser = (db, id) =>
  one(db, "SELECT * FROM facility.users WHERE id=$1 FOR UPDATE", [id]).then(
    required,
  );
export const setPassword = (db, id, hash) =>
  db.query(
    "UPDATE facility.users SET password_hash=$2,token_version=token_version+1,updated_at=now() WHERE id=$1",
    [id, hash],
  );
export const revokeAll = (id) =>
  one(
    pool,
    "UPDATE facility.users SET token_version=token_version+1,updated_at=now() WHERE id=$1 RETURNING id",
    [id],
  ).then(required);
export const permissions = (id, value) =>
  one(
    pool,
    "UPDATE facility.users SET permissions=$2,updated_at=now() WHERE id=$1 RETURNING id,name,email,role,is_active,permissions",
    [id, JSON.stringify(value)],
  ).then(required);
export const setPhone = (id, phone) =>
  one(
    pool,
    "UPDATE facility.users SET phone=$2,updated_at=now() WHERE id=$1 RETURNING id,name,email,phone",
    [id, phone],
  ).then(required);
