import { fail } from "../common.js";
export default {
  async send(phone, variables) {
    if (!process.env.MSG91_AUTH_KEY || !process.env.MSG91_FLOW_TEMPLATE_ID)
      throw fail(
        503,
        "Transactional SMS is not configured",
        "SMS_NOT_CONFIGURED",
      );
    let response;
    try {
      response = await fetch("https://control.msg91.com/api/v5/flow/", {
        method: "POST",
        headers: {
          authkey: process.env.MSG91_AUTH_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          template_id: process.env.MSG91_FLOW_TEMPLATE_ID,
          short_url: "0",
          recipients: [{ mobiles: phone.replace(/^\+/, ""), ...variables }],
        }),
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw fail(502, "SMS provider is unavailable", "SMS_PROVIDER_ERROR");
    }
    let data;
    try {
      data = await response.json();
    } catch {
      throw fail(502, "Invalid SMS provider response", "SMS_PROVIDER_ERROR");
    }
    if (!response.ok || data.type !== "success")
      throw fail(
        502,
        "SMS provider did not accept the message",
        "SMS_PROVIDER_ERROR",
      );
    return { accepted: true };
  },
};
