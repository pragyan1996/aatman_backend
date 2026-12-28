import { DateTime } from "luxon";
import { randomBytes } from "node:crypto";
import { transaction, fail } from "../common.js";
import { env } from "../../config/env.js";
import { dayBounds } from "../../utils/date-time.js";
import { idempotent } from "../bookings/booking.service.js";
import * as repo from "./membership.repository.js";
export const plans = repo.plans;
export const createPlan = repo.createPlan;
export const updatePlan = repo.updatePlan;
export const list = (q) => repo.list(q, env.timezone);
export const detail = (id) => repo.detail(id, env.timezone);
export const summary = () => repo.summary(env.timezone);
export async function create(data, actor, key) {
  dayBounds(data.start_date);
  return transaction((db) =>
    idempotent(db, "membership:" + actor, key, data, async () => {
      await repo.lockCustomer(db, data.customer_id);
      const plan = await repo.plan(data.plan_id, db);
      if (!plan.is_active) throw fail(422, "Membership plan is inactive");
      const end = DateTime.fromISO(data.start_date)
        .plus({ days: plan.duration_days - 1 })
        .toISODate();
      if (await repo.overlap(db, data, end))
        throw fail(
          409,
          "An overlapping membership already exists for this plan",
        );
      const row = await repo.insert(
        db,
        data,
        plan,
        end,
        actor,
        "MEM-" + randomBytes(8).toString("hex").toUpperCase(),
      );
      await repo.event(db, row.id, "CREATED", null, row, actor);
      return repo.detail(row.id, env.timezone, db);
    }),
  );
}
export async function update(id, data, actor) {
  return transaction(async (db) => {
    const peek = await repo.detail(id, env.timezone, db);
    await repo.lockCustomer(db, peek.customer_id);
    const before = await repo.lock(db, id);
    const { reason, ...changes } = data;
    if (
      before.admission &&
      changes.status === "ACTIVE" &&
      before.status !== "ACTIVE"
    )
      throw fail(409, "Payment required for activation");
    const start = changes.start_date || String(before.start_date).slice(0, 10),
      end = changes.end_date || String(before.end_date).slice(0, 10);
    dayBounds(start);
    dayBounds(end);
    if (end < start) throw fail(422, "Membership end must not precede start");
    if (
      (changes.status || before.status) === "ACTIVE" &&
      (await repo.correctionOverlap(db, id, before, start, end))
    )
      throw fail(409, "Correction would overlap another active membership");
    const row = await repo.update(db, id, changes);
    await repo.event(
      db,
      id,
      "CORRECTED",
      before,
      { ...row, correction_reason: reason },
      actor,
    );
    return repo.detail(id, env.timezone, db);
  });
}
export async function events(id) {
  await detail(id);
  return repo.events(id);
}
