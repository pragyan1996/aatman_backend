import { Joi, id, text, phone } from "../common.js";
export const sport = {
  name: text,
  code: Joi.string()
    .pattern(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .max(100),
  durations: Joi.array().items(id.max(1440)).min(1).max(48).unique(),
  max_people: id.max(10000).allow(null),
  description: Joi.string().max(2000).allow(null, ""),
  is_active: Joi.boolean(),
};
export const resource = {
  bands: Joi.array()
    .max(50)
    .items(
      Joi.object({
        start: Joi.string()
          .pattern(/^([01]\d|2[0-3]):[0-5]\d$/)
          .required(),
        end: Joi.string()
          .pattern(/^([01]\d|2[0-3]):[0-5]\d$/)
          .required(),
        days: Joi.array()
          .items(Joi.number().integer().min(0).max(6))
          .min(1)
          .max(7)
          .unique()
          .required(),
        price: Joi.number()
          .min(0)
          .max(1000000)
          .precision(2)
          .strict()
          .required(),
        kind: Joi.string().trim().max(50).required(),
      }),
    ),
  sport_id: id,
  name: text,
  surface_type: text.allow(null, ""),
  capacity: id.max(10000),
  booking_type: Joi.string().valid("EXCLUSIVE", "SHARED"),
  pricing_model: Joi.string().valid("RESOURCE", "PARTICIPANT"),
  price_per_hour: Joi.number().min(0).max(1000000).precision(2).strict(),
  is_active: Joi.boolean(),
};
export const gender = Joi.string()
  .uppercase()
  .valid("MALE", "FEMALE", "OTHER", "PREFER_NOT_TO_SAY");
export const customer = {
  gender,
  full_name: text,
  phone,
  email: Joi.string().trim().lowercase().email().allow(null, ""),
};
export const list = Joi.object({
  search: Joi.string().trim().max(100).default(""),
  sport_id: id,
  is_active: Joi.boolean(),
  page: id.default(1),
  limit: id.max(100).default(25),
});
export const hours = Joi.object({
  hours: Joi.array()
    .items(
      Joi.object({
        day_of_week: Joi.number().integer().min(0).max(6).required(),
        opening_time: Joi.string()
          .pattern(/^([01]\d|2[0-3]):[0-5]\d$/)
          .required(),
        closing_time: Joi.string()
          .pattern(/^([01]\d|2[0-3]):[0-5]\d$/)
          .required(),
        is_closed: Joi.boolean().default(false),
      }),
    )
    .length(7)
    .unique("day_of_week")
    .required(),
});
