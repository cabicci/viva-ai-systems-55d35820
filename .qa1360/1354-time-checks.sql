SET TIME ZONE 'Africa/Cairo';

-- The original time fixtures are personal purchases, including both lines of ab.
-- Only this transaction assigns self to these item IDs. No family catalog is overwritten.
DO $setup$
BEGIN
  IF current_database() !~ '^period_fixture_(0[1-9]|1[0-9]|2[0-5])$' OR inet_server_addr() IS NOT NULL
     OR (SELECT count(*) FROM lab.examples) <> 9
     OR EXISTS (SELECT FROM lab.orders) OR EXISTS (SELECT FROM lab.windows)
     OR EXISTS (SELECT FROM lab.child_links) OR EXISTS (SELECT FROM lab.coupons)
     OR EXISTS (SELECT FROM lab.catalog) OR EXISTS (SELECT FROM lab.test_clock)
     THEN RAISE EXCEPTION '1346 requires the unseeded local family fixture and nine price examples'; END IF;
END;
$setup$;

WITH items AS (
  SELECT DISTINCT v.item - ARRAY['originalMinor','bundleDiscountMinor','couponDiscountMinor',
                                 'renewalMinor','finalMinor'] AS spec
  FROM lab.examples e CROSS JOIN LATERAL jsonb_array_elements(e.q->'lines') v(item)
)
INSERT INTO lab.catalog(id,snapshot)
SELECT true, jsonb_build_object(
  'items', jsonb_agg(spec ORDER BY spec->>'id'),
  'audience', jsonb_object_agg(spec->>'id',jsonb_build_object('type','self')),
  'bundles', jsonb_build_array(lab.example('ab')->'bundle'),
  'coupons', jsonb_build_array(lab.example('free')->'coupon',lab.example('half')->'coupon')
) FROM items;
INSERT INTO lab.test_clock(id,at_time) VALUES (true,'2027-01-01 12:00');

-- Reacquire the single-use lock ticket for each operation. On acceptance the
-- store resolves the parties from the saved lines, never from replacement targets.
CREATE FUNCTION pg_temp.submit_1346(
  oid_ text, who_ text, q_ jsonb, t_ timestamptz, expires_ timestamptz DEFAULT NULL
) RETURNS text LANGUAGE plpgsql AS $submit$
DECLARE
  targets_ jsonb;
  bound_ jsonb;
  locked_at_ timestamptz;
BEGIN
  SELECT jsonb_object_agg(v.item->>'id',who_),
         jsonb_set(q_,'{lines}',jsonb_agg(
           v.item || jsonb_build_object('beneficiaryId',who_) ORDER BY v.pos
         ))
  INTO targets_,bound_
  FROM jsonb_array_elements(q_->'lines') WITH ORDINALITY AS v(item,pos);

  UPDATE lab.test_clock SET at_time=t_ WHERE id;
  SELECT s.at_time INTO STRICT locked_at_
  FROM lab.lock_selection(who_,oid_,CASE WHEN expires_ IS NOT NULL THEN targets_ END) s;
  IF locked_at_ IS DISTINCT FROM t_ THEN RAISE EXCEPTION 'Unexpected clock for %',oid_; END IF;
  IF expires_ IS NOT NULL THEN
    RETURN lab.offer(oid_,who_,bound_,locked_at_,expires_);
  END IF;
  IF NOT EXISTS (SELECT FROM lab.orders o WHERE o.id=oid_ AND o.student=who_ AND o.quote=bound_)
     THEN RAISE EXCEPTION 'Unexpected saved quote for %',oid_; END IF;
  RETURN lab.accept(oid_,who_,bound_,locked_at_);
END;
$submit$;

CREATE PROCEDURE pg_temp.buy_1342(
  oid_ text, who_ text, example_ text, amount_ bigint, paid_ timestamptz,
  available_ timestamptz DEFAULT NULL
) LANGUAGE plpgsql AS $buy$
DECLARE
  q jsonb := lab.example(example_);
  accepted text;
  key_ text;
  result_ text;
