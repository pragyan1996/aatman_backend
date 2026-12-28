import { pool, one, required, Joi, text } from "../common.js";
import { DateTime } from "luxon";
import { env } from "../../config/env.js";
import { dayBounds, local, today } from "../../utils/date-time.js";
import { availability } from "../availability/availability.service.js";
import { input, reject, paise } from "./common.js";
export function dates(code, date) {
  dayBounds(date);
  const start = DateTime.now().setZone(env.timezone);
  const list = Array.from({ length: code === "turf" ? 14 : 7 }, (_, days) =>
    start.plus({ days }).toISODate(),
  );
  if (!list.includes(date)) reject("OUTSIDE_BOOKING_WINDOW", 422);
  return list;
}
async function day(s, date, duration = s.durations[0], people = 1) {
  const { resources } = await availability({
    date,
    sport_id: s.id,
    duration_minutes: duration,
    participants: people,
  });
  const slots = resources
    .flatMap(({ resource: r, slots }) =>
      slots.map((x) => {
        const time = local(x.start_at);
        return {
          facilityId: r.public_code,
          hour: time.hour + time.minute / 60,
          status: x.available ? "open" : "unavailable",
          spotsLeft: r.booking_type === "SHARED" ? x.remaining_capacity : null,
          price: Number(x.price),
        };
      }),
    )
    .sort((a, b) => a.hour - b.hour);
  const closed = await one(
    pool,
    "SELECT reason FROM facility.closed_days WHERE date=$1 UNION ALL SELECT 'Closed' FROM facility.day_closings WHERE date=$1 AND status='CLOSED'",
    [date],
  );
  return {
    resources,
    slots,
    summary: {
      date,
      freeSlots: slots.filter((x) => x.status === "open").length,
      closedReason: closed?.reason ?? (slots.length ? null : "Closed"),
    },
  };
}
export async function sports() {
  const result = [];
  for (const s of (
    await pool.query(
      "SELECT * FROM facility.sports WHERE is_active ORDER BY id",
    )
  ).rows) {
    const { resources, slots } = await day(s, today());
    if (!resources.length) continue;
    const n = slots.find((x) => x.status === "open");
    result.push({
      id: s.code,
      facilities: resources.map((x) => x.resource.public_code),
      durations: s.durations,
      capacityBased: resources.some(
        (x) => x.resource.booking_type === "SHARED",
      ),
      nextOpening: n
        ? {
            hour: n.hour,
            spotsLeft: n.spotsLeft,
            facility: resources.find(
              (x) => x.resource.public_code === n.facilityId,
            ).resource.name,
          }
        : null,
    });
  }
  return result;
}
const hour = (t) => Number(t.slice(0, 2)) + Number(t.slice(3, 5)) / 60;
export async function available(req) {
  const { sportId, date, durationMinutes, people } = input(
    Joi.object({
      sportId: text.required(),
      date: text.required(),
      durationMinutes: Joi.number().integer().positive(),
      people: Joi.number().integer().positive().default(1),
    }),
    req.query,
  );
  const days = dates(sportId, date);
  const s = required(
    await one(
      pool,
      "SELECT * FROM facility.sports WHERE code=$1 AND is_active",
      [sportId],
    ),
  );
  if (durationMinutes && !s.durations.includes(durationMinutes))
    reject("INVALID", 422);
  const snapshots = await Promise.all(
    days.map((d) => day(s, d, durationMinutes, people)),
  );
  const { resources, slots, summary } = snapshots[days.indexOf(date)];
  const first = required(resources[0]).resource;
  const capacityBased = resources.some(
    (x) => x.resource.booking_type === "SHARED",
  );
  const weekday = DateTime.fromISO(date).weekday % 7;
  function priceBands(r) {
    const bands = r.bands
      .filter((b) => b.days.includes(weekday))
      .sort((a, b) => a.start.localeCompare(b.start));
    const result = [];
    let cursor = 0;
    function base(endHour) {
      if (cursor < endHour)
        result.push({
          id: "base-" + cursor,
          kind: "normal",
          startHour: cursor,
          endHour,
          price: Number(r.price_per_hour),
        });
    }
    for (const b of bands) {
      base(hour(b.start));
      cursor = hour(b.end);
      result.push({
        id: b.id || "band-" + b.start,
        kind: b.kind || "normal",
        startHour: hour(b.start),
        endHour: cursor,
        price: Number(b.price),
      });
    }
    base(24);
    return result;
  }
  const facilities = resources.map(({ resource: r }) => ({
    id: r.public_code,
    name: r.name,
    note: null,
    surface: r.surface_type,
    capacity: r.capacity,
    bands: priceBands(r),
  }));
  return {
    sportId,
    date,
    capacityBased,
    capacity: capacityBased ? first.capacity : null,
    maxPeople: Math.max(...resources.map((x) => x.max_people)),
    durations: s.durations,
    facilities,
    bands: facilities[0].bands,
    slots,
    closedReason: summary.closedReason,
    days: snapshots.map((x) => x.summary),
  };
}
export async function site() {
  const values = Object.fromEntries(
    (await pool.query("SELECT key,value FROM facility.settings")).rows.map(
      (x) => [x.key, x.value],
    ),
  );
  const p = values.cancellation_policy || {};
  return {
    deskPhone: values.desk_phone,
    openingHours: values.opening_hours,
    bookingTermsVersion: values.booking_terms_version,
    consentVersion: values.consent_version,
    cancellationPolicy: {
      fullRefundHours: p.fullRefundHours ?? p.cutoff_hours ?? 24,
      partialRefundHours: p.partialRefundHours ?? 6,
      partialRefundPercent: p.partialRefundPercent ?? p.refund_percent ?? 50,
    },
  };
}
export async function gallery() {
  return {
    photos: (
      await pool.query(
        "SELECT id,coalesce(caption,title) AS caption FROM facility.gallery WHERE is_published ORDER BY sort_order,id DESC",
      )
    ).rows.map((x) => ({
      ...x,
      url: "/api/v1/gallery/" + x.id + "/image",
      thumbUrl: null,
    })),
  };
}
export async function image(req, res) {
  const row = required(
    await one(
      pool,
      "SELECT content_type,image_data FROM facility.gallery WHERE id=$1 AND is_published",
      [req.input.params.id],
    ),
  );
  res
    .set("Cross-Origin-Resource-Policy", "cross-origin")
    .type(row.content_type)
    .set("Cache-Control", "public, max-age=86400")
    .send(row.image_data);
}
export async function plans() {
  const list = new Map();
  let updatedAt = null;
  for (const x of (
    await pool.query(
      "SELECT s.code,p.* FROM facility.sports s LEFT JOIN facility.membership_plans p ON p.sport_id=s.id AND duration_months IS NOT NULL WHERE s.is_active ORDER BY s.code",
    )
  ).rows) {
    const item = list.get(x.code) || {
      sport: x.code,
      sold: false,
      prices: { 3: null, 6: null, 9: null, 12: null },
    };
    if (x.is_active && Number(x.price) > 0) {
      item.sold = true;
      item.prices[x.duration_months] = paise(x.price);
    }
    if (x.updated_at > updatedAt) updatedAt = x.updated_at;
    list.set(x.code, item);
  }
  return { sports: [...list.values()], updatedAt };
}
