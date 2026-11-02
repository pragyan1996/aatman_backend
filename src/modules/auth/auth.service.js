import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { env } from "../../config/env.js";
import { transaction } from "../common.js";
import { fail } from "../common.js";
import * as repo from "./auth.repository.js";
export async function login({ email, password }) {
  const user = await repo.byEmail(email);
  const valid = await bcrypt.compare(
    password,
    user?.password_hash ||
      "$2b$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW",
  );
  if (!user?.is_active || !valid)
    throw fail(401, "Invalid email or password", "UNAUTHENTICATED");
  const { password_hash, ...safe } = user;
  return {
    token: jwt.sign({ version: user.token_version }, env.jwtSecret, {
      subject: String(user.id),
      jwtid: randomUUID(),
      expiresIn: "8h",
      issuer: "aatman-api",
      audience: "facility-staff",
      algorithm: "HS256",
    }),
    token_type: "Bearer",
    expires_in: 28800,
    user: safe,
  };
}
export async function authenticate(req, res, next) {
  try {
    const token = /^Bearer (\S+)$/.exec(req.get("Authorization") || "")?.[1];
    let claims;
    try {
      claims = jwt.verify(token, env.jwtSecret, {
        algorithms: ["HS256"],
        issuer: "aatman-api",
        audience: "facility-staff",
      });
    } catch {
      throw fail(401, "Session expired or invalid", "UNAUTHENTICATED");
    }
    const user = await repo.byToken(claims.sub, claims.jti, claims.version);
    if (!user) throw fail(401, "Session expired or invalid", "UNAUTHENTICATED");
    const segment = req.originalUrl.split("?")[0].replace(/^\/api\/v1\//, "");
    const tabs = {
      bookings: "bookings",
      schedule: "schedule",
      availability: "schedule",
      customers: "customers",
      memberships: "memberships",
      "day-close": "day_close",
      dashboard: "dashboard",
      revenue: "revenue",
      "desk-sports": "desk_sports",
      settings: "settings",
      gallery: "gallery",
    };
    const tab = segment.startsWith("auth/users")
      ? "staff"
      : tabs[segment.split("/")[0]];
    if (user.role !== "ADMIN" && tab && user.permissions?.[tab] === false)
      throw fail(403, "Access to this tab is disabled", "FORBIDDEN");
    req.user = user;
    req.claims = claims;
    next();
  } catch (e) {
    next(e);
  }
}
export const admin = (req, res, next) =>
  req.user.role === "ADMIN"
    ? next()
    : next(fail(403, "Administrator role required", "FORBIDDEN"));

export const revoke = repo.revoke;
export const users = repo.users;
export const updateUser = repo.updateUser;
export async function createUser(data) {
  const { password, ...safe } = data;
  return repo.createUser({
    ...safe,
    password_hash: await bcrypt.hash(password, 12),
  });
}

export async function changePassword(id, current, password) {
  return transaction(async (db) => {
    const user = await repo.passwordUser(db, id);
    if (!(await bcrypt.compare(current, user.password_hash)))
      throw fail(401, "Current password is incorrect");
    await repo.setPassword(db, id, await bcrypt.hash(password, 12));
    return { password_changed: true, sessions_revoked: true };
  });
}
export async function resetStaffPassword(id, password) {
  return transaction(async (db) => {
    await repo.passwordUser(db, id);
    await repo.setPassword(db, id, await bcrypt.hash(password, 12));
    return { password_changed: true, sessions_revoked: true };
  });
}
export const revokeAll = repo.revokeAll;
export const setPermissions = repo.permissions;
export const setPhone = repo.setPhone;
export const permission = (tab) => (req, res, next) =>
  req.user.role === "ADMIN" || req.user.permissions?.[tab] !== false
    ? next()
    : next(fail(403, "Access to this tab is disabled", "FORBIDDEN"));
