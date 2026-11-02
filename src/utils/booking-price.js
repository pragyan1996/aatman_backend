import Decimal from "decimal.js";
import { fail } from "../modules/common.js";
export function validateBands(bands) {
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    if (b.end <= b.start)
      throw fail(422, "Price bands must end after they start");
    for (const prev of bands.slice(0, i))
      if (
        prev.days.some((d) => b.days.includes(d)) &&
        prev.start < b.end &&
        prev.end > b.start
      )
        throw fail(422, "Price bands cannot overlap on the same day");
  }
}
// Integrate the hourly rate across every band boundary; round only the final total.
export function bookingPrice(resource, start, end, participants = 1) {
  const minute = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const a = start.hour * 60 + start.minute,
    b = end.hour * 60 + end.minute;
  const bands = (resource.bands || []).filter((x) =>
    x.days.includes(start.weekday % 7),
  );
  const points = [
    ...new Set([
      a,
      b,
      ...bands
        .flatMap((x) => [minute(x.start), minute(x.end)])
        .filter((x) => x > a && x < b),
    ]),
  ].sort((x, y) => x - y);
  let total = new Decimal(0);
  for (let i = 0; i < points.length - 1; i++) {
    const band = bands.find(
      (x) => minute(x.start) <= points[i] && minute(x.end) > points[i],
    );
    total = total.plus(
      new Decimal(band?.price ?? resource.price_per_hour)
        .times(points[i + 1] - points[i])
        .div(60),
    );
  }
  return total
    .times(resource.pricing_model === "PARTICIPANT" ? participants : 1)
    .toDecimalPlaces(2)
    .toFixed(2);
}
