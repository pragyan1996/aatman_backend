import { DateTime } from "luxon";
import Decimal from "decimal.js";
import { transaction, pool, fail, required } from "../common.js";
import { dayBounds, today } from "../../utils/date-time.js";
import { env } from "../../config/env.js";
import { locked } from "../bookings/booking.service.js";
import { event, lockResource, hours } from "../bookings/booking.repository.js";
import { summary } from "../bookings/booking.queries.js";
import * as repo from "./operations.repository.js";
export const settings = async () =>
  Object.fromEntries((await repo.settings()).map((x) => [x.key, x.value]));
export async function saveSettings(data) {
  return transaction(async (db) => {
    for (const [key, value] of Object.entries(data))
      await repo.saveSetting(db, key, value);
    return Object.fromEntries(
      (await repo.settings(db)).map((x) => [x.key, x.value]),
    );
  });
}
export const closedDays = repo.closedDays;
export const deleteClosed = repo.deleteClosed;
export async function addClosed(data, actor) {
  const [s, e] = dayBounds(data.date);
  return transaction(async (db) => {
    await repo.lockResources(db);
    await repo.advisoryDay(db, data.date);
    if (await repo.overlaps(db, s, e))
      throw fail(409, "Resolve reservations before closing this date");
    return repo.addClosed(db, data, actor);
  });
}
export async function dayClose(date) {
  const [s, e] = dayBounds(date);
  const bookings = await repo.dayBookings(pool, s, e);
  return {
    date,
    closing: (await repo.closing(pool, date)) || null,
    bookings,
    summary: await summary(date),
  };
}
export async function closeDay(data, actor) {
  dayBounds(data.date);
  if (data.date > today()) throw fail(422, "Cannot close a future date");
  return transaction(async (db) => {
    await repo.lockResources(db);
    await repo.advisoryDay(db, data.date);
    const previous = await repo.closing(db, data.date);
    if (previous?.status === "CLOSED") throw fail(409, "Day is already closed");
    const [s, e] = dayBounds(data.date);
    const bookings = await repo.dayBookings(db, s, e);
    if (
      bookings.some(
        (b) =>
          ["CONFIRMED", "HELD"].includes(b.status) &&
          new Date(b.end_at) > new Date(),
      )
    )
      throw fail(422, "Cannot close a day with unfinished reservations");
    for (const id of data.no_show_booking_ids) {
      const before = bookings.find((x) => String(x.id) === String(id));
      if (!before || before.status !== "CONFIRMED")
        throw fail(
          422,
          "No-show IDs must identify confirmed bookings on the selected date",
        );
      const b = await locked(db, id);
      const after = await repo.markNoShow(db, id);
      await event(db, id, "NO_SHOW", b, after, actor);
    }
    const final = await repo.dayBookings(db, s, e);
    const collections = await repo.dayCollections(db, s, e);
    const cashExpected =
      collections.find((p) => p.method === "CASH")?.net_amount || "0.00";
    const snapshot = {
      collections,
      cash_expected: cashExpected,
      cash_counted: data.cash_counted ?? null,
      cash_difference:
        data.cash_counted === undefined
          ? null
          : new Decimal(data.cash_counted).minus(cashExpected).toFixed(2),
      booking_count: final.length,
      no_show: final.filter((b) => b.status === "NO_SHOW").length,
      booking_net_paid: final
        .reduce((n, b) => n.plus(b.paid_amount), new Decimal(0))
        .toFixed(2),
      net_collections: collections
        .reduce((n, p) => n.plus(p.net_amount), new Decimal(0))
        .toFixed(2),
      booking_ids: final.map((b) => b.id),
    };
    const row = await repo.saveClosing(db, data, snapshot, actor);
    await repo.closeEvent(
      db,
      row.id,
      "CLOSED",
      { ...snapshot, no_show_booking_ids: data.no_show_booking_ids },
      actor,
    );
    return row;
  });
}
export async function reopen(date, reason, actor) {
  dayBounds(date);
  return transaction(async (db) => {
    await repo.lockResources(db);
    await repo.advisoryDay(db, date);
    const c = required(await repo.closing(db, date));
    if (c.status !== "CLOSED") throw fail(409, "Day is already open");
    const row = await repo.reopen(db, date, actor, reason);
    await repo.closeEvent(db, c.id, "REOPENED", { reason }, actor);
    return row;
  });
}
export const history = repo.history;
export const closeEvents = repo.closeEvents;
export async function revenue(q) {
  const from = q.date || q.date_from || today(),
    to = q.date || q.date_to || from;
  if (to < from) throw fail(400, "date_to must follow date_from");
  const [s] = dayBounds(from),
    [, e] = dayBounds(to);
  const items = await repo.revenue(s, e, q);
  return {
    date_from: from,
    date_to: to,
    items,
    net_amount: items
      .reduce((sum, r) => sum.plus(r.net_amount), new Decimal(0))
      .toFixed(2),
  };
}
export async function dashboard(date) {
  const [s, e] = dayBounds(date);
  const [counts, bookings, collections] = await Promise.all([
    repo.dashboardCounts(s, e),
    summary(date),
    revenue({ date }),
  ]);
  return { date, ...counts, bookings, collections };
}
export const timetable = () => repo.timetable();
export async function saveTimetable(entries) {
  return transaction(async (db) => {
    await repo.lockResources(db);
    for (let i = 0; i < entries.length; i++) {
      const c = entries[i],
        r = await lockResource(db, c.resource_id),
        h = await hours(db, c.resource_id, c.day_of_week);
      if (
        c.end_time <= c.start_time ||
        [c.start_time, c.end_time].some(
          (t) => Number(t.slice(3, 5)) % env.slotMinutes !== 0,
        )
      )
        throw fail(
          422,
          "Class times must be ordered and aligned to the slot interval",
        );
      if (
        c.capacity > r.capacity ||
        !h ||
        h.is_closed ||
        c.start_time + ":00" < h.opening_time ||
        c.end_time + ":00" > h.closing_time
      )
        throw fail(422, "Class exceeds resource capacity or operating hours");
      if (c.is_active) {
        if (
          entries
            .slice(0, i)
            .some(
              (p) =>
                p.is_active &&
                p.resource_id === c.resource_id &&
                p.day_of_week === c.day_of_week &&
                p.start_time < c.end_time &&
                p.end_time > c.start_time,
            )
        )
          throw fail(409, "Timetable classes overlap");
        if (await repo.futureClassConflict(db, c, env.timezone))
          throw fail(409, "Class overlaps existing reservations");
      }
    }
    await repo.removeTimetable(db);
    const saved = [];
    for (const c of entries) saved.push(await repo.insertClass(db, c));
    return saved;
  });
}
export async function classes(q) {
  dayBounds(q.date);
  if (await repo.closed(pool, q.date)) return { date: q.date, classes: [] };
  const d = DateTime.fromISO(q.date, { zone: env.timezone });
  const rows = await repo.timetable();
  return {
    date: q.date,
    classes: rows
      .filter(
        (t) =>
          t.is_active &&
          t.day_of_week === d.weekday % 7 &&
          (!q.sport_id || String(t.sport_id) === String(q.sport_id)) &&
          (!q.resource_id || String(t.resource_id) === String(q.resource_id)),
      )
      .map((t) => ({
        ...t,
        start_at: DateTime.fromISO(q.date + "T" + t.start_time, {
          zone: env.timezone,
        })
          .toUTC()
          .toISO(),
        end_at: DateTime.fromISO(q.date + "T" + t.end_time, {
          zone: env.timezone,
        })
          .toUTC()
          .toISO(),
      })),
  };
}
export const gallery = repo.gallery;
export const image = repo.image;
export const deleteImage = repo.deleteImage;
export function imageBytes(data) {
  const bytes = Buffer.from(data.data_base64, "base64");
  if (!bytes.length || bytes.length > 5242880)
    throw fail(400, "Image must be between 1 byte and 5 MB");
  const valid =
    data.content_type === "image/png"
      ? bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
      : data.content_type === "image/jpeg"
        ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : bytes.toString("ascii", 0, 4) === "RIFF" &&
          bytes.toString("ascii", 8, 12) === "WEBP";
  if (!valid) throw fail(400, "Image content does not match its declared type");
  return bytes;
}
export async function upload(data, actor) {
  return repo.upload(data, actor, imageBytes(data));
}
export const updateGallery = repo.updateGallery;
