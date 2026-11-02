ALTER TABLE facility.sports ADD COLUMN code TEXT;
UPDATE facility.sports SET code=lower(regexp_replace(btrim(name),'[^a-zA-Z0-9]+','-','g'));
ALTER TABLE facility.sports ALTER COLUMN code SET NOT NULL;
ALTER TABLE facility.sports ADD CONSTRAINT sports_code_unique UNIQUE(code);
ALTER TABLE facility.sports ADD CONSTRAINT sports_code_format CHECK(code ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
ALTER TABLE facility.sports ADD COLUMN durations INTEGER[] NOT NULL DEFAULT ARRAY[60,90,120];
ALTER TABLE facility.sports ADD COLUMN max_people INTEGER CHECK(max_people>0);
CREATE FUNCTION facility.sport_code_default() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.code IS NULL THEN NEW.code=lower(regexp_replace(btrim(NEW.name),'[^a-zA-Z0-9]+','-','g')); END IF; RETURN NEW; END $$;
CREATE TRIGGER sport_code_default BEFORE INSERT ON facility.sports FOR EACH ROW EXECUTE FUNCTION facility.sport_code_default();
ALTER TABLE facility.resources ADD COLUMN bands JSONB NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(bands)='array');
ALTER TABLE facility.customers ADD COLUMN gender TEXT CHECK(gender IN ('MALE','FEMALE','OTHER','PREFER_NOT_TO_SAY'));
ALTER TABLE facility.customers ADD COLUMN phone_verified BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE facility.bookings DROP CONSTRAINT bookings_status_check;
ALTER TABLE facility.bookings ADD CONSTRAINT bookings_status_check CHECK(status IN ('HELD','CONFIRMED','CANCELLED','EXPIRED','COMPLETED','NO_SHOW'));
ALTER TABLE facility.bookings ADD COLUMN reason_code TEXT CHECK(reason_code IN ('customer_request','weather','maintenance','duplicate','no_show','facility_closed','other'));
CREATE OR REPLACE VIEW facility.booking_details AS
 SELECT b.id,b.booking_code,b.customer_id,b.resource_id,b.start_at,b.end_at,b.participants,b.total_amount,b.booking_source,b.status,b.payment_collection_type,b.hold_expires_at,b.notes,b.created_by,b.created_at,b.updated_at,b.cancelled_at,b.cancellation_reason,b.exclusive,
 c.full_name AS customer_name,c.phone,c.email,r.name AS resource_name,r.sport_id,s.name AS sport_name,
 COALESCE(p.net_paid,0)::NUMERIC(12,2) AS paid_amount,
 (b.total_amount-COALESCE(p.net_paid,0))::NUMERIC(12,2) AS outstanding_amount,
 CASE WHEN COALESCE(p.refunded,0)>0 AND p.refunded>=p.gross_paid THEN 'REFUNDED'
 WHEN COALESCE(p.refunded,0)>0 THEN 'PARTIALLY_REFUNDED'
 WHEN COALESCE(p.net_paid,0)>=b.total_amount THEN 'PAID'
 WHEN COALESCE(p.net_paid,0)>0 THEN 'PARTIAL' ELSE 'UNPAID' END AS payment_status,
 (SELECT method FROM facility.payments pm WHERE pm.booking_id=b.id AND pm.status='SUCCESS' ORDER BY paid_at DESC NULLS LAST,id DESC LIMIT 1) AS payment_method,
 c.gender,c.phone_verified,b.reason_code,
 jsonb_build_object('id',c.id,'full_name',c.full_name,'name',c.full_name,'phone',c.phone,'email',c.email,'gender',c.gender,'phone_verified',c.phone_verified) AS customer,
 s.code AS sport_code,COALESCE(p.refunded,0)::NUMERIC(12,2) AS refunded_amount
 FROM facility.bookings b JOIN facility.customers c ON c.id=b.customer_id
 JOIN facility.resources r ON r.id=b.resource_id JOIN facility.sports s ON s.id=r.sport_id
 LEFT JOIN (SELECT booking_id,
 sum(CASE WHEN status='SUCCESS' THEN amount WHEN status='REFUNDED' THEN -amount ELSE 0 END) net_paid,
 sum(CASE WHEN status='SUCCESS' THEN amount ELSE 0 END) gross_paid,
 sum(CASE WHEN status='REFUNDED' THEN amount ELSE 0 END) refunded
 FROM facility.payments GROUP BY booking_id) p ON p.booking_id=b.id;
CREATE VIEW facility.resource_details AS SELECT r.*,s.code AS sport_code,s.durations,LEAST(r.capacity,COALESCE(s.max_people,r.capacity)) AS max_people,s.is_active AS sport_active FROM facility.resources r JOIN facility.sports s ON s.id=r.sport_id;
