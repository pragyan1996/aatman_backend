import { pathToFileURL } from "node:url";
import { pool, transaction, one } from "../src/modules/common.js";
// Example rates are configurable, never overwrite an operator's existing rates/hours.
export async function seedAdditionalSports() {
  return transaction(async (db) => {
    const specs = [
      [
        "Turf",
        "turf",
        "Turf A",
        "Artificial Turf",
        Number(process.env.TURF_CAPACITY || 14),
        Number(process.env.TURF_PRICE_PER_HOUR || 1200),
      ],
      [
        "Pickleball",
        "pickleball",
        "Pickleball Court 1",
        "Hard Court",
        4,
        Number(process.env.PICKLEBALL_PRICE_PER_HOUR || 500),
      ],
      [
        "Pickleball",
        "pickleball",
        "Pickleball Court 2",
        "Hard Court",
        4,
        Number(process.env.PICKLEBALL_PRICE_PER_HOUR || 500),
      ],
    ];
    const result = [];
    for (const [sport, code, name, surface, capacity, price] of specs) {
      if (
        !Number.isInteger(capacity) ||
        capacity < 1 ||
        capacity > 10000 ||
        !Number.isFinite(price) ||
        price < 0 ||
        price > 1000000
      )
        throw new Error("Invalid Turf/Pickleball seed configuration");
      await db.query(
        "INSERT INTO facility.sports(name,code) VALUES($1,$2) ON CONFLICT(name) DO NOTHING",
        [sport, code],
      );
      const r = await one(
        db,
        `INSERT INTO facility.resources(sport_id,name,surface_type,capacity,booking_type,price_per_hour,pricing_model) SELECT id,$2,$3,$4,'EXCLUSIVE',$5,'RESOURCE' FROM facility.sports WHERE name=$1 ON CONFLICT(name) DO UPDATE SET name=EXCLUDED.name RETURNING *`,
        [sport, name, surface, capacity, price],
      );
      await db.query(
        `INSERT INTO facility.resource_operating_hours(resource_id,day_of_week,opening_time,closing_time) SELECT $1,d,'06:00','23:00' FROM generate_series(0,6) d ON CONFLICT DO NOTHING`,
        [r.id],
      );
      result.push(r);
    }
    return result;
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const r = await seedAdditionalSports();
    console.log(
      "Turf/Pickleball resources ready:",
      r.map((x) => x.name).join(", "),
    );
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
