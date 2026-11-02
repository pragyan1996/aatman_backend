import { Joi, id } from "../common.js";
import { password } from "../auth/auth.validation.js";
export const email = Joi.string().trim().lowercase().email();
export const requestReset = Joi.object({ email: email.required() }).required();
export const code = Joi.string().pattern(/^\d{6}$/);
export const reset = Joi.object({
  email: email.required(),
  code: code.required(),
  new_password: password.min(12).required(),
}).required();
export const verify = Joi.object({ code: code.required() }).required();
export const documentParams = Joi.object({
  kind: Joi.string().valid("booking", "membership").required(),
  id: id.required(),
});
export const token = Joi.object({ token: Joi.string().max(2000).required() });
