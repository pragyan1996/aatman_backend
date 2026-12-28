import { readFile, readdir } from "node:fs/promises";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { DateTime } from "luxon";
import { randomUUID } from "node:crypto";
export function quickTests({ app, pool, signed, captured, staff }) {
  describe("Quick Booking", () => {
    let sms, old, deliver, owner, other, customer_id, slot, joinData, admin;
    const sent = [];
    const day = DateTime.now().setZone("Asia/Kolkata").plus({ days: 2 });
    const date = day.toISODate();
    const profile = {
      name: "Asha Test",
      phone: "+919999990061",
      gender: "female",
    };
    const api = (method, path, token, body, key = randomUUID()) => {
      const r = request(app)[method]("/api/v1" + path);
      if (token) r.set("Authorization", "Bearer " + token);
      if (body) r.set("Idempotency-Key", key).send(body);
      return r;
    };
    const post = (path, body, token, key) =>
      api("post", path, token, body, key);
    const get = (path, token) => api("get", path, token);
    const data = async (r, status = 200) => {
      const response = await r;
      expect(response.status, JSON.stringify(response.body).slice(0, 300)).toBe(
        status,
      );
      return response.body.data;
    };
    const signin = async (user) => {
      await data(post("/auth/send-otp", user));
      const code = sent.at(-1).otp;
      return (
        await data(
          post("/auth/verify-otp", { ...user, smsConsent: true, code }),
        )
      ).token;
    };
    const capture = (o) =>
      captured({ provider_order_id: o.orderId, amount: o.amount / 100 });
    beforeAll(async () => {
      admin = staff();
      sms = (await import("../src/modules/notifications/sms.provider.js"))
        .default;
      deliver = (await import("../src/modules/quick/delivery.js")).deliver;
      old = sms.send;
      sms.send = async (phone, vars) => sent.push({ phone, ...vars });
      owner = await signin(profile);
      other = await signin({ ...profile, phone: "+919999990062" });
      customer_id = (
        await pool.query("SELECT id FROM facility.customers WHERE phone=$1", [
          profile.phone,
        ])
      ).rows[0].id;
    });
    afterAll(() => {
      sms.send = old;
    });
    it("limits OTP, commits attempts, rejects consumed codes and separates roles", async () => {
      expect((await post("/auth/send-otp", profile)).status).toBe(429);
      expect(
        (
          await post("/auth/verify-otp", {
            ...profile,
            smsConsent: true,
            code: "000000",
          })
        ).status,
      ).toBe(410);
      const user = { ...profile, phone: "+919999990063" };
      await data(post("/auth/send-otp", user));
      for (let i = 4; i >= 0; i--)
        expect(
          (
            await post("/auth/verify-otp", {
              ...user,
              smsConsent: true,
              code: "000000",
            })
          ).body.error.attemptsLeft,
        ).toBe(i);
      expect(
        (
          await post("/auth/verify-otp", {
            ...user,
            smsConsent: true,
            code: sent.at(-1).otp,
          })
        ).status,
      ).toBe(410);
      expect((await get("/customers", owner)).status).toBe(401);
      expect((await get("/bookings/me", admin)).status).toBe(401);
    });
    it("returns public sports, site information, published images and slot prices", async () => {
      expect(
        (await data(get("/sports"))).some((x) => x.id === "badminton"),
      ).toBe(true);
      expect((await data(get("/site-info"))).bookingTermsVersion).toBe(
        "2026-10",
      );
      const image = {
        title: "Test",
        content_type: "image/png",
        data_base64: "iVBORw0KGgo=",
      };
      const hidden = await data(
        post("/gallery", { ...image, is_published: false }, admin),
        201,
      );
      const visible = await data(post("/gallery", image, admin), 201);
      const photos = (await data(get("/gallery"))).photos;
      expect(photos.some((p) => p.id === visible.id)).toBe(true);
      expect((await get("/gallery/" + hidden.id + "/image")).status).toBe(404);
      expect((await get("/gallery/" + visible.id + "/image")).type).toBe(
        "image/png",
      );
      const a = await data(
        get(
          "/availability?sportId=badminton&date=" +
            date +
            "&durationMinutes=60",
        ),
      );
      expect(a.days).toHaveLength(7);
      const s = a.slots.find((x) => x.status === "open");
      slot = {
        sportId: "badminton",
        facilityId: s.facilityId,
        date,
        slotId: [s.facilityId, date, s.hour].join("-"),
        startHour: s.hour,
        durationMinutes: 60,
        people: 1,
        displayedPrice: s.price,
      };
    });
    it("serializes competing holds, refreshes and confirms only after payment", async () => {
      expect(
        (await post("/bookings/hold", { ...slot, displayedPrice: 1 }, owner))
          .body.error.code,
      ).toBe("PRICE_CHANGED");
      const key = randomUUID();
      const pair = await Promise.all(
        [owner, other].map((t) => post("/bookings/hold", slot, t, key)),
      );
      expect(pair.map((r) => r.status).sort()).toEqual([201, 409]);
      const winner = pair[0].status === 201 ? owner : other;
      const loser = winner === owner ? other : owner;
      const hold = await data(post("/bookings/hold", slot, winner, key), 201);
      expect(
        (await data(post("/bookings/hold", slot, winner), 201)).bookingId,
      ).toBe(hold.bookingId);
      const path = "/bookings/" + hold.bookingId;
      const body = { bookingId: hold.bookingId, method: "upi" };
      expect((await get(path, loser)).status).toBe(404);
      expect(
        (await post("/payments/create-order", body, winner)).body.error.code,
      ).toBe("TERMS_NOT_ACCEPTED");
      expect(
        (await post(path + "/accept-terms", { version: "old" }, winner)).status,
      ).toBe(409);
      await data(post(path + "/accept-terms", { version: "2026-10" }, winner));
      const order = await data(post("/payments/create-order", body, winner));
      expect((await data(get(path, winner))).status).toBe("payment_pending");
      await data(
        signed(
          captured({ provider_order_id: order.orderId, amount: order.amount }),
        ),
      );
      expect((await data(get("/bookings/me", winner)))[0].status).toBe(
        "confirmed",
      );
      expect((await get(path + "/receipt", winner)).type).toBe(
        "application/pdf",
      );
      expect((await get(path + "/receipt", loser)).status).toBe(404);
    });
    it("publishes calendar prices and validates child admissions and amounts", async () => {
      const sport = (
        await pool.query(
          "SELECT id FROM facility.sports WHERE code='badminton'",
        )
      ).rows[0];
      const planId = (
        await data(
          post(
            "/memberships/plans",
            {
              name: "Junior Quarter",
              duration_months: 3,
              duration_days: 90,
              price: 4500,
              sport_id: Number(sport.id),
            },
            admin,
          ),
          201,
        )
      ).id;
      expect(planId).toBeTruthy();
      expect(
        (await data(get("/membership-plans"))).sports.find(
          (s) => s.sport === "badminton",
        ).prices[3],
      ).toBe(450000);
      joinData = {
        sport: "badminton",
        planMonths: 3,
        price: 450000,
        startDate: date,
        member: {
          firstName: "Aarav",
          lastName: "Test",
          phone: "+919999990062",
          gender: "male",
          dateOfBirth: day.minus({ years: 12 }).toISODate(),
          address: {
            line: "123 Street",
            city: "Solapur",
            pin: "413001",
            state: "Maharashtra",
          },
        },
        guardian: { name: "Asha", relation: "mother", phone: profile.phone },
        emergency: { sameAsGuardian: true },
        training: {
          membershipType: "coaching",
          level: "beginner",
          bestTime: "evening",
          experience: "under1",
        },
        medical: { conditions: ["None"], consent: true },
        consents: {
          version: "2026-12",
          agreed: ["rules", "declaration", "medicalHelp", "parent"],
        },
        photoConsent: false,
      };
      for (const change of [
        { guardian: null },
        { photoConsent: null },
        {
          consents: {
            version: "2026-12",
            agreed: ["rules", "declaration", "medicalHelp"],
          },
        },
      ])
        expect(
          (await post("/memberships", { ...joinData, ...change }, owner))
            .status,
        ).toBe(422);
      expect(
        (await post("/memberships", { ...joinData, price: 1 }, owner)).body
          .error.price,
      ).toBe(450000);
    });
    it("owns family records, stores private photos, activates once, signs receipts and renews", async () => {
      const key = randomUUID();
      const order = await data(post("/memberships", joinData, owner, key), 201);
      expect(
        (await data(post("/memberships", joinData, owner, key), 201)).orderId,
      ).toBe(order.orderId);
      const path = "/memberships/" + order.membershipId;
      const lookup = "/memberships/by-code/" + order.code;
      expect((await get(lookup, other)).status).toBe(404);
      expect(await data(get("/memberships/me", other))).toHaveLength(0);
      expect((await data(get(lookup, owner))).status).toBe("pending_payment");
      expect((await get(path + "/receipt", admin)).status).toBe(404);
      const photo = { content_type: "image/jpeg", data_base64: "/9j/4AAQ" };
      expect(
        (
          await post(
            path + "/photo",
            { ...photo, content_type: "image/png" },
            owner,
          )
        ).status,
      ).toBe(400);
      await data(post(path + "/photo", photo, owner), 201);
      expect((await get(path + "/photo", other)).status).toBe(404);
      expect((await get(path + "/photo", admin)).type).toBe("image/jpeg");
      const e = capture(order);
      expect((await signed(capture({ ...order, amount: 100 }))).status).toBe(
        422,
      );
      await data(signed(e));
      await data(signed(e));
      expect((await data(get(lookup, owner))).status).toBe("active");
      await Promise.all([deliver(), deliver()]);
      expect(sent.filter((s) => s.receipt)).toHaveLength(1);
      const url = new URL(sent.at(-1).receipt);
      expect((await request(app).get(url.pathname + url.search)).type).toBe(
        "application/pdf",
      );
      expect((await request(app).get(url.pathname)).status).toBe(401);
      expect((await get(path + "/receipt", admin)).type).toBe(
        "application/pdf",
      );
      const renew = {
        planMonths: 3,
        price: 450000,
        startDate: day.plus({ months: 3 }).toISODate(),
        termsAccepted: true,
      };
      await data(post(path + "/renew", renew, owner), 201);
      expect(await data(get("/memberships/me", owner))).toHaveLength(2);
    });
    const deskJoin = (name) =>
      data(
        post(
          "/memberships",
          {
            ...joinData,
            customer_id,
            member: { ...joinData.member, firstName: name },
          },
          admin,
        ),
        201,
      );
    it("collects a desk payment once and issues a receipt", async () => {
      const row = await deskJoin("Nina");
      const path = "/memberships/" + row.id;
      const body = {
        amount: 4500,
        method: "CASH",
        transaction_reference: null,
      };
      const key = randomUUID();
      const result = await data(
        post(path + "/payments", body, admin, key),
        201,
      );
      expect(result.receipt_no).toMatch(/^ATM-R-/);
      expect(
        await data(post(path + "/payments", body, admin, key), 201),
      ).toEqual(result);
      expect((await post(path + "/payments", body, admin)).status).toBe(409);
      expect((await get(path + "/receipt", admin)).status).toBe(200);
    });
    it("expires replaced links, conceals admission data and reuses concurrent orders", async () => {
      const row = await deskJoin("Riya");
      const issue = async () =>
        new URL(
          (
            await data(
              post(
                "/memberships/" + row.id + "/payment-link",
                { amount: 4500 },
                admin,
              ),
              201,
            )
          ).url,
        ).pathname;
      const oldLink = await issue(),
        link = await issue();
      expect((await get(oldLink)).status).toBe(410);
      const page = await data(get(link));
      expect(page.membership.price).toBe(450000);
      expect(JSON.stringify(page)).not.toContain("phone");
      const [a, b] = await Promise.all(
        [1, 2].map(() => data(post(link, { method: "upi" }))),
      );
      expect(a.orderId).toBe(b.orderId);
      await data(signed(capture(a)));
      expect((await get(link)).body.error.code).toBe("ALREADY_PAID");
    });
    it("upgrades populated legacy data and preserves malformed notes", async () => {
      const db = await pool.connect();
      try {
        await db.query("BEGIN");
        const dir = new URL("../migrations/", import.meta.url);
        for (const name of (await readdir(dir))
          .filter((n) => /^00[1-5]_.*sql$/.test(n))
          .sort()) {
          if (name.startsWith("005"))
            await db.query(`INSERT INTO upgrade.customers(full_name,phone) VALUES ('Parent','+919999997777');
 INSERT INTO upgrade.membership_plans(name,duration_days,price) VALUES ('Old plan',92,100);
 INSERT INTO upgrade.memberships(membership_code,customer_id,plan_id,plan_snapshot,start_date,end_date,total_amount,notes) VALUES
 ('one',1,1,'{}',current_date,current_date+91,100,'note [admission-form] {"agreedAt":"2026-01-01"}'),
 ('two',1,1,'{}',current_date,current_date+91,100,'[admission-form] broken')`);
          const sql = await readFile(new URL(name, dir), "utf8");
          await db.query(
            sql
              .replaceAll("facility.", "upgrade.")
              .replace(
                "CREATE SCHEMA IF NOT EXISTS facility;",
                "CREATE SCHEMA upgrade;",
              ),
          );
        }
        const result = (
          await db.query(
            "SELECT notes,admission,status FROM upgrade.memberships ORDER BY id",
          )
        ).rows;
        expect(result[0]).toEqual({
          notes: "note",
          admission: { agreedAt: "2026-01-01" },
          status: "ACTIVE",
        });
        expect(result[1].notes).toBe("[admission-form] broken");
      } finally {
        await db.query("ROLLBACK");
        db.release();
      }
    });
    it("enforces the rolling send limit and rejects expired challenges", async () => {
      const user = { ...profile, phone: "+919999990066" };
      for (let n = 0; n < 3; n++) {
        await data(post("/auth/send-otp", user));
        await pool.query(
          "UPDATE facility.customer_otp_challenges SET sent_at=sent_at-interval '31 seconds',expires_at=now()-interval '1 second' WHERE phone=$1",
          [user.phone],
        );
      }
      expect((await post("/auth/send-otp", user)).status).toBe(429);
      expect(
        (
          await post("/auth/verify-otp", {
            ...user,
            smsConsent: true,
            code: sent.at(-1).otp,
          })
        ).status,
      ).toBe(410);
    });
    it("retries a failed booking order and flags a late capture for refund", async () => {
      const a = await data(get("/availability?sportId=badminton&date=" + date));
      const s = a.slots.find((x) => x.status === "open");
      const hold = await data(
        post(
          "/bookings/hold",
          {
            ...slot,
            facilityId: s.facilityId,
            startHour: s.hour,
            slotId: [s.facilityId, date, s.hour].join("-"),
            displayedPrice: s.price,
          },
          owner,
        ),
        201,
      );
      const path = "/bookings/" + hold.bookingId;
      await data(post(path + "/accept-terms", { version: "2026-10" }, owner));
      const checkout = () =>
        post(
          "/payments/create-order",
          { bookingId: hold.bookingId, method: "upi" },
          owner,
        );
      const order = await data(checkout());
      const e = captured({
        provider_order_id: order.orderId,
        amount: order.amount,
      });
      await data(signed({ ...e, event: "payment.failed" }));
      expect((await data(get(path, owner))).status).toBe("payment_failed");
      expect((await data(checkout())).orderId).toBe(order.orderId);
      await pool.query(
        "UPDATE facility.bookings SET hold_expires_at=now()-interval '1 second' WHERE booking_code=$1",
        [hold.bookingId],
      );
      expect((await checkout()).body.error.code).toBe("HOLD_EXPIRED");
      expect((await data(signed(e))).requires_refund).toBe(true);
      expect((await data(get(path, owner))).status).toBe("expired");
    });
    it("queues a retry when MSG91 fails and delivers only once on recovery", async () => {
      const row = await deskJoin("Meera");
      const path = "/memberships/" + row.id;
      const link = await data(
        post(path + "/payment-link", { amount: 4500 }, admin),
        201,
      );
      while (await deliver()) if (sent.at(-1).payment_url === link.url) break;
      expect(sent.at(-1).payment_url).toBe(link.url);
      const pay = await data(
        post(new URL(link.url).pathname, { method: "upi" }),
      );
      await data(
        post(
          path + "/payments",
          { amount: 4500, method: "UPI", transaction_reference: "desk-1" },
          admin,
        ),
        201,
      );
      expect((await data(signed(capture(pay)))).requires_refund).toBe(true);
      const original = sms.send;
      try {
        sms.send = async () => {
          throw Error("offline");
        };
        await deliver();
      } finally {
        sms.send = original;
      }
      const retry = await pool.query(
        "UPDATE facility.quick_sms SET next_try=now() WHERE membership_id=$1 AND attempts=1 AND sent_at IS NULL",
        [row.id],
      );
      expect(retry.rowCount).toBe(1);
      await deliver();
      expect(
        sent.filter((x) => x.reference === row.membership_code),
      ).toHaveLength(1);
      expect(await deliver()).toBe(false);
    });
    it("supports an adult without a guardian and rejects oversized photos", async () => {
      const v = {
        ...joinData,
        member: {
          ...joinData.member,
          firstName: "Adult",
          dateOfBirth: "1990-01-05",
        },
        guardian: null,
        emergency: { name: "Asha", relation: "friend", phone: profile.phone },
        consents: {
          version: "2026-12",
          agreed: ["rules", "declaration", "medicalHelp"],
        },
      };
      const a = await data(post("/memberships", v, owner), 201);
      expect((await data(post("/memberships", v, owner), 201)).orderId).toBe(
        a.orderId,
      );
      const bytes = Buffer.alloc(5242880);
      bytes.set([255, 216, 255]);
      await data(
        post(
          "/memberships/" + a.membershipId + "/photo",
          { content_type: "image/jpeg", data_base64: bytes.toString("base64") },
          owner,
        ),
        201,
      );
      const photo = {
        content_type: "image/jpeg",
        data_base64: Buffer.alloc(5242881).toString("base64"),
      };
      expect(
        (await post("/memberships/" + a.membershipId + "/photo", photo, owner))
          .status,
      ).toBe(400);
    });
    it("rejects missing idempotency keys and invalidates sessions after staff phone changes", async () => {
      expect(
        (
          await request(app)
            .post("/api/v1/bookings/hold")
            .set("Authorization", "Bearer " + owner)
            .send(slot)
        ).status,
      ).toBe(422);
      const id = (
        await pool.query(
          "SELECT id FROM facility.customers WHERE phone='+919999990062'",
        )
      ).rows[0].id;
      await data(
        api("patch", "/customers/" + id, admin, { phone: "+919999990064" }),
      );
      expect((await get("/memberships/me", other)).status).toBe(401);
    });
    it("revokes the customer session", async () => {
      expect((await api("post", "/auth/customer/logout", owner)).status).toBe(
        204,
      );
      expect((await get("/bookings/me", owner)).status).toBe(401);
    });
  });
}