BEGIN
  IF (q->>'totalMinor')::bigint IS DISTINCT FROM amount_ THEN
    RAISE EXCEPTION 'Unexpected example total for %',oid_;
  END IF;
  IF pg_temp.submit_1346(oid_,who_,q,paid_,paid_+interval '10 minutes') IS DISTINCT FROM 'offered' THEN
    RAISE EXCEPTION 'Offer refused for %',oid_;
  END IF;
  accepted := pg_temp.submit_1346(oid_,who_,q,paid_);
  IF amount_=0 THEN
    IF accepted IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Exemption refused for %',oid_; END IF;
  ELSE
    IF accepted IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'Acceptance refused for %',oid_; END IF;
    SELECT s.attempt_id INTO STRICT key_ FROM lab.start_attempt(who_,oid_,'initial-'||oid_) s WHERE s.created;
    COMMIT;
    UPDATE lab.test_clock SET at_time=coalesce(available_,paid_) WHERE id;
    SELECT lab.fixture_notice('charge-'||oid_,key_,a.receipt,'paid',amount_,'EGP',paid_,
      true,'fake','merchant1','isolated') INTO STRICT result_ FROM lab.attempts a WHERE a.attempt_id=key_;
    IF result_ IS DISTINCT FROM 'saved' THEN RAISE EXCEPTION 'Notice refused for %',oid_; END IF;
    COMMIT;
    IF lab.apply_event('charge-'||oid_) IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Settlement refused for %',oid_; END IF;
  END IF;
END;
$buy$;

-- A missing row, duplicate, mismatched product or null in place of a date is a failure.
CREATE FUNCTION pg_temp.expect_1342(
  who_ text, product_ text, oid_ text, status_ text, start_ timestamptz, end_ timestamptz,
  complete_ boolean DEFAULT true
) RETURNS void LANGUAGE plpgsql AS $expect$
DECLARE
  r record;
BEGIN
  SELECT p.* INTO STRICT r FROM lab.periods(who_,product_,complete_) p WHERE p.order_id=oid_;
  IF r.product_id IS DISTINCT FROM product_ OR r.status IS DISTINCT FROM status_
     OR r.starts_at IS DISTINCT FROM start_ OR r.ends_at IS DISTINCT FROM end_ THEN
    RAISE EXCEPTION 'Unexpected period for % / % / %',oid_,product_,status_;
  END IF;
END;
$expect$;

CREATE FUNCTION pg_temp.ledger_1342() RETURNS jsonb LANGUAGE sql STABLE AS $snapshot$
  SELECT jsonb_build_array(
    (SELECT jsonb_agg(o ORDER BY o.id) FROM lab.orders o),
    (SELECT jsonb_agg(l ORDER BY l.order_id,l.product_id) FROM lab.lines l),
    (SELECT jsonb_agg(g ORDER BY g.order_id,g.product_id) FROM lab.grants g),
    (SELECT jsonb_agg(c ORDER BY c.order_id) FROM lab.captures c),
    (SELECT jsonb_agg(u ORDER BY u.order_id) FROM lab.uses u),
    (SELECT jsonb_agg(s ORDER BY s.coupon_id,s.slot_no,s.generation) FROM lab.coupon_slots s)
  );
$snapshot$;

DO $base$
BEGIN
  CALL pg_temp.buy_1342('pair','owner','ab',40000,'2027-01-01 12:00');
  PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-01 12:00');
  PERFORM pg_temp.expect_1342('owner','b','pair','timed','2027-01-01 12:00','2027-02-01 12:00');
END;
$base$;
-- CASES BEGIN

-- 01. Only a pauses for five days.
DO $overlap$
DECLARE
  original jsonb := pg_temp.ledger_1342();
