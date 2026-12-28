// Offline driver. Import once after 1354-resolution.mjs in the same process.
// The source and the message are independent inputs, committed separately.
import assert from 'node:assert/strict'
import {
  query, lit, at, readScalar, setTime, later, expectOffer, approve, child,
  firstAttempt, beginPayment, orderState, applyNotice, lesson, grants, count, receiptSnapshot
} from './1354-month.mjs'

const clock = 'at_time from lab.test_clock where id'
const initial = readScalar(clock)
const operator = 'operator-1354'
const half = '2027-01-10 12:00:00.500+02'
const one = '2027-01-10 12:01+02'
const two = '2027-01-10 12:02+02'
const three = '2027-01-10 12:03+02'
const five = '2027-01-10 12:05+02'
const delayed = '2027-01-10 12:21+02'
let passed = 0
const pass = name => console.log('SOURCE1354_OK', ++passed, name)
const yes = sql => assert.equal(readScalar(sql), 't')
const report = () => {
  const row = JSON.parse(readScalar("lab.reconciliation_report('operator-1354')"))
  assert.equal(row.status, 'read')
  assert.deepEqual(Object.keys(row).sort(),
    ['excess', 'review', 'status', 'ungranted', 'unknown', 'unmatched', 'waiting'])
  for (const [key, n] of Object.entries(row)) if (key !== 'status') {
    assert(Number.isSafeInteger(n) && n >= 0 && n <= row.unmatched)
  }
  return row
}

async function sale(tag, time = later, owner, kid) {
  const id = 'source1354-' + tag
  const payer = owner ?? id
  setTime(time)
  if (kid) child(payer, kid)
  await expectOffer(payer, id, kid ? { b: kid } : { a: payer })
  await approve(payer, id)
  const attempt = firstAttempt(payer, id, id + '-init')
  const bind = ' from lab.attempts a where a.attempt_id=' + lit(attempt)
  const event = suffix => id + '-' + suffix
  return {
    id, payer, attempt, event,
    ledger(when, unit = 'exact', status = 'paid') {
      yes(`lab.record_source(a.attempt_id,a.receipt,${lit(status)},a.amount,a.currency,
        ${at(when)},${lit(unit)})` + bind)
    },
    notice(suffix, sent, status = 'paid', expected = 'saved') {
      const sql = `lab.save_event(${lit(event(suffix))},a.attempt_id,a.receipt,${lit(status)},
        a.amount,a.currency,${at(sent)},true,'fake','merchant1','isolated')`
      assert.equal(readScalar(sql + bind), expected)
    },
    apply(suffix, expected = 'active') { applyNotice(event(suffix), expected) },
    empty() {
      assert.equal(count('captures', id), 0)
      assert.equal(grants(id), 0)
    },
    active(time) {
      assert.equal(orderState(payer, id), 'active')
      assert.equal(count('captures', id), 1)
      assert.equal(grants(id), 1)
      assert.equal(count('review_evidence', id), 0)
      assert.equal(lesson(payer, null, 'adult', time), 'adult-only')
    }
  }
}

function resolve(s, status, actor = operator, reference = 'source-review', reason = 'matched') {
  return readScalar(`lab.resolve_evidence(evidence_key,snapshot,${lit(actor)},${lit(reference)},${lit(reason)})
    from lab.review_evidence where order_id=${lit(s.id)} and status=${lit(status)}
    order by occurred_at limit 1`)
}

async function twoDeliveries() {
  const s = await sale('two-messages')
  s.ledger(later)
  setTime(three)
  s.notice('first', one)
  s.notice('second', two)
  s.notice('first', three, 'paid', 'duplicate')
  s.apply('second')
  const paid = receiptSnapshot(s.id)
  s.apply('first')
  assert.equal(receiptSnapshot(s.id), paid)
  s.active(three)
  yes(`count(*)=2 and count(distinct e.source_id)=1 and count(distinct e.sent_at)=2
    and min(e.sent_at)=${at(one)} and max(e.sent_at)=${at(two)}
    and bool_and(e.received_at=${at(three)} and e.occurred_at=${at(later)} and e.outcome='active')
    from lab.events e where attempt_id=${lit(s.attempt)}`)
  pass('message-time-is-not-record-time')
}

