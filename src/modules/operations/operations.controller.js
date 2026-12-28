import { ok } from "../common.js";
import { today } from "../../utils/date-time.js";
import * as s from "./operations.service.js";
export const settings = async (req, res) => ok(res, await s.settings());
export const saveSettings = async (req, res) =>
  ok(res, await s.saveSettings(req.input.body));
export const closedDays = async (req, res) => ok(res, await s.closedDays());
export const addClosed = async (req, res) =>
  ok(res, await s.addClosed(req.input.body, req.user.id), 201);
export const deleteClosed = async (req, res) =>
  ok(res, await s.deleteClosed(req.input.params.id));
export const dayClose = async (req, res) =>
  ok(res, await s.dayClose(req.input.query.date || today()));
export const closeDay = async (req, res) =>
  ok(res, await s.closeDay(req.input.body, req.user.id), 201);
export const reopen = async (req, res) =>
  ok(
    res,
    await s.reopen(
      req.input.body.date || req.input.query.date || today(),
      req.input.body.reason,
      req.user.id,
    ),
  );
export const history = async (req, res) =>
  ok(res, await s.history(req.input.query));
export const closeEvents = async (req, res) =>
  ok(res, await s.closeEvents(req.input.params.id));
export const dashboard = async (req, res) =>
  ok(res, await s.dashboard(req.input.query.date || today()));
export async function revenue(req, res) {
  const result = await s.revenue(req.input.query);
  if (req.input.query.format === "csv") {
    const columns = [
      "date",
      "method",
      "gross_amount",
      "refunded_amount",
      "net_amount",
      "transaction_count",
    ];
    const escape = (v) => '"' + String(v ?? "").replaceAll('"', '""') + '"';
    res
      .attachment("revenue.csv")
      .type("text/csv")
      .send(
        [
          columns.join(","),
          ...result.items.map((r) =>
            columns
              .map((k) =>
                escape(
                  r[k] instanceof Date ? r[k].toISOString().slice(0, 10) : r[k],
                ),
              )
              .join(","),
          ),
        ].join("\r\n"),
      );
  } else ok(res, result);
}
export const timetable = async (req, res) => ok(res, await s.timetable());
export const saveTimetable = async (req, res) =>
  ok(res, await s.saveTimetable(req.input.body.entries));
export const classes = async (req, res) =>
  ok(
    res,
    await s.classes({
      ...req.input.query,
      date: req.input.query.date || today(),
    }),
  );
export const gallery = async (req, res) =>
  ok(
    res,
    (await s.gallery()).map((r) => ({
      ...r,
      url: "/api/v1/gallery/" + r.id + "/image",
    })),
  );
export const upload = async (req, res) =>
  ok(res, await s.upload(req.input.body, req.user.id), 201);
export const deleteImage = async (req, res) =>
  ok(res, await s.deleteImage(req.input.params.id));
export async function image(req, res) {
  const r = await s.image(req.input.params.id);
  res
    .set("Cache-Control", "private, max-age=3600")
    .type(r.content_type)
    .send(r.image_data);
}
export const updateGallery = async (req, res) =>
  ok(res, await s.updateGallery(req.input.params.id, req.input.body));