BEGIN
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at)
    VALUES ('wa','track','a','2027-01-10 12:00','2027-01-15 12:00');
  PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-06 12:00');
  PERFORM pg_temp.expect_1342('owner','b','pair','timed','2027-01-01 12:00','2027-02-01 12:00');
  IF pg_temp.ledger_1342() IS DISTINCT FROM original THEN RAISE EXCEPTION '01 changed ledger'; END IF;
END;
$overlap$;
-- NEXT CASE

-- 02. The union is 10 to 18 January for a, and 10 to 15 January for b.
DO $combined$
BEGIN
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at) VALUES
    ('wp','platform',NULL,'2027-01-10 12:00','2027-01-15 12:00'),
    ('wa','track','a','2027-01-13 12:00','2027-01-18 12:00');
  PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-09 12:00');
  PERFORM pg_temp.expect_1342('owner','b','pair','timed','2027-01-01 12:00','2027-02-06 12:00');
END;
$combined$;
-- NEXT CASE

-- 03. The extension reaches another window. A third window at the effective end has no effect.
DO $reach$
BEGIN
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at) VALUES
    ('one','track','a','2027-01-10 12:00','2027-01-15 12:00'),
    ('two','track','a','2027-02-03 12:00','2027-02-05 12:00'),
    ('edge','track','a','2027-02-08 12:00',NULL);
  PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-08 12:00');
END;
$reach$;
-- NEXT CASE

-- 04. The second purchase follows the effective end even when the recorded month has expired.
DO $extend$
BEGIN
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at)
    VALUES ('wa','track','a','2027-01-10 12:00','2027-01-15 12:00');
  CALL pg_temp.buy_1342('added','owner','a',20000,'2027-02-03 12:00');
  PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-06 12:00');
  PERFORM pg_temp.expect_1342('owner','a','added','timed','2027-02-06 12:00','2027-03-06 12:00');
  PERFORM pg_temp.expect_1342('owner','b','pair','timed','2027-01-01 12:00','2027-02-01 12:00');
END;
$extend$;
-- NEXT CASE

-- 05. A purchase made during an open platform window has no known start or end.
DO $open$
DECLARE
  original jsonb;
BEGIN
  INSERT INTO lab.windows(id,scope,starts_at) VALUES ('open','platform','2027-01-10 12:00');
  CALL pg_temp.buy_1342('inside','new-owner','a',20000,'2027-02-01 12:00');
  original := pg_temp.ledger_1342();
  PERFORM pg_temp.expect_1342('new-owner','a','inside','paused',NULL,NULL);
  PERFORM pg_temp.expect_1342('owner','a','pair','paused','2027-01-01 12:00',NULL);
  UPDATE lab.windows SET ends_at='2027-03-01 12:00' WHERE id='open';
  PERFORM pg_temp.expect_1342('new-owner','a','inside','timed','2027-03-01 12:00','2027-04-01 12:00');
  IF pg_temp.ledger_1342() IS DISTINCT FROM original THEN RAISE EXCEPTION '05 closing changed ledger'; END IF;
END;
$open$;
-- NEXT CASE

-- 06. A free course does not pause a whole track.
DO $course$
BEGIN
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at)
    VALUES ('wx','course','x','2027-01-10 12:00','2027-01-15 12:00');
  PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-01 12:00');
  PERFORM pg_temp.expect_1342('owner','b','pair','timed','2027-01-01 12:00','2027-02-01 12:00');
END;
$course$;
-- NEXT CASE

-- 07. Neither a platform offer nor incomplete history changes explicit permanent ownership.
DO $permanent$
BEGIN
  CALL pg_temp.buy_1342('courses','owner','xy',25000,'2027-01-03 12:00');
  INSERT INTO lab.windows(id,scope,starts_at) VALUES ('open','platform','2027-01-10 12:00');
  PERFORM pg_temp.expect_1342('owner','x','courses','permanent','2027-01-03 12:00',NULL);
  PERFORM pg_temp.expect_1342('owner','y','courses','permanent','2027-01-03 12:00',NULL,false);