async function missingTime() {
  const s = await sale('no-time')
  setTime(one)
  s.notice('incoming', later)
  s.apply('incoming', 'waiting')
  setTime(delayed)
  assert.equal(orderState(s.payer, s.id), 'pending')
  assert.equal(beginPayment(s.payer, s.id, 'source-no-time-retry').created, false)
  yes(`exists(select from lab.waiting_notices where event_id=${lit(s.event('incoming'))})
    and not exists(select from lab.events where attempt_id=${lit(s.attempt)})`)
  s.empty()
  s.ledger(later)
  s.apply('incoming')
  s.active(delayed)
  yes(`e.sent_at=${at(later)} and e.received_at=${at(one)} and e.saved_xid<>e.applied_xid
    and e.occurred_at=c.paid_at and c.paid_at=${at(later)} and g.starts_at=${at(delayed)}
    from lab.events e join lab.captures c using(receipt) join lab.grants g using(order_id)
    where e.event_id=${lit(s.event('incoming'))}`)
  pass('unknown-source-time-waits-then-opens-at-availability')
}

async function differentRecords() {
  const s = await sale('conflicting-times')
  setTime(three)
  const before = report()
  s.ledger(one)
  s.notice('one', two)
  s.ledger(two)
  s.notice('two', two)
  s.apply('one', 'review')
  assert.equal(resolve(s, 'paid'), 'f')
  s.apply('two', 'review')
  s.empty()
  assert.equal(count('review_evidence', s.id), 2)
  const after = report()
  assert.equal(after.review, before.review + 1)
  assert.equal(after.unmatched, before.unmatched + 1)
  yes(`count(distinct occurred_at)=2 and count(distinct evidence_key)=2
       from lab.review_evidence where order_id=${lit(s.id)}`)
  pass('two-source-times-two-proofs-one-attempt')
}

async function secondPrecision() {
  const s = await sale('seconds', half)
  s.ledger(later, 'second')
  s.notice('success', half)
  s.apply('success')
  s.active(half)
  yes(`a.started_at=${at(half)} and o.accepted_at=a.started_at and c.paid_at=${at(later)}
    and c.paid_at<a.started_at and p.status='timed' and p.starts_at=o.activated_at
    from lab.orders o join lab.attempts a on a.order_id=o.id
    join lab.captures c on c.order_id=o.id
    cross join lateral lab.periods(o.student,'a',true) p
    where o.id=${lit(s.id)} and p.order_id=o.id`)
  pass('verified-whole-second-reaches-lesson-and-commit')
}

async function tooEarly() {
  for (const [unit,stamp] of [['exact',later], ['second','2027-01-10 11:59:59+02']]) {
    const s = await sale('before-' + unit, half)
    s.ledger(stamp, unit)
    s.notice('early', half)
    s.apply('early', 'review')
    s.empty()
    yes(`reason='payment_time' from lab.review_evidence where order_id=${lit(s.id)}`)
  }
  pass('no-implicit-rounding-or-previous-second')
}

async function failedSecond() {
  const s = await sale('decline', half)
  s.ledger(later, 'second', 'failed')
  s.notice('failure', half, 'failed')
  s.apply('failure', 'failed')
  assert.equal(orderState(s.payer, s.id), 'pay')
  s.empty()
  pass('verified-failure-precision-without-grant')
}

async function preciseDeadline() {
  const lastSecond = '2027-01-10 12:20:00+02'
  const edge = '2027-01-10 12:20:00.500+02'
  for (const [label, paid, unit, outcome] of [
    ['inside',lastSecond,'second','active'], ['edge',edge,'exact','review']
  ]) {
    const s = await sale('cutoff-' + label, half)
    yes(`payment_until=${at(edge)} from lab.orders where id=${lit(s.id)}`)
    setTime(delayed)
    s.ledger(paid, unit)
    s.notice('result', delayed)
    s.apply('result', outcome)
    if (outcome === 'active') s.active(delayed)
    else {
      s.empty()
      yes(`reason='payment_time' from lab.review_evidence where order_id=${lit(s.id)}`)
    }
  }
  pass('exclusive-deadline-keeps-its-fraction')
}

async function ledgerOnly() {
  const s = await sale('ledger-only')
  const before = report()
  s.ledger(later)
  s.ledger(later)
  const after = report()
  assert.equal(after.unmatched, before.unmatched + 1)
  assert.equal(after.ungranted, before.ungranted + 1)
  assert.deepEqual(report(), after)
  yes('not exists(select from lab.events where attempt_id=' + lit(s.attempt) + ')')
  s.empty()
  assert.equal(beginPayment(s.payer, s.id, 'source-ledger-retry').created, false)
  s.notice('arrived', later)
  s.apply('arrived')
  s.active(later)
  assert.deepEqual(report(), before)
  pass('source-without-notification-reported-never-auto-granted')
}

