import { Router, json } from "express";
import { validate, params } from "../common.js";
import { authenticate, admin } from "../auth/auth.service.js";
import * as v from "./operations.validation.js";
import * as c from "./operations.controller.js";
const r = Router();
r.use(authenticate);
r.get("/settings", c.settings);
r.put("/settings", admin, validate(v.settings), c.saveSettings);
r.get("/settings/closed-days", c.closedDays);
r.post("/settings/closed-days", admin, validate(v.closedDay), c.addClosed);
r.delete("/settings/closed-days/:id", admin, params, c.deleteClosed);
r.get("/day-close/history", validate(v.query, "query"), c.history);
r.get("/day-close/:id/events", params, c.closeEvents);
r.get("/day-close", validate(v.query, "query"), c.dayClose);
r.post("/day-close", admin, validate(v.closing), c.closeDay);
r.post(
  "/day-close/reopen",
  admin,
  validate(v.query, "query"),
  validate(v.reopen),
  c.reopen,
);
r.get("/dashboard", validate(v.query, "query"), c.dashboard);
r.get("/revenue", validate(v.query, "query"), c.revenue);
r.get("/desk-sports/timetable", c.timetable);
r.put("/desk-sports/timetable", admin, validate(v.timetable), c.saveTimetable);
r.get("/desk-sports/classes", validate(v.query, "query"), c.classes);
r.get("/gallery", c.gallery);
r.get("/gallery/:id/image", params, c.image);
r.post(
  "/gallery",
  admin,
  json({ limit: "8mb" }),
  validate(v.gallery),
  c.upload,
);
r.patch(
  "/gallery/:id",
  admin,
  params,
  validate(v.galleryUpdate),
  c.updateGallery,
);
r.delete("/gallery/:id", admin, params, c.deleteImage);
export default r;