END;
$permanent$;
-- NEXT CASE

-- 08. Selecting b alone does not move a in the same order.
DO $reverse_scope$
BEGIN
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at)
    VALUES ('wb','track','b','2027-01-10 12:00','2027-01-15 12:00');
  PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-01 12:00');
  PERFORM pg_temp.expect_1342('owner','b','pair','timed','2027-01-01 12:00','2027-02-06 12:00');
END;
$reverse_scope$;
-- NEXT CASE

-- 09. Neither a window ending at the start nor a window opening at the end overlaps.
DO $outside$
BEGIN
  INSERT INTO lab.windows(id,scope,starts_at,ends_at) VALUES
    ('before','platform','2026-12-28 12:00','2027-01-01 12:00'),
    ('after','platform','2027-02-01 12:00','2027-02-05 12:00');
  PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-01 12:00');
END;
$outside$;
-- NEXT CASE

-- 10. Adjacent and repeated windows count once.
DO $adjacent$
BEGIN
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at) VALUES
    ('one','track','a','2027-01-10 12:00','2027-01-12 12:00'),
    ('two','track','a','2027-01-12 12:00','2027-01-15 12:00'),
    ('copy','track','a','2027-01-10 12:00','2027-01-12 12:00');
  PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-06 12:00');
END;
$adjacent$;
-- NEXT CASE

-- 11. Cairo DST. Spring preserves the longer wall-clock remainder (48h rather than 47h).
-- Autumn preserves the longer elapsed remainder (97h rather than 96h).
DO $dst$
BEGIN
  IF timestamptz '2027-04-29 12:00' IS DISTINCT FROM timestamptz '2027-04-29 10:00+00'
     OR timestamptz '2027-05-01 12:00' IS DISTINCT FROM timestamptz '2027-05-01 09:00+00'
     OR timestamptz '2027-10-28 12:00' IS DISTINCT FROM timestamptz '2027-10-28 09:00+00'
     OR timestamptz '2027-10-30 12:00' IS DISTINCT FROM timestamptz '2027-10-30 10:00+00'
     THEN RAISE EXCEPTION '11 Cairo timezone assumptions'; END IF;
  CALL pg_temp.buy_1342('spring','spring-owner','a',20000,'2027-04-01 12:00');
  CALL pg_temp.buy_1342('autumn','autumn-owner','a',20000,'2027-10-01 12:00');
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at) VALUES
    ('ws','track','a','2027-04-29 12:00','2027-05-01 12:00'),
    ('wf','track','a','2027-10-28 12:00','2027-10-30 12:00');
  PERFORM pg_temp.expect_1342('spring-owner','a','spring','timed','2027-04-01 12:00','2027-05-03 12:00');
  PERFORM pg_temp.expect_1342('autumn-owner','a','autumn','timed','2027-10-01 12:00','2027-11-03 13:00');
END;
$dst$;
-- NEXT CASE

-- 12. Start with the later window. Both reads must agree with case 02 and leave the ledger unchanged.
DO $repeat$
DECLARE
  original jsonb := pg_temp.ledger_1342();
BEGIN
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at)
    VALUES ('a-first','track','a','2027-01-13 12:00','2027-01-18 12:00');
  PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-06 12:00');
  INSERT INTO lab.windows(id,scope,starts_at,ends_at)
    VALUES ('z-second','platform','2027-01-10 12:00','2027-01-15 12:00');
  FOR i IN 1..2 LOOP
    PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-09 12:00');
    PERFORM pg_temp.expect_1342('owner','b','pair','timed','2027-01-01 12:00','2027-02-06 12:00');
  END LOOP;
  IF pg_temp.ledger_1342() IS DISTINCT FROM original THEN RAISE EXCEPTION '12 non-idempotent read'; END IF;