function unknownAndUnavailable() {
  const before = report()
  const save = (id, authorized) => readScalar(`lab.save_event(${lit(id)},'no-source-attempt',
    'source-unmatched-reference','paid',20000,'EGP',${at(later)},${authorized},'fake','merchant1','isolated')`)
  assert.equal(save('source-untrusted', false), 'ignored')
  assert.deepEqual(report(), before)
  assert.equal(save('source-orphan-a', true), 'unmatched')
  assert.equal(save('source-orphan-b', true), 'unmatched')
  const after = report()
  assert.equal(after.unknown, before.unknown + 1)
  assert.equal(after.unmatched, before.unmatched + 1)
  yes("lab.reconciliation_report('not-an-operator') is null")
  try {
    query('update lab.source_health set available=false where id;')
    assert.deepEqual(JSON.parse(readScalar("lab.reconciliation_report('operator-1354')")),
      { status: 'failed' })
  } finally {
    query('update lab.source_health set available=true where id;')
  }
  assert.deepEqual(report(), after)
  pass('anonymous-count-deduplicates-and-fails-closed')
}

async function movingEvidence() {
  const s = await sale('movement')
  s.ledger(later)
  s.notice('primary', later)
  s.ledger(later, 'exact', 'failed')
  s.notice('primary', later, 'failed', 'conflict')
  assert.equal(count('review_evidence', s.id), 1)
  assert.equal(resolve(s, 'failed'), 'f')
  s.apply('primary', 'review')
  s.empty()
  // An additional message without a source time blocks resolution even
  // after the earlier event finished. Then wait for the actual source time.
  const waiting = s.event('waiting')
  const extra = 'source-movement-extra'
  assert.equal(readScalar(`lab.save_event(${lit(waiting)},${lit(s.attempt)},${lit(extra)},
    'paid',20000,'EGP',${at(later)},true,'fake','merchant1','isolated')`), 'saved')
  s.apply('waiting', 'waiting')
  assert.equal(resolve(s, 'failed'), 'f')
  yes(`lab.record_source(${lit(s.attempt)},${lit(extra)},'paid',20000,'EGP',${at(five)})`)
  s.apply('waiting', 'waiting')
  assert.equal(resolve(s, 'failed'), 'f')
  setTime(five)
  s.apply('waiting', 'review')
  assert.equal(resolve(s, 'failed', 'not-an-operator'), 'f')
  assert.equal(resolve(s, 'failed', operator, ' '), 'f')
  assert.equal(resolve(s, 'failed', operator, 'valid-reference', ' '), 'f')
  assert.equal(resolve(s, 'failed'), 't')
  assert.equal(resolve(s, 'failed', operator, 'another-reference'), 'f')
  yes(`lab.open_review(${lit(s.id)})`)
  s.empty()
  pass('pending-unapplied-and-future-evidence-cannot-be-resolved')
}

async function selfDecision() {
  for (const [tag,owner,kid] of [
    ['self-payer',operator,null], ['self-beneficiary','source1354-guardian',operator]
  ]) {
    const s = await sale(tag, later, owner, kid)
    s.ledger(later)
    s.notice('settle', later)
    s.apply('settle')
    const prior = receiptSnapshot(s.id)
    s.ledger(later, 'exact', 'failed')
    s.notice('contradiction', later, 'failed')
    s.apply('contradiction', 'review')
    assert.equal(resolve(s, 'failed', operator, s.id + '-self'), 'f')
    yes(`lab.open_review(${lit(s.id)})`)
    assert.equal(receiptSnapshot(s.id), prior)
  }
  pass('operator-cannot-resolve-own-order-or-own-benefit')
}

async function overdueAttempt() {
  setTime(delayed)
  const before = report()
  const s = await sale('overdue')
  setTime(delayed)
  const after = report()
  assert.equal(after.waiting, before.waiting + 1)
  assert.equal(after.unmatched, before.unmatched + 1)
  assert.equal(orderState(s.payer, s.id), 'pending')
  assert.equal(count('attempts', s.id), 1)
  s.empty()
  // A confirmed message cannot manufacture a source payment of the same amount.
  yes(`lab.record_source(a.attempt_id,a.receipt,'paid',19999,a.currency,${at(later)})
    from lab.attempts a where a.attempt_id=${lit(s.attempt)}`)
  s.notice('different', delayed)
  s.apply('different', 'review')
  yes(`reason='source_mismatch' from lab.review_evidence where order_id=${lit(s.id)}`)
  s.empty()
  pass('overdue-unresolved-and-source-mismatch')
}

