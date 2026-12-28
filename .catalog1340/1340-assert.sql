-- Standalone PostgreSQL 16 checks for the trusted examples loaded by the harness.
-- Each scenario owns its student, order and receipt keys. No other session is required.
DO $checks$
DECLARE
  t constant timestamptz := timestamptz '2027-01-31 00:30 Africa/Cairo';
  expires constant timestamptz := t + interval '10 minutes';
  feb constant timestamptz := timestamptz '2027-02-28 00:30 Africa/Cairo';
  mar constant timestamptz := timestamptz '2027-03-31 00:30 Africa/Cairo';
  q jsonb := lab.example('ab');
  other jsonb;
  x jsonb;
  y jsonb;
  first_line jsonb;
  second_line jsonb;
  changed jsonb;
  stamp timestamptz;
  available timestamptz;
  who text;
  v_order text;
  result text;
  scenario text;
BEGIN
  -- 01. The two-item example preserves the exact 20 percent discount and the line identities.
  IF (q->>'totalMinor')::bigint IS DISTINCT FROM 40000
     OR (q->>'originalMinor')::bigint IS DISTINCT FROM 50000
     OR (q->>'bundleDiscountMinor')::bigint IS DISTINCT FROM 10000
     OR (SELECT sum((j->>'finalMinor')::bigint) FROM jsonb_array_elements(q->'lines') j)
          IS DISTINCT FROM 40000 THEN RAISE EXCEPTION '01 bundle arithmetic'; END IF;
  IF lab.offer('qa-pair','qa-owner',q,t,expires) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '01 offer'; END IF;
  IF (SELECT array_agg(product_id ORDER BY product_id) FROM lab.lines WHERE order_id='qa-pair')
       IS DISTINCT FROM ARRAY['a','b']::text[] THEN RAISE EXCEPTION '01 saved lines'; END IF;

  -- 02. Swap only the price components of the lines. The total and the product IDs stay fixed.
  SELECT j INTO STRICT first_line FROM jsonb_array_elements(q->'lines') j WHERE j->>'productId'='a';
  SELECT j INTO STRICT second_line FROM jsonb_array_elements(q->'lines') j WHERE j->>'productId'='b';
  SELECT jsonb_set(q,'{lines}',jsonb_agg(src.line || (
    SELECT jsonb_object_agg(k,v) FROM jsonb_each(
      CASE src.line->>'productId' WHEN 'a' THEN second_line ELSE first_line END
    ) AS parts(k,v)
    WHERE k IN ('amountMinor','originalMinor','bundleDiscountMinor','couponDiscountMinor','finalMinor','renewalMinor')
  ) ORDER BY src.n))
  INTO changed FROM jsonb_array_elements(q->'lines') WITH ORDINALITY AS src(line,n);
  IF changed IS NULL OR changed=q OR changed->>'totalMinor' IS DISTINCT FROM q->>'totalMinor'
     OR (SELECT sum((j->>'finalMinor')::bigint) FROM jsonb_array_elements(changed->'lines') j)
          IS DISTINCT FROM 40000 THEN RAISE EXCEPTION '02 fixture'; END IF;
  IF lab.offer('qa-quote','qa-price',q,t,expires) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '02 offer'; END IF;
  IF lab.accept('qa-quote','qa-price',changed,t) IS DISTINCT FROM 'stale'
     THEN RAISE EXCEPTION '02 same total repriced'; END IF;
  IF EXISTS (SELECT FROM lab.orders WHERE id='qa-quote' AND state IN ('accepted','active'))
     OR EXISTS (SELECT FROM lab.grants WHERE order_id='qa-quote')
     OR EXISTS (SELECT FROM lab.captures WHERE order_id='qa-quote')
     THEN RAISE EXCEPTION '02 stale side effects'; END IF;

  -- 03. The wrong student cannot accept the offer, settle the order or obtain a grant.
  IF lab.accept('qa-pair','qa-foreign',q,t) IS DISTINCT FROM 'invalid'
     THEN RAISE EXCEPTION '03 foreign acceptance'; END IF;
  IF lab.accept('qa-pair','qa-owner',q,t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '03 owner acceptance'; END IF;
  IF lab.settle('qa-pair','qa-foreign','qa-wrong-owner',40000,'EGP',t,t) IS DISTINCT FROM 'invalid'
     THEN RAISE EXCEPTION '03 foreign settlement'; END IF;
  IF EXISTS (SELECT FROM lab.grants WHERE order_id='qa-pair' OR student='qa-foreign')
     OR EXISTS (SELECT FROM lab.captures WHERE order_id='qa-pair')
     THEN RAISE EXCEPTION '03 premature fulfilment'; END IF;

  -- 04. Only the shared product makes the other order busy. A later balance change makes it stale.
  other := lab.example('bc');
  IF lab.offer('qa-overlap','qa-owner',other,t,expires) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '04 offer'; END IF;
  IF lab.accept('qa-overlap','qa-owner',other,t) IS DISTINCT FROM 'busy'
     THEN RAISE EXCEPTION '04 overlapping product'; END IF;
  IF lab.accept('qa-pair','qa-owner',q,t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '04 accepted replay'; END IF;
  IF lab.settle('qa-pair','qa-owner','qa-pair-ref',40000,'EGP',t,t) IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '04 settle'; END IF;
  IF lab.accept('qa-overlap','qa-owner',other,t+interval '1 second') IS DISTINCT FROM 'stale'
     THEN RAISE EXCEPTION '04 stale balance'; END IF;

  -- 05. The same confirmation after expiry preserves the original two Cairo grants and one capture.
  IF lab.settle('qa-pair','qa-owner','qa-pair-ref',40000,'EGP',t,expires+interval '10 minutes')
       IS DISTINCT FROM 'active' THEN RAISE EXCEPTION '05 receipt replay'; END IF;
  IF (SELECT count(*) FROM lab.captures WHERE order_id='qa-pair')<>1
     OR NOT EXISTS (SELECT FROM lab.captures WHERE order_id='qa-pair' AND receipt='qa-pair-ref')
     OR (SELECT count(*) FROM lab.grants WHERE student='qa-owner')<>2
     OR (SELECT array_agg(product_id ORDER BY product_id) FROM lab.grants
         WHERE order_id='qa-pair' AND student='qa-owner' AND rights_revision=3
           AND kind='timed' AND starts_at=t AND ends_at=feb) IS DISTINCT FROM ARRAY['a','b']::text[]
     OR EXISTS (SELECT FROM lab.reviews WHERE order_id='qa-pair')
     THEN RAISE EXCEPTION '05 replay or Cairo dates'; END IF;

  -- 06. A fresh month extends only a, retaining the original day 31 across February.
  stamp := t + interval '1 day';
  other := lab.example('a');
  IF lab.offer('qa-early','qa-owner',other,stamp,stamp+interval '10 minutes') IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '06 offer'; END IF;
  IF lab.accept('qa-early','qa-owner',other,stamp) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '06 accept'; END IF;
  IF lab.settle('qa-early','qa-owner','qa-early-ref',20000,'EGP',stamp,stamp) IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '06 settle'; END IF;
  IF NOT EXISTS (SELECT FROM lab.grants WHERE order_id='qa-early' AND student='qa-owner'
                 AND product_id='a' AND starts_at=feb AND ends_at=mar AND kind='timed')
     OR (SELECT count(*) FROM lab.grants WHERE order_id='qa-pair' AND starts_at=t AND ends_at=feb)<>2
     OR (SELECT count(*) FROM lab.grants WHERE student='qa-owner')<>3
     THEN RAISE EXCEPTION '06 calendar anchor and independent balance'; END IF;

  -- 07. A later, conflicting receipt never replaces a successful capture or repeats access.
  IF lab.settle('qa-pair','qa-owner','qa-pair-conflict',40000,'EGP',t,stamp)
       IS DISTINCT FROM 'review' THEN RAISE EXCEPTION '07 receipt mismatch'; END IF;
  IF NOT EXISTS (SELECT FROM lab.reviews WHERE order_id='qa-pair')
     OR (SELECT count(*) FROM lab.captures WHERE order_id='qa-pair')<>1
     OR NOT EXISTS (SELECT FROM lab.captures WHERE order_id='qa-pair' AND receipt='qa-pair-ref')
     OR (SELECT count(*) FROM lab.grants WHERE order_id='qa-pair' AND starts_at=t AND ends_at=feb)<>2
     THEN RAISE EXCEPTION '07 preserve paid proof'; END IF;

  -- 08. The offer expires at its exclusive upper bound.
  IF lab.offer('qa-expired','qa-expiry',other,t,expires) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '08 offer'; END IF;
  IF lab.accept('qa-expired','qa-expiry',other,expires) IS DISTINCT FROM 'expired'
     THEN RAISE EXCEPTION '08 expired acceptance'; END IF;
  IF EXISTS (SELECT FROM lab.grants WHERE order_id='qa-expired')
     OR EXISTS (SELECT FROM lab.captures WHERE order_id='qa-expired')
     THEN RAISE EXCEPTION '08 expiry side effects'; END IF;

  -- 09. Amount, currency and payment after expiry independently require recorded review.
  FOREACH scenario IN ARRAY ARRAY['amount','currency','late'] LOOP
    v_order := 'qa-dispute-' || scenario;
    who := 'qa-buyer-' || scenario;
    IF lab.offer(v_order,who,other,t,expires) IS DISTINCT FROM 'offered'
       THEN RAISE EXCEPTION '09 offer %',scenario; END IF;
    IF lab.accept(v_order,who,other,t) IS DISTINCT FROM 'accepted'
       THEN RAISE EXCEPTION '09 accept %',scenario; END IF;
    stamp := CASE WHEN scenario='late' THEN expires+interval '1 second' ELSE t END;
    result := lab.settle(v_order,who,v_order||'-ref',CASE WHEN scenario='amount' THEN 20001 ELSE 20000 END,
                          CASE WHEN scenario='currency' THEN 'USD' ELSE 'EGP' END,stamp,stamp);
    IF result IS DISTINCT FROM 'review' THEN RAISE EXCEPTION '09 review %',scenario; END IF;
    IF NOT EXISTS (SELECT FROM lab.reviews r WHERE r.order_id=v_order)
       OR EXISTS (SELECT FROM lab.captures c WHERE c.order_id=v_order)
       OR EXISTS (SELECT FROM lab.grants g WHERE g.order_id=v_order)
       OR EXISTS (SELECT FROM lab.orders o WHERE o.id=v_order AND o.state='active')
       THEN RAISE EXCEPTION '09 reconciliation %',scenario; END IF;
  END LOOP;

  -- 10. Timely payment, delayed confirmation. Time starts at availability, without losing days.
  stamp := timestamptz '2027-04-13 12:00 Africa/Cairo';
  available := timestamptz '2027-04-15 12:00 Africa/Cairo';
  other := lab.example('bot');
  IF lab.offer('qa-delay','qa-assistant',other,stamp,stamp+interval '10 minutes') IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '10 offer'; END IF;
  IF lab.accept('qa-delay','qa-assistant',other,stamp) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '10 accept'; END IF;
  IF lab.settle('qa-delay','qa-assistant','qa-delay-ref',5000,'EGP',stamp+interval '1 minute',available)
       IS DISTINCT FROM 'active' THEN RAISE EXCEPTION '10 timely payment'; END IF;
  IF NOT EXISTS (SELECT FROM lab.grants WHERE order_id='qa-delay' AND student='qa-assistant'
                 AND product_id='bot' AND kind='timed' AND starts_at=available
                 AND ends_at=timestamptz '2027-05-15 12:00 Africa/Cairo')
     THEN RAISE EXCEPTION '10 availability and Cairo DST'; END IF;

  -- 11. Annual rights use the product ID, not the annual item ID, and clamp leap day.
  stamp := timestamptz '2028-02-29 12:00 Africa/Cairo';
  other := lab.example('ay');
  IF lab.offer('qa-year','qa-annual',other,stamp,stamp+interval '10 minutes') IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '11 offer'; END IF;
  IF lab.accept('qa-year','qa-annual',other,stamp) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '11 accept'; END IF;
  IF lab.settle('qa-year','qa-annual','qa-year-ref',180000,'EGP',stamp,stamp) IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '11 settle'; END IF;
  IF NOT EXISTS (SELECT FROM lab.grants WHERE order_id='qa-year' AND student='qa-annual'
                 AND product_id='a' AND rights_revision=3 AND kind='timed' AND starts_at=stamp
                 AND ends_at=timestamptz '2029-02-28 12:00 Africa/Cairo')
     THEN RAISE EXCEPTION '11 annual leap boundary'; END IF;

  -- 12. Permanent courses have an explicit kind and no end date.
  other := lab.example('xy');
  IF lab.offer('qa-courses','qa-course-owner',other,t,expires) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '12 offer'; END IF;
  IF lab.accept('qa-courses','qa-course-owner',other,t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '12 accept'; END IF;
  IF lab.settle('qa-courses','qa-course-owner','qa-course-ref',25000,'EGP',t,t) IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '12 settle'; END IF;
  IF (SELECT array_agg(product_id ORDER BY product_id) FROM lab.grants
      WHERE order_id='qa-courses' AND student='qa-course-owner' AND kind='permanent'
        AND rights_revision=3 AND starts_at=t AND ends_at IS NULL)
       IS DISTINCT FROM ARRAY['x','y']::text[]
     OR (SELECT count(*) FROM lab.grants WHERE student='qa-course-owner')<>2
     THEN RAISE EXCEPTION '12 explicit permanent rights'; END IF;

  -- 13. A numerically balanced quote cannot mix permanent courses with a monthly track.
  x := lab.example('a');
  y := lab.example('xy');
  changed := x || jsonb_build_object(
    'lines',(x->'lines') || (y->'lines'),
    'originalMinor',(x->>'originalMinor')::bigint + (y->>'originalMinor')::bigint,
    'bundleDiscountMinor',(x->>'bundleDiscountMinor')::bigint + (y->>'bundleDiscountMinor')::bigint,
    'totalMinor',(x->>'totalMinor')::bigint + (y->>'totalMinor')::bigint);
  IF lab.offer('qa-mix','qa-mixed',changed,t,expires) IS DISTINCT FROM 'invalid'
     THEN RAISE EXCEPTION '13 mixed rights'; END IF;
  IF EXISTS (SELECT FROM lab.orders WHERE id='qa-mix')
     OR EXISTS (SELECT FROM lab.lines WHERE order_id='qa-mix')
     THEN RAISE EXCEPTION '13 partial mixed order'; END IF;
END;
$checks$;

-- 14. Reject precisely the second distinct grant of this order, whichever product is written first.
-- The enclosing block removes its own trigger and function. A failure rolls back their creation.
DO $atomic$
DECLARE
  q jsonb := lab.example('ab');
  t constant timestamptz := timestamptz '2027-06-01 12:00 Africa/Cairo';
BEGIN
  IF lab.offer('qa-atomic','qa-rollback',q,t,t+interval '10 minutes') IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '14 offer'; END IF;
  IF lab.accept('qa-atomic','qa-rollback',q,t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '14 accept'; END IF;
  CREATE FUNCTION lab.qa_1336_interrupt_second() RETURNS trigger
  LANGUAGE plpgsql AS $interrupt$
  BEGIN
    IF EXISTS (SELECT FROM lab.grants g WHERE g.order_id=NEW.order_id
               AND g.student=NEW.student AND g.product_id<>NEW.product_id) THEN
      RAISE EXCEPTION USING ERRCODE='P8302', MESSAGE='QA_1336_SECOND_GRANT';
    END IF;
    RETURN NEW;
  END;
  $interrupt$;
  CREATE TRIGGER qa_1336_second BEFORE INSERT ON lab.grants
    FOR EACH ROW WHEN (NEW.order_id='qa-atomic' AND NEW.student='qa-rollback')
    EXECUTE FUNCTION lab.qa_1336_interrupt_second();
  BEGIN
    PERFORM lab.settle('qa-atomic','qa-rollback','qa-atomic-ref',40000,'EGP',t,t);
    RAISE EXCEPTION '14 missing second grant interruption';
  EXCEPTION WHEN SQLSTATE 'P8302' THEN
    IF SQLERRM IS DISTINCT FROM 'QA_1336_SECOND_GRANT' THEN RAISE; END IF;
  END;
  IF NOT EXISTS (SELECT FROM lab.orders WHERE id='qa-atomic' AND student='qa-rollback' AND state='accepted')
     OR (SELECT count(*) FROM lab.lines WHERE order_id='qa-atomic')<>2
     OR EXISTS (SELECT FROM lab.grants WHERE order_id='qa-atomic')
     OR EXISTS (SELECT FROM lab.captures WHERE order_id='qa-atomic' OR receipt='qa-atomic-ref')
     OR EXISTS (SELECT FROM lab.reviews WHERE order_id='qa-atomic')
     THEN RAISE EXCEPTION '14 partial settlement survived rollback'; END IF;
  DROP TRIGGER qa_1336_second ON lab.grants;
  DROP FUNCTION lab.qa_1336_interrupt_second();

  -- 15. The exact same evidence can now settle the entire accepted order once.
  IF lab.settle('qa-atomic','qa-rollback','qa-atomic-ref',40000,'EGP',t,t) IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '15 matching retry'; END IF;
  IF (SELECT count(*) FROM lab.captures WHERE order_id='qa-atomic' AND receipt='qa-atomic-ref')<>1
     OR (SELECT array_agg(product_id ORDER BY product_id) FROM lab.grants
         WHERE order_id='qa-atomic' AND student='qa-rollback') IS DISTINCT FROM ARRAY['a','b']::text[]
     OR NOT EXISTS (SELECT FROM lab.orders WHERE id='qa-atomic' AND state='active')
     THEN RAISE EXCEPTION '15 incomplete retry'; END IF;
END;
$atomic$;

-- Additional checks for the 1338 contract. Only public functions create or change orders.
DO $more$
DECLARE
  t constant timestamptz := timestamptz '2027-01-15 12:00 Africa/Cairo';
  deadline constant timestamptz := t + interval '10 minutes';
  later constant timestamptz := deadline + interval '1 minute';
  q jsonb := lab.example('a');
  y jsonb := lab.example('ay');
BEGIN
  -- 16. Only an identical offered snapshot is reusable, including both timestamps and the owner.
  IF lab.offer('qa-id','qa-bind',q,t,deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '16 issue'; END IF;
  IF lab.offer('qa-id','qa-bind',q,t,deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '16 exact replay'; END IF;
  IF lab.offer('qa-id','qa-impostor',q,t,deadline) IS DISTINCT FROM 'invalid'
     THEN RAISE EXCEPTION '16 changed owner'; END IF;
  IF lab.offer('qa-id','qa-bind',lab.example('b'),t,deadline) IS DISTINCT FROM 'invalid'
     THEN RAISE EXCEPTION '16 changed quote'; END IF;
  IF lab.offer('qa-id','qa-bind',q,t+interval '1 second',deadline) IS DISTINCT FROM 'invalid'
     THEN RAISE EXCEPTION '16 changed start'; END IF;
  IF lab.offer('qa-id','qa-bind',q,t,deadline+interval '1 second') IS DISTINCT FROM 'invalid'
     THEN RAISE EXCEPTION '16 changed expiry'; END IF;
  IF (SELECT count(*) FROM lab.lines WHERE order_id='qa-id')<>1
     OR NOT EXISTS (SELECT FROM lab.orders WHERE id='qa-id' AND student='qa-bind'
                    AND state='offered' AND expires_at=deadline)
     THEN RAISE EXCEPTION '16 mutated snapshot'; END IF;

  -- 17. Acceptance preserves its payment deadline. A future payment time cannot be evidence.
  IF lab.accept('qa-id','qa-bind',q,t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '17 accept original'; END IF;
  IF NOT EXISTS (SELECT FROM lab.orders WHERE id='qa-id' AND state='accepted'
                 AND payment_until=deadline AND expires_at=deadline)
     THEN RAISE EXCEPTION '17 saved deadline'; END IF;
  IF lab.settle('qa-id','qa-bind','qa-impossible',20000,'EGP',t+interval '1 second',t)
       IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION '17 future payment'; END IF;
  IF EXISTS (SELECT FROM lab.captures WHERE order_id='qa-id')
     OR EXISTS (SELECT FROM lab.grants WHERE order_id='qa-id')
     THEN RAISE EXCEPTION '17 impossible payment side effects'; END IF;

  -- 18. An annual item extends the paid monthly balance of the same product, with no gap.
  IF lab.settle('qa-id','qa-bind','qa-month-ref',20000,'EGP',t,t) IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '18 month'; END IF;
  IF lab.cancel('qa-id','qa-bind',t+interval '1 second') IS DISTINCT FROM 'invalid'
     THEN RAISE EXCEPTION '18 cancel paid'; END IF;
  IF lab.offer('qa-same-product','qa-bind',y,later,later+interval '10 minutes') IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '18 year offer'; END IF;
  IF lab.accept('qa-same-product','qa-bind',y,later) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '18 year accept'; END IF;
  IF lab.settle('qa-same-product','qa-bind','qa-year-add',180000,'EGP',later,later) IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '18 year settle'; END IF;
  IF (SELECT count(*) FROM lab.grants WHERE student='qa-bind')<>2
     OR NOT EXISTS (SELECT FROM lab.grants m JOIN lab.grants yr
                    ON yr.student=m.student AND yr.product_id=m.product_id AND yr.starts_at=m.ends_at
                    WHERE m.order_id='qa-id' AND yr.order_id='qa-same-product' AND m.product_id='a'
                      AND m.starts_at=t AND m.ends_at=timestamptz '2027-02-15 12:00 Africa/Cairo'
                      AND yr.ends_at=timestamptz '2028-02-15 12:00 Africa/Cairo')
     THEN RAISE EXCEPTION '18 broken month to year chain'; END IF;

  -- 19. The permanent owner from case 12 cannot be offered those courses a second time.
  IF lab.offer('qa-owned-again','qa-course-owner',lab.example('xy'),
               timestamptz '2027-02-01 12:00 Africa/Cairo',timestamptz '2027-02-01 12:10 Africa/Cairo')
       IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION '19 already permanent'; END IF;
  IF EXISTS (SELECT FROM lab.orders WHERE id='qa-owned-again')
     OR (SELECT count(*) FROM lab.grants WHERE student='qa-course-owner' AND kind='permanent')<>2
     THEN RAISE EXCEPTION '19 permanent ownership changed'; END IF;

  -- 20. An already paid receipt conflicts on payment time alone. Identical conflicts count once.
  FOR i IN 1..2 LOOP
    IF lab.settle('qa-id','qa-bind','qa-month-ref',20000,'EGP',t+interval '1 second',
                  later+i*interval '1 minute') IS DISTINCT FROM 'review'
       THEN RAISE EXCEPTION '20 payment time mismatch'; END IF;
  END LOOP;
  IF (SELECT count(*) FROM lab.reviews WHERE order_id='qa-id')<>1
     OR (SELECT count(*) FROM lab.captures WHERE order_id='qa-id')<>1
     OR (SELECT count(*) FROM lab.grants WHERE student='qa-bind')<>2
     THEN RAISE EXCEPTION '20 duplicate review or altered rights'; END IF;

  -- 21. A payment exactly at the deadline goes to review. It neither grants nor frees the product.
  IF lab.offer('qa-boundary','qa-limit',q,t,deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '21 issue'; END IF;
  IF lab.accept('qa-boundary','qa-limit',q,t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '21 accept'; END IF;
  IF lab.cancel('qa-boundary','qa-limit',deadline) IS DISTINCT FROM 'invalid'
     THEN RAISE EXCEPTION '21 expired cancellation'; END IF;
  IF lab.settle('qa-boundary','qa-limit','qa-edge-ref',20000,'EGP',deadline,later) IS DISTINCT FROM 'review'
     THEN RAISE EXCEPTION '21 end excluded'; END IF;
  IF NOT EXISTS (SELECT FROM lab.reviews WHERE order_id='qa-boundary')
     OR EXISTS (SELECT FROM lab.grants WHERE order_id='qa-boundary')
     OR EXISTS (SELECT FROM lab.captures WHERE order_id='qa-boundary')
     THEN RAISE EXCEPTION '21 review proof'; END IF;
  IF lab.offer('qa-boundary-next','qa-limit',y,later,later+interval '10 minutes') IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '21 next offer'; END IF;
  IF lab.accept('qa-boundary-next','qa-limit',y,later) IS DISTINCT FROM 'busy'
     THEN RAISE EXCEPTION '21 expired review must block'; END IF;

  -- 22. Owner cancellation releases the product. A delayed payment for the cancelled order
  -- blocks further purchases without invalidating the replacement already accepted.
  IF lab.offer('qa-stop','qa-stop-owner',lab.example('ab'),t,deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '22 issue'; END IF;
  IF lab.accept('qa-stop','qa-stop-owner',lab.example('ab'),t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '22 accept'; END IF;
  IF lab.cancel('qa-stop','qa-stop-foreign',t+interval '1 minute') IS DISTINCT FROM 'invalid'
     THEN RAISE EXCEPTION '22 foreign cancellation'; END IF;
  FOR i IN 1..2 LOOP
    IF lab.cancel('qa-stop','qa-stop-owner',t+interval '1 minute') IS DISTINCT FROM 'cancelled'
       THEN RAISE EXCEPTION '22 owner cancellation'; END IF;
  END LOOP;
  IF lab.offer('qa-stop-a','qa-stop-owner',q,t+interval '2 minutes',deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '22 replacement'; END IF;
  IF lab.accept('qa-stop-a','qa-stop-owner',q,t+interval '2 minutes') IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '22 released product'; END IF;
  IF lab.settle('qa-stop','qa-stop-owner','qa-stopped-ref',40000,'EGP',
                t+interval '30 seconds',t+interval '3 minutes') IS DISTINCT FROM 'review'
     THEN RAISE EXCEPTION '22 cancelled payment'; END IF;
  IF NOT EXISTS (SELECT FROM lab.reviews WHERE order_id='qa-stop')
     OR EXISTS (SELECT FROM lab.captures WHERE order_id='qa-stop')
     OR EXISTS (SELECT FROM lab.grants WHERE order_id='qa-stop')
     THEN RAISE EXCEPTION '22 cancelled order side effects'; END IF;
  IF lab.cancel('qa-stop','qa-stop-owner',t+interval '4 minutes') IS DISTINCT FROM 'invalid'
     THEN RAISE EXCEPTION '22 cancellation during review'; END IF;
  IF lab.offer('qa-stop-b','qa-stop-owner',lab.example('b'),t+interval '4 minutes',deadline)
       IS DISTINCT FROM 'offered' THEN RAISE EXCEPTION '22 second product offer'; END IF;
  IF lab.accept('qa-stop-b','qa-stop-owner',lab.example('b'),t+interval '4 minutes') IS DISTINCT FROM 'busy'
     THEN RAISE EXCEPTION '22 cancelled review must block b'; END IF;
  IF lab.settle('qa-stop-a','qa-stop-owner','qa-replacement-a',20000,'EGP',
                t+interval '5 minutes',t+interval '5 minutes') IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '22 independent accepted replacement'; END IF;
  IF (SELECT count(*) FROM lab.grants WHERE student='qa-stop-owner')<>1
     OR NOT EXISTS (SELECT FROM lab.grants WHERE order_id='qa-stop-a' AND product_id='a')
     THEN RAISE EXCEPTION '22 wrong replacement grant'; END IF;
END;
$more$;

-- Each coupon branch starts with its own single place and rolls back its own fixture.
-- 23. No transfer. A timely payment reported after expiry retains its reserved place.
BEGIN ISOLATION LEVEL READ COMMITTED;
INSERT INTO lab.coupons(id,capacity) VALUES ('half',1);
DO $retained$
DECLARE
  t constant timestamptz := timestamptz '2027-03-15 12:00 Africa/Cairo';
  deadline constant timestamptz := t + interval '10 minutes';
  later constant timestamptz := deadline + interval '1 minute';
  q jsonb := lab.example('half');
BEGIN
  IF q->'coupon'->>'id' IS DISTINCT FROM 'half'
     OR (q->>'totalMinor')::bigint IS DISTINCT FROM 10000
     THEN RAISE EXCEPTION '23 fixture'; END IF;
  IF lab.offer('qa-stay','qa-student-stay',q,t,deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '23 issue'; END IF;
  IF lab.accept('qa-stay','qa-student-stay',q,t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '23 reserve'; END IF;
  IF lab.settle('qa-stay','qa-student-stay','qa-stay-ref',10000,'EGP',
                deadline-interval '1 second',later) IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '23 late notice without transfer'; END IF;
  IF NOT EXISTS (SELECT FROM lab.grants WHERE order_id='qa-stay' AND product_id='a' AND starts_at=later)
     OR NOT EXISTS (SELECT FROM lab.captures WHERE order_id='qa-stay' AND receipt='qa-stay-ref')
     OR EXISTS (SELECT FROM lab.reviews WHERE order_id='qa-stay')
     THEN RAISE EXCEPTION '23 retained place'; END IF;
END;
$retained$;
ROLLBACK;

-- 24. Cancellation by the new holder cannot return the transferred place to the old receipt.
BEGIN ISOLATION LEVEL READ COMMITTED;
INSERT INTO lab.coupons(id,capacity) VALUES ('half',1);
DO $cancelled$
DECLARE
  t constant timestamptz := timestamptz '2027-03-15 12:00 Africa/Cairo';
  deadline constant timestamptz := t + interval '10 minutes';
  other_start constant timestamptz := deadline + interval '1 minute';
  other_end constant timestamptz := other_start + interval '10 minutes';
  q jsonb := lab.example('half');
BEGIN
  IF lab.offer('qa-old','qa-first',q,t,deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '24 old offer'; END IF;
  IF lab.accept('qa-old','qa-first',q,t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '24 old reserve'; END IF;
  IF lab.offer('qa-new','qa-second',q,other_start,other_end) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '24 new offer'; END IF;
  IF lab.accept('qa-new','qa-second',q,other_start) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '24 transfer expired place'; END IF;
  IF NOT EXISTS (SELECT FROM lab.orders WHERE id='qa-old' AND student='qa-first'
                 AND state='accepted' AND payment_until=deadline)
     THEN RAISE EXCEPTION '24 another student order changed'; END IF;
  FOR i IN 1..2 LOOP
    IF lab.cancel('qa-new','qa-second',other_start+interval '1 minute') IS DISTINCT FROM 'cancelled'
       THEN RAISE EXCEPTION '24 new holder cancellation'; END IF;
  END LOOP;
  FOR i IN 1..2 LOOP
    IF lab.settle('qa-old','qa-first','qa-old-ref',10000,'EGP',deadline-interval '1 second',
                  other_start+(i+1)*interval '1 minute') IS DISTINCT FROM 'review'
       THEN RAISE EXCEPTION '24 transfer erased by delayed notice'; END IF;
  END LOOP;
  IF (SELECT count(*) FROM lab.reviews WHERE order_id='qa-old')<>1
     OR EXISTS (SELECT FROM lab.grants WHERE order_id='qa-old')
     OR EXISTS (SELECT FROM lab.captures WHERE order_id='qa-old')
     THEN RAISE EXCEPTION '24 duplicate review or old grant'; END IF;
  IF EXISTS (SELECT FROM lab.captures WHERE order_id='qa-new')
     OR EXISTS (SELECT FROM lab.grants WHERE order_id='qa-new')
     THEN RAISE EXCEPTION '24 cancellation granted access'; END IF;
  IF lab.offer('qa-next','qa-third',q,other_start+interval '4 minutes',other_end)
       IS DISTINCT FROM 'offered' THEN RAISE EXCEPTION '24 next offer'; END IF;
  IF lab.accept('qa-next','qa-third',q,other_start+interval '4 minutes')
       IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION '24 place not released'; END IF;
END;
$cancelled$;
ROLLBACK;

-- 25. Transfer without cancellation. The new holder can pay despite the original review.
BEGIN ISOLATION LEVEL READ COMMITTED;
INSERT INTO lab.coupons(id,capacity) VALUES ('half',1);
DO $paid$
DECLARE
  t constant timestamptz := timestamptz '2027-03-15 12:00 Africa/Cairo';
  deadline constant timestamptz := t + interval '10 minutes';
  other_start constant timestamptz := deadline + interval '1 minute';
  other_end constant timestamptz := other_start + interval '10 minutes';
  q jsonb := lab.example('half');
BEGIN
  IF lab.offer('qa-old','qa-first',q,t,deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '25 old offer'; END IF;
  IF lab.accept('qa-old','qa-first',q,t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '25 old reserve'; END IF;
  IF lab.offer('qa-new','qa-second',q,other_start,other_end) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '25 new offer'; END IF;
  IF lab.accept('qa-new','qa-second',q,other_start) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '25 transfer expired place'; END IF;
  IF NOT EXISTS (SELECT FROM lab.orders WHERE id='qa-old' AND student='qa-first'
                 AND state='accepted' AND payment_until=deadline)
     THEN RAISE EXCEPTION '25 another student order changed'; END IF;
  FOR i IN 1..2 LOOP
    IF lab.settle('qa-old','qa-first','qa-old-ref',10000,'EGP',deadline-interval '1 second',
                  other_start+(i+1)*interval '1 minute') IS DISTINCT FROM 'review'
       THEN RAISE EXCEPTION '25 transfer erased by delayed notice'; END IF;
  END LOOP;
  IF (SELECT count(*) FROM lab.reviews WHERE order_id='qa-old')<>1
     OR EXISTS (SELECT FROM lab.grants WHERE order_id='qa-old')
     OR EXISTS (SELECT FROM lab.captures WHERE order_id='qa-old')
     THEN RAISE EXCEPTION '25 duplicate review or old grant'; END IF;
  IF lab.settle('qa-new','qa-second','qa-new-ref',10000,'EGP',other_start+interval '4 minutes',
                other_start+interval '4 minutes') IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '25 new holder payment'; END IF;
  IF (SELECT count(*) FROM lab.grants WHERE order_id='qa-new' AND student='qa-second'
      AND product_id='a' AND kind='timed')<>1
     OR (SELECT count(*) FROM lab.captures WHERE order_id='qa-new' AND receipt='qa-new-ref')<>1
     OR EXISTS (SELECT FROM lab.reviews WHERE order_id='qa-new')
     OR EXISTS (SELECT FROM lab.grants WHERE student='qa-first')
     THEN RAISE EXCEPTION '25 transfer settlement evidence'; END IF;
  IF lab.offer('qa-next','qa-third',q,other_end,other_end+interval '10 minutes') IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '25 next offer'; END IF;
  IF lab.accept('qa-next','qa-third',q,other_end) IS DISTINCT FROM 'unavailable'
     THEN RAISE EXCEPTION '25 paid place was reused'; END IF;
END;
$paid$;
ROLLBACK;

-- 26. A low-numbered gap cannot bypass a cut to one, before or after payment of slot two.
BEGIN ISOLATION LEVEL READ COMMITTED;
INSERT INTO lab.coupons(id,capacity) VALUES ('half',3);
DO $case26$
DECLARE
  q jsonb := lab.example('half');
  t constant timestamptz := timestamptz '2027-03-15 12:00 Africa/Cairo';
  deadline constant timestamptz := t + interval '10 minutes';
  later constant timestamptz := deadline + interval '1 minute';
BEGIN
  FOR i IN 1..2 LOOP
    IF lab.offer('slot-'||i,'holder-'||i,q,t,deadline) IS DISTINCT FROM 'offered'
       THEN RAISE EXCEPTION '26 issue %',i; END IF;
    IF lab.accept('slot-'||i,'holder-'||i,q,t) IS DISTINCT FROM 'accepted'
       THEN RAISE EXCEPTION '26 reserve %',i; END IF;
    IF NOT EXISTS (SELECT FROM lab.held_slots WHERE coupon_id='half' AND order_id='slot-'||i
                   AND student='holder-'||i AND slot_no=i AND generation=1)
       THEN RAISE EXCEPTION '26 initial place %',i; END IF;
  END LOOP;
  IF lab.cancel('slot-1','holder-1',t+interval '1 minute') IS DISTINCT FROM 'cancelled'
     THEN RAISE EXCEPTION '26 make gap'; END IF;
  UPDATE lab.coupons SET capacity=1 WHERE id='half';
  IF lab.accept('slot-2','holder-2',q,t+interval '2 minutes') IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '26 accepted replay above new limit'; END IF;
  IF lab.offer('extra','seeker',q,t+interval '2 minutes',deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '26 extra offer'; END IF;
  IF lab.accept('extra','seeker',q,t+interval '2 minutes') IS DISTINCT FROM 'unavailable'
     THEN RAISE EXCEPTION '26 gap bypass while reserved'; END IF;
  IF (SELECT count(*) FROM lab.held_slots WHERE coupon_id='half')<>1
     OR NOT EXISTS (SELECT FROM lab.held_slots WHERE order_id='slot-2' AND slot_no=2 AND generation=1)
     THEN RAISE EXCEPTION '26 changed original reservation'; END IF;
  IF lab.settle('slot-2','holder-2','high-ref',10000,'EGP',t+interval '3 minutes',
                t+interval '3 minutes') IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '26 high slot payment'; END IF;
  IF lab.offer('extra-paid','seeker-paid',q,later,later+interval '5 minutes') IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '26 post-payment offer'; END IF;
  IF lab.accept('extra-paid','seeker-paid',q,later) IS DISTINCT FROM 'unavailable'
     THEN RAISE EXCEPTION '26 gap bypass after payment'; END IF;
  IF (SELECT count(*) FROM lab.held_slots WHERE coupon_id='half')<>1
     OR NOT EXISTS (SELECT FROM lab.held_slots WHERE order_id='slot-2' AND slot_no=2 AND generation=1)
     OR NOT EXISTS (SELECT FROM lab.captures WHERE order_id='slot-2' AND receipt='high-ref')
     OR NOT EXISTS (SELECT FROM lab.grants WHERE order_id='slot-2' AND student='holder-2' AND product_id='a')
     OR EXISTS (SELECT FROM lab.coupon_slots WHERE order_id IN ('extra','extra-paid'))
     OR EXISTS (SELECT FROM lab.reviews WHERE order_id='slot-2')
     THEN RAISE EXCEPTION '26 paid place or excess claim'; END IF;
END;
$case26$;
ROLLBACK;

-- 27. A cut to zero protects an accepted place, including a timely receipt reported late.
BEGIN ISOLATION LEVEL READ COMMITTED;
INSERT INTO lab.coupons(id,capacity) VALUES ('half',1);
DO $case27$
DECLARE
  q jsonb := lab.example('half');
  t constant timestamptz := timestamptz '2027-03-15 12:00 Africa/Cairo';
  deadline constant timestamptz := t + interval '10 minutes';
  later constant timestamptz := deadline + interval '1 minute';
BEGIN
  IF lab.offer('slot-1','holder-1',q,t,deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '27 issue'; END IF;
  IF lab.accept('slot-1','holder-1',q,t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '27 reserve'; END IF;
  UPDATE lab.coupons SET capacity=0 WHERE id='half';
  IF lab.accept('slot-1','holder-1',q,t+interval '1 minute') IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '27 replay after zero'; END IF;
  IF lab.offer('extra','seeker',q,later,later+interval '5 minutes') IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '27 extra offer'; END IF;
  IF lab.accept('extra','seeker',q,later) IS DISTINCT FROM 'unavailable'
     THEN RAISE EXCEPTION '27 transfer above zero capacity'; END IF;
  IF lab.settle('slot-1','holder-1','zero-ref',10000,'EGP',deadline-interval '1 second',later)
       IS DISTINCT FROM 'active' THEN RAISE EXCEPTION '27 protected payment'; END IF;
  IF lab.accept('slot-1','holder-1',q,later) IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '27 active replay'; END IF;
  IF (SELECT count(*) FROM lab.held_slots WHERE coupon_id='half')<>1
     OR NOT EXISTS (SELECT FROM lab.held_slots WHERE order_id='slot-1' AND student='holder-1')
     OR EXISTS (SELECT FROM lab.coupon_slots WHERE order_id='extra')
     OR NOT EXISTS (SELECT FROM lab.captures WHERE order_id='slot-1' AND receipt='zero-ref')
     OR NOT EXISTS (SELECT FROM lab.grants WHERE order_id='slot-1' AND starts_at=later)
     OR EXISTS (SELECT FROM lab.reviews WHERE order_id='slot-1')
     THEN RAISE EXCEPTION '27 zero cap revoked or reassigned a place'; END IF;
END;
$case27$;
ROLLBACK;

-- 28. A disputed place stays reserved beyond expiry while the other place remains usable.
BEGIN ISOLATION LEVEL READ COMMITTED;
INSERT INTO lab.coupons(id,capacity) VALUES ('half',2);
DO $case28$
DECLARE
  q jsonb := lab.example('half');
  t constant timestamptz := timestamptz '2027-03-15 12:00 Africa/Cairo';
  deadline constant timestamptz := t + interval '10 minutes';
  later constant timestamptz := deadline + interval '1 minute';
BEGIN
  IF lab.offer('slot-1','holder-1',q,t,deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '28 issue'; END IF;
  IF lab.accept('slot-1','holder-1',q,t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '28 reserve'; END IF;
  IF lab.settle('slot-1','holder-1','mismatch-ref',9999,'EGP',t,t) IS DISTINCT FROM 'review'
     THEN RAISE EXCEPTION '28 expected review'; END IF;
  IF lab.offer('other','holder-2',q,later,later+interval '5 minutes') IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '28 second offer'; END IF;
  IF lab.accept('other','holder-2',q,later) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '28 unused place was blocked'; END IF;
  IF lab.offer('extra','seeker',q,later,later+interval '5 minutes') IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '28 extra offer'; END IF;
  IF lab.accept('extra','seeker',q,later) IS DISTINCT FROM 'unavailable'
     THEN RAISE EXCEPTION '28 transferred disputed place'; END IF;
  IF lab.settle('other','holder-2','clear-ref',10000,'EGP',later,later) IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '28 unrelated payment blocked'; END IF;
  IF (SELECT count(DISTINCT slot_no) FROM lab.held_slots WHERE coupon_id='half')<>2
     OR NOT EXISTS (SELECT FROM lab.held_slots WHERE order_id='slot-1' AND student='holder-1')
     OR NOT EXISTS (SELECT FROM lab.held_slots WHERE order_id='other' AND student='holder-2')
     OR NOT EXISTS (SELECT FROM lab.reviews WHERE order_id='slot-1')
     OR EXISTS (SELECT FROM lab.captures WHERE order_id IN ('slot-1','extra'))
     OR EXISTS (SELECT FROM lab.grants WHERE order_id IN ('slot-1','extra'))
     OR NOT EXISTS (SELECT FROM lab.grants WHERE order_id='other' AND student='holder-2')
     THEN RAISE EXCEPTION '28 disputed and independent claims'; END IF;
END;
$case28$;
ROLLBACK;

-- 29. The same holder can reserve an expired place again without reviving the old order.
BEGIN ISOLATION LEVEL READ COMMITTED;
INSERT INTO lab.coupons(id,capacity) VALUES ('half',1);
DO $case29$
DECLARE
  q jsonb := lab.example('half');
  t constant timestamptz := timestamptz '2027-03-15 12:00 Africa/Cairo';
  deadline constant timestamptz := t + interval '10 minutes';
  later constant timestamptz := deadline + interval '1 minute';
BEGIN
  IF lab.offer('slot-1','holder-1',q,t,deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '29 issue'; END IF;
  IF lab.accept('slot-1','holder-1',q,t) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '29 reserve'; END IF;
  IF lab.offer('renewed','holder-1',q,later,later+interval '5 minutes') IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '29 replacement offer'; END IF;
  IF lab.accept('renewed','holder-1',q,later) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '29 same person reservation'; END IF;
  IF NOT EXISTS (SELECT FROM lab.orders WHERE id='slot-1' AND state='expired')
     OR NOT EXISTS (SELECT FROM lab.coupon_slots old_slot
                    JOIN lab.held_slots current_slot USING (coupon_id,student,slot_no)
                    WHERE old_slot.order_id='slot-1' AND current_slot.order_id='renewed'
                      AND current_slot.generation>old_slot.generation)
     OR (SELECT count(*) FROM lab.held_slots WHERE coupon_id='half')<>1
     THEN RAISE EXCEPTION '29 lost generation history'; END IF;
  IF lab.settle('slot-1','holder-1','first-ref',10000,'EGP',deadline-interval '1 second',
                later+interval '1 minute') IS DISTINCT FROM 'review'
     THEN RAISE EXCEPTION '29 first order revived'; END IF;
  IF lab.settle('renewed','holder-1','second-ref',10000,'EGP',later+interval '2 minutes',
                later+interval '2 minutes') IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '29 replacement payment'; END IF;
  IF NOT EXISTS (SELECT FROM lab.reviews WHERE order_id='slot-1')
     OR EXISTS (SELECT FROM lab.captures WHERE order_id='slot-1')
     OR EXISTS (SELECT FROM lab.grants WHERE order_id='slot-1')
     OR NOT EXISTS (SELECT FROM lab.captures WHERE order_id='renewed' AND receipt='second-ref')
     OR (SELECT count(*) FROM lab.grants WHERE student='holder-1')<>1
     OR NOT EXISTS (SELECT FROM lab.grants WHERE student='holder-1' AND order_id='renewed')
     OR NOT EXISTS (SELECT FROM lab.held_slots WHERE student='holder-1' AND order_id='renewed')
     THEN RAISE EXCEPTION '29 replacement evidence'; END IF;
END;
$case29$;
ROLLBACK;

-- 30. The middle gap is reused at a higher generation and a fourth active claim is refused.
BEGIN ISOLATION LEVEL READ COMMITTED;
INSERT INTO lab.coupons(id,capacity) VALUES ('half',3);
DO $case30$
DECLARE
  q jsonb := lab.example('half');
  t constant timestamptz := timestamptz '2027-03-15 12:00 Africa/Cairo';
  deadline constant timestamptz := t + interval '10 minutes';
  later constant timestamptz := deadline + interval '1 minute';
BEGIN
  FOR i IN 1..3 LOOP
    IF lab.offer('slot-'||i,'holder-'||i,q,t,deadline) IS DISTINCT FROM 'offered'
       THEN RAISE EXCEPTION '30 issue %',i; END IF;
    IF lab.accept('slot-'||i,'holder-'||i,q,t) IS DISTINCT FROM 'accepted'
       THEN RAISE EXCEPTION '30 reserve %',i; END IF;
    IF NOT EXISTS (SELECT FROM lab.held_slots WHERE coupon_id='half' AND order_id='slot-'||i
                   AND student='holder-'||i AND slot_no=i AND generation=1)
       THEN RAISE EXCEPTION '30 initial place %',i; END IF;
  END LOOP;
  IF lab.cancel('slot-2','holder-2',t+interval '1 minute') IS DISTINCT FROM 'cancelled'
     THEN RAISE EXCEPTION '30 cancel middle'; END IF;
  IF lab.offer('middle','holder-4',q,t+interval '2 minutes',deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '30 middle offer'; END IF;
  IF lab.accept('middle','holder-4',q,t+interval '2 minutes') IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '30 fill gap'; END IF;
  IF lab.offer('extra','seeker',q,t+interval '3 minutes',deadline) IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '30 extra offer'; END IF;
  IF lab.accept('extra','seeker',q,t+interval '3 minutes') IS DISTINCT FROM 'unavailable'
     THEN RAISE EXCEPTION '30 excess reservation'; END IF;
  IF (SELECT count(*) FROM lab.held_slots WHERE coupon_id='half')<>3
     OR (SELECT count(*) FROM lab.held_slots WHERE order_id IN ('slot-1','slot-3') AND generation=1)<>2
     OR NOT EXISTS (SELECT FROM lab.coupon_slots WHERE order_id='slot-2' AND slot_no=2 AND generation=1)
     OR NOT EXISTS (SELECT FROM lab.held_slots WHERE order_id='middle' AND slot_no=2 AND generation>1)
     OR EXISTS (SELECT FROM lab.held_slots WHERE order_id IN ('slot-2','extra'))
     THEN RAISE EXCEPTION '30 gap history or occupancy'; END IF;
END;
$case30$;
ROLLBACK;

-- 31. An expired high place can transfer at capacity one without allocating the lower gap.
BEGIN ISOLATION LEVEL READ COMMITTED;
INSERT INTO lab.coupons(id,capacity) VALUES ('half',2);
DO $case31$
DECLARE
  q jsonb := lab.example('half');
  t constant timestamptz := timestamptz '2027-03-15 12:00 Africa/Cairo';
  deadline constant timestamptz := t + interval '10 minutes';
  later constant timestamptz := deadline + interval '1 minute';
BEGIN
  FOR i IN 1..2 LOOP
    IF lab.offer('slot-'||i,'holder-'||i,q,t,deadline) IS DISTINCT FROM 'offered'
       THEN RAISE EXCEPTION '31 issue %',i; END IF;
    IF lab.accept('slot-'||i,'holder-'||i,q,t) IS DISTINCT FROM 'accepted'
       THEN RAISE EXCEPTION '31 reserve %',i; END IF;
    IF NOT EXISTS (SELECT FROM lab.held_slots WHERE coupon_id='half' AND order_id='slot-'||i
                   AND student='holder-'||i AND slot_no=i AND generation=1)
       THEN RAISE EXCEPTION '31 initial place %',i; END IF;
  END LOOP;
  IF lab.cancel('slot-1','holder-1',t+interval '1 minute') IS DISTINCT FROM 'cancelled'
     THEN RAISE EXCEPTION '31 make low gap'; END IF;
  UPDATE lab.coupons SET capacity=1 WHERE id='half';
  IF lab.offer('high-next','successor',q,later,later+interval '5 minutes') IS DISTINCT FROM 'offered'
     THEN RAISE EXCEPTION '31 successor offer'; END IF;
  IF lab.accept('high-next','successor',q,later) IS DISTINCT FROM 'accepted'
     THEN RAISE EXCEPTION '31 transfer at capacity'; END IF;
  IF (SELECT count(*) FROM lab.held_slots WHERE coupon_id='half')<>1
     OR NOT EXISTS (SELECT FROM lab.held_slots WHERE order_id='high-next' AND slot_no=2 AND generation>1)
     OR NOT EXISTS (SELECT FROM lab.coupon_slots WHERE order_id='slot-2' AND slot_no=2 AND generation=1)
     THEN RAISE EXCEPTION '31 gap used instead of transfer'; END IF;
  IF lab.settle('slot-2','holder-2','late-high-ref',10000,'EGP',deadline-interval '1 second',
                later+interval '1 minute') IS DISTINCT FROM 'review'
     THEN RAISE EXCEPTION '31 original high place reclaimed'; END IF;
  IF lab.settle('high-next','successor','successor-ref',10000,'EGP',later+interval '2 minutes',
                later+interval '2 minutes') IS DISTINCT FROM 'active'
     THEN RAISE EXCEPTION '31 successor payment above capacity index'; END IF;
  IF (SELECT count(*) FROM lab.held_slots WHERE coupon_id='half')<>1
     OR NOT EXISTS (SELECT FROM lab.reviews WHERE order_id='slot-2')
     OR EXISTS (SELECT FROM lab.captures WHERE order_id='slot-2')
     OR EXISTS (SELECT FROM lab.grants WHERE order_id='slot-2')
     OR NOT EXISTS (SELECT FROM lab.grants WHERE order_id='high-next' AND student='successor')
     THEN RAISE EXCEPTION '31 transfer outcome'; END IF;
END;
$case31$;
ROLLBACK;

SELECT 'SQL_CASES_OK';