END;
$repeat$;
-- NEXT CASE

-- 13. Missing history is not an expired, permanent or empty timed balance.
DO $incomplete$
BEGIN
  PERFORM pg_temp.expect_1342('owner','a','pair','review',NULL,NULL,false);
  PERFORM pg_temp.expect_1342('owner','b','pair','review',NULL,NULL,NULL);
  IF EXISTS (SELECT FROM lab.periods('not-owner','a',true))
     OR EXISTS (SELECT FROM lab.periods('not-owner','a',false))
     OR EXISTS (SELECT FROM lab.periods('owner','x',true))
     THEN RAISE EXCEPTION '13 access scope'; END IF;
END;
$incomplete$;
-- NEXT CASE

-- 14. The assistant pauses only when the platform window explicitly includes it.
DO $assistant$
BEGIN
  CALL pg_temp.buy_1342('assistant','owner','bot',5000,'2027-01-01 12:00');
  INSERT INTO lab.windows(id,scope,starts_at,ends_at)
    VALUES ('plain','platform','2027-01-02 12:00','2027-01-05 12:00');
  PERFORM pg_temp.expect_1342('owner','bot','assistant','timed','2027-01-01 12:00','2027-02-01 12:00');
  INSERT INTO lab.windows(id,scope,starts_at,ends_at,includes_assistant)
    VALUES ('inclusive','platform','2027-01-10 12:00','2027-01-15 12:00',true);
  PERFORM pg_temp.expect_1342('owner','bot','assistant','timed','2027-01-01 12:00','2027-02-06 12:00');
  PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-09 12:00');
  INSERT INTO lab.windows(id,scope,starts_at,ends_at)
    VALUES ('overlap','platform','2027-01-13 12:00','2027-01-17 12:00');
  PERFORM pg_temp.expect_1342('owner','bot','assistant','timed','2027-01-01 12:00','2027-02-06 12:00');
  PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-11 12:00');
END;
$assistant$;
-- NEXT CASE

-- 15. No start or end can be reported for extensions behind an unknown end.
DO $unknown$
BEGIN
  CALL pg_temp.buy_1342('next','owner','a',20000,'2027-01-02 12:00');
  CALL pg_temp.buy_1342('last','owner','a',20000,'2027-01-03 12:00');
  INSERT INTO lab.windows(id,scope,product_id,starts_at)
    VALUES ('open','track','a','2027-01-10 12:00');
  PERFORM pg_temp.expect_1342('owner','a','pair','paused','2027-01-01 12:00',NULL);
  PERFORM pg_temp.expect_1342('owner','a','next','paused',NULL,NULL);
  PERFORM pg_temp.expect_1342('owner','a','last','paused',NULL,NULL);
  PERFORM pg_temp.expect_1342('owner','b','pair','timed','2027-01-01 12:00','2027-02-01 12:00');
END;
$unknown$;
-- NEXT CASE

-- 16. Same timestamp, reverse ID order. Follow the predecessor and restore the 31st after February.
DO $chain$
BEGIN
  CALL pg_temp.buy_1342('z-first','same-clock','a',20000,'2027-01-31 00:30');
  CALL pg_temp.buy_1342('a-second','same-clock','a',20000,'2027-01-31 00:30');
  IF NOT EXISTS (SELECT FROM lab.lines WHERE order_id='a-second' AND product_id='a'
                 AND previous_order_id='z-first') THEN RAISE EXCEPTION '16 missing predecessor'; END IF;
  PERFORM pg_temp.expect_1342('same-clock','a','z-first','timed','2027-01-31 00:30','2027-02-28 00:30');
  PERFORM pg_temp.expect_1342('same-clock','a','a-second','timed','2027-02-28 00:30','2027-03-31 00:30');
END;
$chain$;
-- NEXT CASE

