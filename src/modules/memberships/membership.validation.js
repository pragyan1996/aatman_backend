import { Joi, id, text, phone } from "../common.js";
import { date } from "../bookings/booking.validation.js";
export const query = Joi.object({
  search: Joi.string().trim().max(100),
  phone,
  status: Joi.string().valid(
    "ACTIVE",
    "PENDING_PAYMENT",
    "UPCOMING",
    "EXPIRED",
    "CANCELLED",
  ),
  page: id.default(1),
  limit: id.max(100).default(25),
});
export const plan = Joi.object({
  name: text.required(),
  sport_id: id.allow(null),
  duration_months: Joi.number().valid(3, 6, 9, 12).allow(null),
  duration_days: id.max(3660).required(),
  price: Joi.number().min(0).max(1000000).precision(2).strict().required(),
  description: Joi.string().max(2000).allow(null, ""),
  is_active: Joi.boolean().default(true),
}).required();
export const planUpdate = plan
  .fork(["name", "duration_days", "price"], (s) => s.optional())
  .fork(["is_active"], () => Joi.boolean())
  .min(1);
export const create = Joi.object({
  customer_id: id.required(),
  plan_id: id.required(),
  start_date: date.required(),
  notes: Joi.string().trim().max(5000).allow(""),
}).required();
export const update = Joi.object({
  start_date: date,
  end_date: date,
  status: Joi.string().valid("ACTIVE", "CANCELLED"),
  notes: Joi.string().trim().max(5000).allow(""),
  reason: Joi.string().trim().min(1).max(2000).required(),
})
  .min(2)
  .required();

export const lookup = query.fork(["phone"], (s) => s.required());
