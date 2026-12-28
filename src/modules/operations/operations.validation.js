import { Joi, id, text, phone } from "../common.js";
import { date, reasonCode } from "../bookings/booking.validation.js";
export const query = Joi.object({
  date,
  date_from: date,
  date_to: date,
  sport_id: id,
  resource_id: id,
  format: Joi.string().valid("json", "csv").default("json"),
  page: id.default(1),
  limit: id.max(100).default(25),
});
export const settings = Joi.object({
  cancellation_policy: Joi.object({
    refund_percent: Joi.number().min(0).max(100).required(),
    cutoff_hours: Joi.number().min(0).max(8760).required(),
  }),
  booking_terms_version: text,
  consent_version: text,
  opening_hours: Joi.object({
    open: Joi.string()
      .pattern(/^([01]\d|2[0-3]):[0-5]\d$/)
      .required(),
    close: Joi.string()
      .pattern(/^([01]\d|2[0-3]):[0-5]\d$/)
      .required(),
  }),
  desk_phone: phone.allow(null),
  reminders: Joi.object({
    enabled: Joi.boolean().required(),
    days_before: Joi.number().integer().min(0).max(365).required(),
  }),
})
  .min(1)
  .required();
export const closing = Joi.object({
  cash_counted: Joi.number().min(0).max(1000000000).precision(2).strict(),
  date: date.required(),
  notes: Joi.string().max(2000).allow(""),
  no_show_booking_ids: Joi.array().items(id).unique().max(1000).default([]),
}).required();
export const reopen = Joi.object({
  date,
  reason: Joi.string().trim().min(1).max(2000).required(),
}).required();
export const closedDay = Joi.object({
  date: date.required(),
  reason: Joi.string().trim().min(1).max(2000).required(),
}).required();
const time = Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/);
export const timetable = Joi.object({
  entries: Joi.array()
    .max(500)
    .items(
      Joi.object({
        resource_id: id.required(),
        title: text.required(),
        instructor: text.allow(null, ""),
        day_of_week: Joi.number().integer().min(0).max(6).required(),
        start_time: time.required(),
        end_time: time.required(),
        capacity: id.max(10000).required(),
        is_active: Joi.boolean().default(true),
      }),
    )
    .required(),
}).required();
export const gallery = Joi.object({
  caption: text.allow(""),
  sort_order: Joi.number().integer(),
  is_published: Joi.boolean(),
  title: text.required(),
  content_type: Joi.string()
    .valid("image/png", "image/jpeg", "image/webp")
    .required(),
  data_base64: Joi.string()
    .max(6990508)
    .custom((value, helpers) =>
      value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)
        ? value
        : helpers.error("any.invalid"),
    )
    .required(),
}).required();
export const galleryUpdate = Joi.object({
  caption: text.allow(""),
  sort_order: Joi.number().integer(),
  is_published: Joi.boolean(),
})
  .min(1)
  .required();
