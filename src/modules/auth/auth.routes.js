import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { Joi, phone, ok } from "../common.js";
import * as service from "./auth.service.js";
import { validate, params } from "../common.js";
import { authenticate, admin } from "./auth.service.js";
import * as v from "./auth.validation.js";
import * as c from "./auth.controller.js";
const r = Router();
r.post(
  "/login",
  rateLimit({
    windowMs: 900000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      success: false,
      message: "Too many login attempts",
      error: { code: "RATE_LIMITED" },
    },
  }),
  validate(v.login),
  c.login,
);
r.get("/me", authenticate, c.me);
r.post("/logout", authenticate, c.logout);
r.get("/users", authenticate, admin, c.users);
r.post("/users", authenticate, admin, validate(v.staff), c.createUser);
r.patch(
  "/users/:id",
  authenticate,
  admin,
  params,
  validate(v.update),
  c.updateUser,
);

r.post(
  "/change-password",
  authenticate,
  validate(
    Joi.object({
      current_password: v.password.required(),
      new_password: v.password.min(12).required(),
    }).required(),
  ),
  async (req, res) =>
    ok(
      res,
      await service.changePassword(
        req.user.id,
        req.input.body.current_password,
        req.input.body.new_password,
      ),
    ),
);
r.post("/logout-all", authenticate, async (req, res) =>
  ok(res, await service.revokeAll(req.user.id)),
);
r.post("/users/:id/logout-all", authenticate, admin, params, async (req, res) =>
  ok(res, await service.revokeAll(req.input.params.id)),
);
r.patch(
  "/users/:id/password",
  authenticate,
  admin,
  params,
  validate(Joi.object({ password: v.password.min(12).required() }).required()),
  async (req, res) =>
    ok(
      res,
      await service.resetStaffPassword(
        req.input.params.id,
        req.input.body.password,
      ),
    ),
);
r.patch(
  "/users/:id/phone",
  authenticate,
  admin,
  params,
  validate(Joi.object({ phone: phone.required() }).required()),
  async (req, res) =>
    ok(res, await service.setPhone(req.input.params.id, req.input.body.phone)),
);
r.put(
  "/users/:id/permissions",
  authenticate,
  admin,
  params,
  validate(
    Joi.object({
      permissions: Joi.object(
        Object.fromEntries(
          [
            "bookings",
            "schedule",
            "customers",
            "memberships",
            "day_close",
            "dashboard",
            "revenue",
            "desk_sports",
            "settings",
            "gallery",
            "staff",
          ].map((k) => [k, Joi.boolean()]),
        ),
      ).required(),
    }).required(),
  ),
  async (req, res) =>
    ok(
      res,
      await service.setPermissions(
        req.input.params.id,
        req.input.body.permissions,
      ),
    ),
);

export default r;