async function immutableResolution() {
  const a = await sale('ticket-a')
  const b = await sale('ticket-b')
  for (const s of [a, b]) {
    s.ledger(later)
    s.notice('paid', later)
    s.apply('paid')
    s.ledger(later, 'exact', 'failed')
    s.notice('conflict', later, 'failed')
    s.apply('conflict', 'review')
  }
  const ref = 'source1354-exclusive-ref'
  const decision = () => readScalar(`to_jsonb(r)::text from lab.review_resolutions r
    where reference=${lit(ref)}`)
  assert.equal(resolve(a, 'failed', operator, ref), 't')
  const original = decision()
  assert.equal(resolve(a, 'failed', operator, ref), 't')
  assert.equal(resolve(b, 'failed', operator, ref), 'f')
  yes(`lab.open_review(${lit(b.id)}) and not lab.open_review(${lit(a.id)})`)
  yes(`count(*)=1 from lab.review_resolutions where reference=${lit(ref)}`)
  query(`do $guard$
    begin
      begin
        update lab.review_resolutions set reason='changed' where reference=${lit(ref)};
        raise exception 'UPDATE_WAS_NOT_REJECTED';
      exception when sqlstate 'P0001' then
        if sqlerrm <> 'IMMUTABLE_EVIDENCE' then raise; end if;
      end;
      begin
        delete from lab.review_resolutions where reference=${lit(ref)};
        raise exception 'DELETE_WAS_NOT_REJECTED';
      exception when sqlstate 'P0001' then
        if sqlerrm <> 'IMMUTABLE_EVIDENCE' then raise; end if;
      end;
    end;
  $guard$;`)
  assert.equal(decision(), original)
  assert.equal(resolve(b, 'failed', operator, 'source1354-exclusive-b'), 't')
  assert.equal(decision(), original)
  pass('resolution-reference-is-unique-idempotent-and-immutable')
}

async function crossOrderReceipt(ownerFirst) {
  const tag = ownerFirst ? 'activated-first' : 'conflict-first'
  const a = await sale(tag + '-a')
  const b = await sale(tag + '-b')
  const activate = s => {
    s.ledger(later)
    s.notice('own', later)
    s.apply('own')
    s.active(later)
  }
  activate(a)
  if (ownerFirst) activate(b)
  const before = report()
  const prior = [receiptSnapshot(a.id), receiptSnapshot(b.id)]
  const receipt = readScalar(`receipt from lab.attempts where attempt_id=${lit(b.attempt)}`)
  yes(`lab.record_source(${lit(a.attempt)},${lit(receipt)},'paid',20000,'EGP',${at(later)})`)
  assert.equal(readScalar(`lab.save_event(${lit(a.event('misrouted'))},${lit(a.attempt)},
    ${lit(receipt)},'paid',20000,'EGP',${at(later)},true,'fake','merchant1','isolated')`), 'saved')
  a.apply('misrouted', 'review')
  yes(`reason='attempt_receipt' and receipt=${lit(receipt)} from lab.review_evidence
    where order_id=${lit(a.id)} and attempt_id=${lit(a.attempt)}`)
  const wrong = report()
  assert.equal(wrong.review, before.review + 1)
  assert.equal(wrong.unmatched, before.unmatched + 1)
  assert.equal(wrong.excess, before.excess)
  if (ownerFirst) assert.equal(wrong.ungranted, before.ungranted)
  assert.equal(resolve(a, 'paid', operator, a.id + '-resolved'), 't')
  if (ownerFirst) {
    assert.deepEqual(report(), before)
  } else {
    // The store still sees the conflicting receipt after the first decision.
    b.ledger(later)
    b.notice('own', later)
    b.apply('own', 'review')
    b.empty()
    yes(`reason='unresolved' and receipt=${lit(receipt)} from lab.review_evidence
      where order_id=${lit(b.id)} and attempt_id=${lit(b.attempt)}`)
    const held = report()
    assert.equal(held.review, before.review + 1)
    assert.equal(held.excess, before.excess)
    assert.equal(held.ungranted, before.ungranted + 1)
    assert.equal(held.unmatched, before.unmatched + 1)
    assert.equal(resolve(b, 'paid', operator, b.id + '-resolved'), 't')
    assert.deepEqual(report(), { ...held, review: before.review })
    const fresh = b.id + '-next'
    yes(`lab.payment_hold(${lit(b.id)}) and not lab.payment_hold(${lit(a.id)})`)
    await expectOffer(b.payer, fresh, { a: b.payer })
    await approve(b.payer, fresh, 'busy')
    assert.equal(count('attempts', fresh), 0)
    assert.equal(orderState(b.payer, b.id), 'review')
  }
  assert.deepEqual([receiptSnapshot(a.id), receiptSnapshot(b.id)], prior)
  assert.equal(readScalar(`count(*) from lab.captures where receipt=${lit(receipt)}`),
    ownerFirst ? '1' : '0')
  pass('same-receipt-on-two-orders-' + tag)
}