-- 17. Early payment promised 28 February to 31 March. The delayed activation still earns 31 days.
DO $delay$
BEGIN
  CALL pg_temp.buy_1342('early','late-owner','a',20000,'2027-01-31 12:00');
  CALL pg_temp.buy_1342('delayed','late-owner','a',20000,'2027-02-27 12:00','2027-04-01 12:00');
  PERFORM pg_temp.expect_1342('late-owner','a','early','timed','2027-01-31 12:00','2027-02-28 12:00');
  PERFORM pg_temp.expect_1342('late-owner','a','delayed','timed','2027-04-01 12:00','2027-05-02 12:00');
END;
$delay$;
-- NEXT CASE

-- 18. At the start boundary, the 31-day promise survives a move into a 28-day month.
DO $promise$
BEGIN
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at)
    VALUES ('move','track','a','2027-01-20 12:00','2027-02-04 12:00');
  CALL pg_temp.buy_1342('promised','promise-owner','a',20000,'2027-01-20 12:00');
  PERFORM pg_temp.expect_1342('promise-owner','a','promised','timed','2027-02-04 12:00','2027-03-07 12:00');
END;
$promise$;
-- NEXT CASE

-- 19. A full exemption has the same duration protection but no financial capture.
DO $exemption$
DECLARE
  original jsonb;
BEGIN
  INSERT INTO lab.coupons(id,capacity) VALUES ('gift',1);
  CALL pg_temp.buy_1342('waived','recipient','free',0,'2027-01-01 12:00');
  original := pg_temp.ledger_1342();
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at)
    VALUES ('wa','track','a','2027-01-10 12:00','2027-01-15 12:00');
  PERFORM pg_temp.expect_1342('recipient','a','waived','timed','2027-01-01 12:00','2027-02-06 12:00');
  PERFORM pg_temp.expect_1342('recipient','b','waived','timed','2027-01-01 12:00','2027-02-01 12:00');
  IF EXISTS (SELECT FROM lab.captures WHERE order_id='waived')
     OR (SELECT count(*) FROM lab.grants WHERE order_id='waived')<>2
     OR (SELECT count(*) FROM lab.uses WHERE order_id='waived' AND coupon_id='gift')<>1
     OR pg_temp.ledger_1342() IS DISTINCT FROM original
     THEN RAISE EXCEPTION '19 exemption proof'; END IF;
END;
$exemption$;
-- NEXT CASE

-- 20. An open window cannot move the payment deadline or make an expired coupon usable.
DO $deadlines$
DECLARE
  q jsonb := lab.example('half');
  t constant timestamptz := '2027-12-31 23:30';
  deadline constant timestamptz := '2027-12-31 23:40';
  cutoff constant timestamptz := '2028-01-01 00:00';
  original jsonb;
