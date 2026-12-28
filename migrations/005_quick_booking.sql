CREATE TABLE facility.customer_otp_challenges (
 id bigserial PRIMARY KEY, phone text NOT NULL, code_hash text NOT NULL,
 expires_at timestamptz NOT NULL, attempts integer NOT NULL DEFAULT 0,
 sent_at timestamptz NOT NULL DEFAULT clock_timestamp(), consumed boolean NOT NULL DEFAULT false
);
CREATE INDEX ON facility.customer_otp_challenges(phone,sent_at DESC);
CREATE TABLE facility.customer_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id bigint NOT NULL REFERENCES facility.customers,
 token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON facility.customer_sessions(customer_id);
ALTER TABLE facility.customers ADD COLUMN sms_consent_at timestamptz;
ALTER TABLE facility.bookings ADD COLUMN terms_version text, ADD COLUMN terms_accepted_at timestamptz;
ALTER TABLE facility.payments ADD COLUMN gateway_method text;
ALTER TABLE facility.resources ADD COLUMN public_code text;
UPDATE facility.resources SET public_code=trim(both '-' from regexp_replace(lower(name),'[^a-z0-9]+','-','g'));
UPDATE facility.resources SET public_code='resource-'||id WHERE public_code='' OR public_code IN
 (SELECT public_code FROM facility.resources GROUP BY public_code HAVING count(*)>1);
ALTER TABLE facility.resources ALTER public_code SET NOT NULL, ADD UNIQUE(public_code);
CREATE FUNCTION facility.resource_code_default() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.public_code IS NULL THEN
  NEW.public_code := trim(both '-' from regexp_replace(lower(NEW.name),'[^a-z0-9]+','-','g'));
  IF NEW.public_code='' OR EXISTS (SELECT FROM facility.resources WHERE public_code=NEW.public_code) THEN
   NEW.public_code := 'resource-'||NEW.id;
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER resource_code BEFORE INSERT ON facility.resources FOR EACH ROW EXECUTE FUNCTION facility.resource_code_default();

ALTER TABLE facility.membership_plans ADD COLUMN duration_months integer CHECK(duration_months IN (3,6,9,12));
CREATE UNIQUE INDEX sold_plan ON facility.membership_plans(sport_id,duration_months) WHERE is_active;
ALTER TABLE facility.memberships DROP CONSTRAINT memberships_status_check,
 ADD CHECK(status IN ('PENDING_PAYMENT','ACTIVE','CANCELLED')),
 ADD COLUMN source text NOT NULL DEFAULT 'DESK' CHECK(source IN ('DESK','ONLINE')),
 ADD COLUMN membership_type text CHECK(membership_type IN ('COACHING','TRAINING','FITNESS')),
 ADD COLUMN renewal_of bigint REFERENCES facility.memberships,
 ADD COLUMN admission jsonb, ADD COLUMN consent_version text, ADD COLUMN consents_accepted_at timestamptz,
 ADD COLUMN photo_consent boolean, ADD COLUMN sms_sent_at timestamptz;
CREATE UNIQUE INDEX one_renewal ON facility.memberships(renewal_of) WHERE status <> 'CANCELLED';
DO $$
DECLARE r record; payload jsonb;
BEGIN
 FOR r IN SELECT id,notes FROM facility.memberships WHERE position('[admission-form]' in notes)>0 LOOP
  BEGIN
   payload := substring(r.notes from position('[admission-form]' in r.notes)+length('[admission-form]'))::jsonb;
   IF jsonb_typeof(payload)='object' THEN
    UPDATE facility.memberships SET admission=payload,notes=nullif(rtrim(split_part(r.notes,'[admission-form]',1)),'') WHERE id=r.id;
   END IF;
  EXCEPTION WHEN invalid_text_representation THEN CONTINUE;
  END;
 END LOOP;
END $$;
CREATE TABLE facility.member_photos (
 membership_id bigint PRIMARY KEY REFERENCES facility.memberships, content_type text NOT NULL CHECK(content_type IN ('image/jpeg','image/png','image/webp')),
 image_data bytea NOT NULL CHECK(octet_length(image_data) BETWEEN 1 AND 5242880),created_at timestamptz DEFAULT now()
);
CREATE SEQUENCE facility.receipt_no_seq;
CREATE TABLE facility.membership_payments (
 id bigserial PRIMARY KEY,membership_id bigint NOT NULL REFERENCES facility.memberships,
 amount numeric(12,2) NOT NULL CHECK(amount>0),method text NOT NULL CHECK(method IN ('ONLINE','UPI','CASH','CARD')),
 status text NOT NULL CHECK(status IN ('PENDING','SUCCESS','FAILED','REFUNDED','REQUIRES_REFUND')),
 provider text,provider_order_id text UNIQUE,gateway_method text,transaction_reference text UNIQUE,
 receipt_no text UNIQUE,taken_by bigint REFERENCES facility.users,paid_at timestamptz,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX single_success ON facility.membership_payments(membership_id) WHERE status='SUCCESS';
CREATE INDEX ON facility.membership_payments(membership_id,status);
CREATE TABLE facility.payment_links (
 code text PRIMARY KEY,membership_id bigint NOT NULL REFERENCES facility.memberships,amount numeric(12,2) NOT NULL CHECK(amount>0),
 expires_at timestamptz NOT NULL,paid_at timestamptz,created_by bigint REFERENCES facility.users,created_at timestamptz DEFAULT now()
);
CREATE INDEX ON facility.payment_links(membership_id);
CREATE TABLE facility.quick_sms (
 id bigserial PRIMARY KEY,membership_id bigint NOT NULL REFERENCES facility.memberships,
 link_code text REFERENCES facility.payment_links, dedupe text UNIQUE NOT NULL,
 attempts integer DEFAULT 0,next_try timestamptz DEFAULT now(),sent_at timestamptz
);
ALTER TABLE facility.gallery ADD COLUMN caption text, ADD COLUMN sort_order integer NOT NULL DEFAULT 0, ADD COLUMN is_published boolean NOT NULL DEFAULT true;
INSERT INTO facility.settings(key,value) VALUES ('opening_hours','{"open":"06:00","close":"22:00"}'),('booking_terms_version','"2026-10"'),('consent_version','"2026-12"') ON CONFLICT DO NOTHING;
