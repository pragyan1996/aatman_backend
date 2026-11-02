import { ok } from "../common.js";
import * as s from "./membership.service.js";
export const plans = async (req, res) => ok(res, await s.plans());
export const createPlan = async (req, res) =>
  ok(res, await s.createPlan(req.input.body), 201);
export const updatePlan = async (req, res) =>
  ok(res, await s.updatePlan(req.input.params.id, req.input.body));
export const list = async (req, res) => ok(res, await s.list(req.input.query));
export const summary = async (req, res) => ok(res, await s.summary());
export const detail = async (req, res) =>
  ok(res, await s.detail(req.input.params.id));
export const events = async (req, res) =>
  ok(res, await s.events(req.input.params.id));
export const create = async (req, res) =>
  ok(
    res,
    await s.create(req.input.body, req.user.id, req.get("Idempotency-Key")),
    201,
  );
export const update = async (req, res) =>
  ok(res, await s.update(req.input.params.id, req.input.body, req.user.id));