BEGIN
  INSERT INTO lab.coupons(id,capacity) VALUES ('half',2);
  IF (q->'coupon'->>'endsAtMs')::bigint IS DISTINCT FROM (extract(epoch FROM cutoff)*1000)::bigint
     THEN RAISE EXCEPTION '20 coupon cutoff fixture'; END IF;
  IF pg_temp.submit_1346('deadline','payer',q,t,deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '20 issue'; END IF;
  IF pg_temp.submit_1346('deadline','payer',q,t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '20 reserve'; END IF;
  IF NOT EXISTS (SELECT FROM lab.start_attempt('payer','deadline','at-cutoff') WHERE created) THEN
    RAISE EXCEPTION '20 attempt refused'; END IF;
  COMMIT;
  IF pg_temp.submit_1346('cutoff','coupon-owner',q,cutoff-interval '2 minutes',cutoff+interval '8 minutes')
       IS DISTINCT FROM 'offered' THEN RAISE EXCEPTION '20 coupon offer'; END IF;
  original := pg_temp.ledger_1342();
  INSERT INTO lab.windows(id,scope,starts_at) VALUES ('busy','platform','2027-12-31 23:32');
  IF EXISTS (SELECT FROM lab.periods('payer','a',true))
     OR EXISTS (SELECT FROM lab.periods('coupon-owner','a',true))
     OR pg_temp.ledger_1342() IS DISTINCT FROM original
     THEN RAISE EXCEPTION '20 unpaid order became a period'; END IF;
  -- Independent deadline probe: receive exactly at the payment cutoff.
  UPDATE lab.test_clock SET at_time=deadline WHERE id;
  IF (SELECT lab.fixture_notice('late',a.attempt_id,a.receipt,'paid',10000,'EGP',deadline,
             true,'fake','merchant1','isolated') FROM lab.attempts a WHERE a.order_id='deadline')
     IS DISTINCT FROM 'saved' THEN RAISE EXCEPTION '20 save refused'; END IF;
  COMMIT;
  IF lab.apply_event('late') IS DISTINCT FROM 'review'
     THEN RAISE EXCEPTION '20 shifted payment deadline'; END IF;
  IF pg_temp.submit_1346('cutoff','coupon-owner',q,cutoff) IS DISTINCT FROM 'expired'
     THEN RAISE EXCEPTION '20 shifted coupon cutoff'; END IF;
  IF NOT EXISTS (SELECT FROM lab.orders WHERE id='deadline' AND payment_until=deadline AND expires_at=deadline)
     OR EXISTS (SELECT FROM lab.grants WHERE order_id IN ('deadline','cutoff'))
     OR EXISTS (SELECT FROM lab.captures WHERE order_id IN ('deadline','cutoff'))
     THEN RAISE EXCEPTION '20 deadlines or unexpected fulfilment'; END IF;
END;
$deadlines$;
-- NEXT CASE

-- 21. The original October month spans 31 days and one elapsed hour.
-- Starting on 2 November keeps that promise, longer than either 30 or 31 local days.
DO $held_fall$
BEGIN
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at)
    VALUES ('fall','track','a','2027-09-29 12:00','2027-11-02 12:00');
  CALL pg_temp.buy_1342('fall-start','fall-owner','a',20000,'2027-10-01 12:00');
  PERFORM pg_temp.expect_1342('fall-owner','a','fall-start','timed','2027-11-02 12:00','2027-12-03 13:00');
END;
$held_fall$;
-- NEXT CASE

-- 22. No pause: compare the complete multiset of periods against the original grants.
-- The base pair supplies ab. The other eight price examples include a full exemption and a partial discount.
DO $unchanged$
DECLARE
  original jsonb;
BEGIN
  INSERT INTO lab.coupons(id,capacity) VALUES ('gift',1),('half',1);
  CALL pg_temp.buy_1342('base-a','base-track','a',20000,'2027-01-03 12:00');
  CALL pg_temp.buy_1342('base-ay','base-track','ay',180000,'2027-01-04 12:00');
  CALL pg_temp.buy_1342('base-b','base-other','b',30000,'2027-01-05 12:00');
  CALL pg_temp.buy_1342('base-bc','base-pair','bc',44000,'2027-01-06 12:00');
  CALL pg_temp.buy_1342('base-xy','base-course','xy',25000,'2027-01-07 12:00');
  CALL pg_temp.buy_1342('base-bot','base-assistant','bot',5000,'2027-01-08 12:00');
  CALL pg_temp.buy_1342('base-free','base-recipient','free',0,'2027-01-09 12:00');
  CALL pg_temp.buy_1342('base-half','base-discount','half',10000,'2027-01-10 12:00');
  IF EXISTS (SELECT FROM lab.windows) OR (SELECT count(*) FROM lab.grants)<>13
     THEN RAISE EXCEPTION '22 fixture'; END IF;
  original := pg_temp.ledger_1342();
  IF EXISTS (
    WITH saved AS (
      SELECT student,product_id,order_id,kind,starts_at,ends_at FROM lab.grants
    ), observed AS (
      SELECT k.student,p.product_id,p.order_id,p.status,p.starts_at,p.ends_at
      FROM (SELECT DISTINCT student,product_id FROM saved) k
      CROSS JOIN LATERAL lab.periods(k.student,k.product_id,true) p
    )
    (SELECT * FROM saved EXCEPT ALL SELECT * FROM observed)
    UNION ALL
    (SELECT * FROM observed EXCEPT ALL SELECT * FROM saved)
  ) THEN RAISE EXCEPTION '22 unchanged periods differ from grants'; END IF;
  IF pg_temp.ledger_1342() IS DISTINCT FROM original THEN RAISE EXCEPTION '22 changed ledger'; END IF;
END;
$unchanged$;
-- NEXT CASE

-- 23. Both clock changes in one year. 71 elapsed hours plus 49 equal five Cairo days.
-- Selecting the longer clock separately for each pause would add an unearned hour.
DO $two_clocks$
BEGIN
  CALL pg_temp.buy_1342('calendar-year','annual','ay',180000,'2027-01-01 12:00');
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at) VALUES
    ('spring','track','a','2027-04-29 12:00','2027-05-02 12:00'),
    ('autumn','track','a','2027-10-28 12:00','2027-10-30 12:00');
  PERFORM pg_temp.expect_1342('annual','a','calendar-year','timed','2027-01-01 12:00','2028-01-06 12:00');