async function bothTimesBeforeDelivery() {
  const s = await sale('two-records-first')
  const next = s.id + '-renew'
  setTime(three)
  const before = report()
  const closeAt = (when, ref) => readScalar(`lab.resolve_evidence(evidence_key,snapshot,
    ${lit(operator)},${lit(ref)},'matched') from lab.review_evidence
    where order_id=${lit(s.id)} and occurred_at=${at(when)}`)
  s.ledger(one)
  s.ledger(two)
  s.notice('arrival', three)
  s.apply('arrival', 'review')
  s.notice('arrival', three, 'paid', 'duplicate')
  yes(`count(*)=1 and min(occurred_at)=${at(one)} from lab.undelivered_source
    where attempt_id=${lit(s.attempt)}`)
  assert.equal(closeAt(two, s.id + '-later'), 'f')
  s.empty()

  s.notice('lookup', three)
  assert.equal(closeAt(two, s.id + '-later'), 'f')
  s.apply('lookup', 'review')
  for (const key of ['arrival', 'lookup']) s.notice(key, three, 'paid', 'duplicate')
  yes(`count(*)=2 and count(distinct source_id)=2 and bool_and(outcome='review')
    and bool_and(occurred_at=case event_id when ${lit(s.event('arrival'))} then ${at(two)}
      when ${lit(s.event('lookup'))} then ${at(one)} end)
    from lab.events where attempt_id=${lit(s.attempt)}`)
  yes(`not exists(select from lab.event_conflicts where attempt_id=${lit(s.attempt)})
    and not exists(select from lab.moving_attempts where attempt_id=${lit(s.attempt)})`)
  assert.equal(count('review_evidence', s.id), 2)
  assert.equal(closeAt(two, s.id + '-later'), 't')
  yes(`lab.charge_unresolved(${lit(s.id)})`)
  await expectOffer(s.payer, next, { a: s.payer })
  await approve(s.payer, next, 'busy')
  assert.equal(closeAt(one, s.id + '-earlier'), 't')
  yes(`lab.charge_unresolved(${lit(s.id)}) and not lab.open_review(${lit(s.id)})
    and lab.payment_hold(${lit(s.id)})`)
  yes(`count(*)=2 from lab.review_resolutions r join lab.review_evidence e using(evidence_key,snapshot)
    where e.order_id=${lit(s.id)}`)
  await approve(s.payer, next, 'busy')
  assert.equal(orderState(s.payer, next), 'offered')
  assert.equal(orderState(s.payer, s.id), 'review')
  assert.equal(beginPayment(s.payer,next,next+'-denied').created,false)
  assert.equal(count('attempts', next), 0)
  assert.equal(count('captures', next), 0)
  assert.equal(grants(next), 0)
  s.empty()
  assert.equal(lesson(s.payer, null, 'adult', three), '')
  assert.deepEqual(report(), { ...before, ungranted: before.ungranted + 1, unmatched: before.unmatched + 1 })
  pass('both-source-times-precede-delivery-and-resolve-separately')
}

try {
  await twoDeliveries()
  await missingTime()
  await differentRecords()
  await secondPrecision()
  await tooEarly()
  await failedSecond()
  await preciseDeadline()
  await ledgerOnly()
  unknownAndUnavailable()
  await movingEvidence()
  await selfDecision()
  await overdueAttempt()
  await immutableResolution()
  await crossOrderReceipt(true)
  await crossOrderReceipt(false)
  await bothTimesBeforeDelivery()
  assert.equal(passed, 16)
} finally {
  setTime(initial)
}
assert.equal(readScalar(clock), initial)
console.log('SOURCE1354_FINISHED', passed)