END;
$two_clocks$;
-- NEXT CASE

-- 24. The second pause starts exactly at the effective end of the first grant.
-- The first grant stops on 6 February. The next starts with a full month on 10 February.
DO $handover$
BEGIN
  CALL pg_temp.buy_1342('next-month','owner','a',20000,'2027-01-05 12:00');
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at) VALUES
    ('extend','track','a','2027-01-10 12:00','2027-01-15 12:00'),
    ('at-end','track','a','2027-02-06 12:00','2027-02-10 12:00');
  PERFORM pg_temp.expect_1342('owner','a','pair','timed','2027-01-01 12:00','2027-02-06 12:00');
  PERFORM pg_temp.expect_1342('owner','a','next-month','timed','2027-02-10 12:00','2027-03-10 12:00');
END;
$handover$;
-- NEXT CASE

-- 25. The original first extension, 24 March to 24 April, promised 744 hours.
-- Its delayed start is 31 March at 10:00 UTC. Adding 744 hours reaches 1 May at 10:00 UTC.
-- Cairo is then UTC+03. The next full calendar month keeps the new 13:00 start.
DO $protected_chain$
BEGIN
  CALL pg_temp.buy_1342('chain-start','chain-owner','a',20000,'2027-02-24 12:00');
  CALL pg_temp.buy_1342('first-add','chain-owner','a',20000,'2027-02-25 12:00');
  CALL pg_temp.buy_1342('second-add','chain-owner','a',20000,'2027-02-26 12:00');
  IF NOT EXISTS (SELECT FROM lab.grants WHERE order_id='first-add' AND student='chain-owner'
                 AND starts_at='2027-03-24 12:00' AND ends_at='2027-04-24 12:00'
                 AND ends_at-starts_at=interval '744 hours')
     THEN RAISE EXCEPTION '25 promised duration fixture'; END IF;
  INSERT INTO lab.windows(id,scope,product_id,starts_at,ends_at)
    VALUES ('march','track','a','2027-03-05 12:00','2027-03-12 12:00');
  PERFORM pg_temp.expect_1342('chain-owner','a','chain-start','timed','2027-02-24 12:00','2027-03-31 12:00');
  PERFORM pg_temp.expect_1342('chain-owner','a','first-add','timed','2027-03-31 12:00','2027-05-01 13:00');
  PERFORM pg_temp.expect_1342('chain-owner','a','second-add','timed','2027-05-01 13:00','2027-06-01 13:00');
END;
$protected_chain$;
