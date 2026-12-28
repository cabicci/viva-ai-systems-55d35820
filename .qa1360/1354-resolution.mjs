// Offline lab. Import after the original settlement suite and 1354-races.
import assert from 'node:assert/strict'
import {
  query, lit, at, readScalar, setTime, later, child, revoke, lesson, expectOffer,
  approve, transact, blocked, firstAttempt, beginPayment, saveNotice, applyNotice,
  orderState, receiptSnapshot, grants, count
} from './1354-month.mjs'

const originalClock = readScalar('at_time from lab.test_clock where id')
const operator = 'operator-1354'
const reason = 'isolated-evidence-check'
const feb = '2027-02-10 12:00+02'
const mar = '2027-03-10 12:00+02'
let passed = 0
const pass = label => console.log('RESOLUTION1354_OK', ++passed, label)
const open = id => readScalar('lab.open_review(' + lit(id) + ')')
const blockedCharge = id => readScalar('lab.charge_unresolved(' + lit(id) + ')')
const excess = () => {
  const value = readScalar("lab.reconciliation_report('operator-1354')->>'excess'")
  assert(/^[0-9]+$/.test(value))
  return Number(value)
}

// Count attempts with a paid source record and no matching grant. The
// report is aggregate, so also tie each change to the original source row.
function ungranted() {
  const report = JSON.parse(readScalar("lab.reconciliation_report('operator-1354')"))
  assert.equal(report.status, 'read')
  assert(Number.isSafeInteger(report.ungranted) && report.ungranted >= 0)
  return report.ungranted
}

function stillUngranted(id, attempt, amount, baseline) {
  assert.equal(ungranted(), baseline + 1)
  assert.equal(readScalar(`count(*) from lab.source_payments s
    join lab.attempts a on a.attempt_id=s.attempt_id and a.receipt=s.receipt
    where a.order_id=${lit(id)} and a.attempt_id=${lit(attempt)}
      and s.status='paid' and s.amount=${amount} and s.currency='EGP'
      and s.occurred_at=${at(later)}`), '1')
  noCharge(id)
}

function evidence(id, status, receipt) {
  const rows = JSON.parse(readScalar(`coalesce(jsonb_agg(jsonb_build_object(
    'key',evidence_key,'snapshot',snapshot)), '[]'::jsonb)
    from lab.review_evidence where order_id=${lit(id)} and status=${lit(status)}
    ${receipt ? 'and receipt=' + lit(receipt) : ''}`))
  assert.equal(rows.length, 1)
  return rows[0]
}

function resolveSql(item, reference) {
  const args = [item.key, item.snapshot, operator, reference, reason]
  return 'lab.resolve_evidence(' + args.map(lit).join(',') + ')'
}

function resolved(item, reference) {
  assert.equal(readScalar(`count(*) from lab.review_resolutions
    where evidence_key=${lit(item.key)} and snapshot=${lit(item.snapshot)}
      and actor=${lit(operator)} and reference=${lit(reference)}
      and reason=${lit(reason)} and resolved_at=${at(later)}`), '1')
}

function close(item, reference) {
  assert.equal(readScalar(resolveSql(item, reference)), 't')
  resolved(item, reference)
}

function noCharge(id) {
  assert.equal(count('captures', id), 0)
  assert.equal(grants(id), 0)
}

function activate(owner, id) {
  const attempt = firstAttempt(owner, id, id + '-start')
  saveNotice(id + '-paid', attempt, later)
  applyNotice(id + '-paid')
  assert.equal(orderState(owner, id), 'active')
  assert.equal(count('attempts', id), 1)
  assert.equal(count('captures', id), 1)
  assert.equal(grants(id), 1)
  return attempt
}

function dispute(id, attempt, tag, receipt) {
  const options = receipt ? { receipt } : { status: 'failed' }
  saveNotice(id + tag, attempt, later, options)
  applyNotice(id + tag, 'review')
  return evidence(id, receipt ? 'paid' : 'failed', receipt)
}

// A single legacy review row can correspond to multiple distinct incoming proofs.
async function evidenceIdentity() {
  const id = 'resolution1354-proof'
  const next = id + '-next'
  await expectOffer(id, id, { a: id })
  await approve(id, id)
  const attempt = activate(id, id)
  const snapshot = receiptSnapshot(id)
  await expectOffer(id, next, { a: id })
  const first = dispute(id, attempt, '-failure')
  assert.equal(open(id), 't')
  await approve(id, next, 'busy')
  const bad = { ...first, snapshot: first.snapshot === '0'.repeat(64) ? '1'.repeat(64) : '0'.repeat(64) }
  assert.equal(readScalar(resolveSql(bad, id + '-bad')), 'f')
  assert.equal(open(id), 't')
  close(first, id + '-resolution-a')
  close(first, id + '-resolution-a')
  assert.equal(open(id), 'f')
  assert.equal(blockedCharge(id), 'f')
  const repeated = dispute(id, attempt, '-repeat')
  assert.deepEqual(repeated, first)
  assert.equal(open(id), 'f')
  assert.equal(blockedCharge(id), 'f')
  assert.equal(count('review_evidence', id), 1)

  const second = dispute(id, attempt, '-mismatch-a', id + '-other-a')
  assert.equal(open(id), 't')
  const third = dispute(id, attempt, '-mismatch-b', id + '-other-b')
  assert.equal(new Set([first.key, second.key, third.key]).size, 3)
  assert.equal(count('reviews', id), 1)
  assert.equal(count('review_evidence', id), 3)
  close(second, id + '-resolution-b')
  assert.equal(open(id), 't')
  await approve(id, next, 'busy')
  assert.equal(count('attempts', next), 0)
  assert.equal(lesson(id, null, 'adult', later), 'adult-only')
  close(third, id + '-resolution-c')
  await approve(id, next)
  assert.equal(orderState(id, next), 'pay')
  const fourth = dispute(id, attempt, '-mismatch-c', id + '-other-c')
  assert.equal(open(id), 't')
  assert.deepEqual(beginPayment(id, next, next + '-denied'),
    { attempt_id: null, state: 'unavailable', created: false })
  assert.equal(count('attempts', next), 0)
  noCharge(next)
  close(fourth, id + '-resolution-d')
  assert.equal(receiptSnapshot(id), snapshot)
  assert.equal(count('reviews', id), 1)
  assert.equal(count('review_evidence', id), 4)
  activate(id, next)
  assert.equal(receiptSnapshot(id), snapshot)
  assert.equal(lesson(id, null, 'adult', feb), 'adult-only')
  pass('resolution-is-scoped-to-the-exact-evidence')
}

// A review decision never moves money. This driver records only synthetic
// provider confirmations after the full amount received is reserved for return.
async function verifiedReturn(id, attempt, amount, next, baseline) {
  const row = JSON.parse(readScalar(`jsonb_build_object('id',s.source_id,
    'receipt',s.receipt,'snapshot',lab.payment_snapshot(s.source_id))
    from lab.source_payments s join lab.attempts a using(attempt_id,receipt)
    where s.attempt_id=${lit(attempt)} and a.order_id=${lit(id)}
      and s.status='paid' and s.amount=${amount} and s.currency='EGP'`))
  assert(Number.isSafeInteger(row.id) && row.id > 0 && row.snapshot)
  const ref = id + '-refund'
  const decide = (action,reference=ref) => readScalar(`lab.decide_payment(${row.id},
    ${lit(row.snapshot)},${lit(operator)},${lit(reference)},${lit(reason)},${lit(action)})`)
  const refund = (key,minor,ccy='EGP',verified=true,receipt=row.receipt) => readScalar(
    `lab.fixture_refund(${lit(ref)},${lit(id+key)},${lit(receipt)},${minor},${lit(ccy)},
      ${at(later)},${verified},'fake','merchant1','isolated')`)
  const held = async () => {
    assert.equal(open(id),'f')
    assert.equal(blockedCharge(id),'t')
    assert.equal(orderState(id,id),'review')
    assert.equal(readScalar('lab.payment_hold('+lit(id)+')'),'t')
    assert.deepEqual(beginPayment(id,id,id+'-denied-again'),
      { attempt_id:null,state:'review',created:false })
    await approve(id,next,'busy')
    noCharge(next)
    assert.equal(count('attempts',next),0)
    stillUngranted(id,attempt,amount,baseline)
  }
  await held()
  if (amount === 10000) {
    // Make every slot occupied. The other live owner already used their slot.
    const outsider = id + '-outside'
    const cap = readScalar("capacity from lab.coupons where id='half'")
    assert.equal(cap,'50')
    query("update lab.coupons set capacity=(select count(*) from lab.uses where coupon_id='half') where id='half';")
    try {
      await expectOffer(outsider, outsider, {a:outsider},'HALF')
      await approve(outsider,outsider,'unavailable')
      assert.equal(readScalar(`lab.holds_coupon(${lit(id)},${lit(id)},'half')`),'t')
      assert.equal(count('uses',outsider),0)
    } finally { query("update lab.coupons set capacity=50 where id='half';") }
  } else {
    // A short payment cannot create a grant for the original, higher price.
    assert.equal(decide('grant',id+'-too-little'),'f')
  }
  const waived = id + '-waived'
  await expectOffer(id,waived,{a:id},'GIFT')
  await approve(id,waived,'busy')
  assert.equal(count('uses',waived),0)
  noCharge(waived)
  assert.equal(decide('reserve_refund'),'t')
  assert.equal(decide('reserve_refund'),'t')
  assert.equal(decide('grant',id+'-after-reservation'),'f')
  assert.equal(refund('-unverified',amount,'EGP',false),'f')
  assert.equal(refund('-wrong',amount,'USD'),'f')
  assert.equal(refund('-foreign',amount,'EGP',true,id+'-other'),'f')
  assert.equal(refund('-over',amount+1),'f')
  await held()
  assert.equal(refund('-partial',amount-1),'t')
  assert.equal(refund('-partial',amount-1),'t')
  assert.equal(refund('-partial',1),'f')
  assert.equal(refund('-overflow',2),'f')
  await held()
  assert.equal(refund('-rest',1),'t')
  assert.equal(refund('-rest',1),'t')
  assert.equal(refund('-again',1),'f')
  assert.equal(blockedCharge(id),'f')
  assert.equal(readScalar('lab.payment_hold('+lit(id)+')'),'f')
  assert.equal(ungranted(),baseline)
  assert.equal(count('attempts',id),1)
  assert.equal(count('payment_decisions',id),1)
  noCharge(id)
  console.log('RETURN_COMPLETE_OK',amount)
}

// A decision to close the conflict does not prove the payer has their money back.
async function retiredOrder() {
  const id = 'resolution1354-retired'
  const next = id + '-next'
  await expectOffer(id, id, { a: id }, 'HALF')
  await approve(id, id)
  const attempt = firstAttempt(id, id, id + '-start')
  saveNotice(id + '-failed', attempt, later, { status: 'failed' })
  applyNotice(id + '-failed', 'failed')
  assert.equal(orderState(id, id), 'pay')
  const baseline = ungranted()
  saveNotice(id + '-late', attempt, later)
  applyNotice(id + '-late', 'review')
  stillUngranted(id, attempt, 10000, baseline)
  await expectOffer(id, next, { a: id }, 'HALF')
  await approve(id, next, 'busy')
  const snapshot = receiptSnapshot(id)
  close(evidence(id, 'paid'), id + '-resolution')
  stillUngranted(id, attempt, 10000, baseline)
  assert.equal(receiptSnapshot(id), snapshot)
  assert.equal(open(id), 'f')
  await verifiedReturn(id, attempt, 10000, next, baseline)
  assert.equal(blockedCharge(id), 'f')
  assert.equal(readScalar(`payment_until>${at(later)} from lab.orders where id=${lit(id)}`), 't')
  assert.equal(orderState(id, id), 'expired')
  assert.deepEqual(beginPayment(id, id, id + '-again'),
    { attempt_id: null, state: 'expired', created: false })
  await approve(id, id, 'expired')
  await approve(id, next)
  assert.equal(readScalar(`a.slot_no=b.slot_no and a.generation+1=b.generation
    from lab.coupon_slots a join lab.held_slots b using(coupon_id,student)
    where a.order_id=${lit(id)} and b.order_id=${lit(next)}`), 't')
  assert.equal(count('uses', id), 0)
  assert.equal(count('reviews', id), 1)
  assert.equal(count('attempts', id), 1)
  noCharge(id)
  activate(id, next)
  assert.equal(readScalar('amount from lab.captures where order_id=' + lit(next)), '10000')
  assert.equal(ungranted(), baseline)
  noCharge(id)
  assert.deepEqual(beginPayment(id, id, id + '-after'),
    { attempt_id: null, state: 'expired', created: false })
  noCharge(id)
  pass('old-order-stays-closed-fresh-order-keeps-one-coupon')
}

async function retainedExcess() {
  const id = 'resolution1354-excess'
  await expectOffer(id, id, { a: id })
  await approve(id, id)
  const earlier = firstAttempt(id, id, id + '-first')
  saveNotice(id + '-decline', earlier, later, { status: 'failed' })
  applyNotice(id + '-decline', 'failed')
  const winner = firstAttempt(id, id, id + '-second')
  saveNotice(id + '-paid', winner, later)
  applyNotice(id + '-paid')
  const before = receiptSnapshot(id)
  const baseline = excess()
  saveNotice(id + '-late', earlier, later)
  applyNotice(id + '-late', 'review')
  const item = evidence(id, 'paid')
  assert.equal(excess(), baseline + 1)
  assert.equal(readScalar(`count(*) from lab.review_evidence e join lab.captures c using(order_id)
    join lab.attempts a on a.order_id=c.order_id and a.receipt=c.receipt
    where e.order_id=${lit(id)} and e.status='paid' and e.receipt<>c.receipt
      and e.attempt_id=${lit(earlier)} and a.attempt_id=${lit(winner)}`), '1')
  close(item, id + '-resolution')
  assert.equal(open(id), 'f')
  assert.equal(excess(), baseline + 1)
  assert.equal(count('captures', id), 1)
  assert.equal(grants(id), 1)
  assert.equal(receiptSnapshot(id), before)
  assert.equal(lesson(id, null, 'adult', later), 'adult-only')
  pass('extra-payment-survives-lifting-the-review-hold')
}

async function family(id, samePayer = false) {
  const payer = id + '-payer'
  const guardian = id + '-guardian'
  const kid = id + '-child'
  const next = id + '-renew'
  child(payer, kid)
  child(guardian, kid)
  await expectOffer(payer, id, { b: kid })
  await approve(payer, id)
  const attempt = activate(payer, id)
  const snapshot = receiptSnapshot(id)
  const item = dispute(id, attempt, '-conflict')
  assert.equal(open(id), 't')
  assert.equal(lesson(guardian, kid, 'junior', later), 'child-only')
  await expectOffer(samePayer ? payer : guardian, next, { b: kid })
  return { payer, guardian, kid, next, item, snapshot }
}

async function withdrawn() {
  const id = 'resolution1354-withdrawn'
  const { payer, guardian, kid, next, item, snapshot } = await family(id, true)
  query(revoke(payer, kid))
  close(item, id + '-resolution')
  assert.equal(blockedCharge(id), 'f')
  await approve(payer, next, 'stale')
  assert.deepEqual(beginPayment(payer, id, id + '-old-again'),
    { attempt_id: null, state: 'active', created: false })
  assert.equal(count('attempts', id), 1)
  assert.equal(count('attempts', next), 0)
  noCharge(next)
  assert.equal(lesson(payer, kid, 'junior', later), '')
  assert.equal(lesson(guardian, kid, 'junior', later), 'child-only')
  assert.equal(receiptSnapshot(id), snapshot)
  pass('lifting-hold-does-not-restore-a-withdrawn-link')
}

async function resolveVsRenew(resolveFirst) {
  const id = resolveFirst ? 'resolution1354-resolve-first' : 'resolution1354-renew-first'
  const { payer, guardian, kid, next, item, snapshot } = await family(id)
  const reference = id + '-resolution'
  const resolve = s => s.one('select ' + resolveSql(item, reference) + ';')
  const renew = s => transact(s, guardian, next)
  if (resolveFirst) {
    await blocked(id, async s => assert.equal(await resolve(s), 't'), renew, 'accepted')
  } else {
    await blocked(id, async s => assert.equal(await renew(s), 'busy'), resolve, 't')
    assert.equal(orderState(guardian, next), 'offered')
    assert.equal(count('attempts', next), 0)
    noCharge(next)
    await approve(guardian, next)
  }
  resolved(item, reference)
  assert.equal(blockedCharge(id), 'f')
  assert.equal(orderState(guardian, next), 'pay')
  assert.equal(orderState(payer, next), '')
  assert.equal(lesson(payer, kid, 'junior', later), 'child-only')
  assert.equal(receiptSnapshot(id), snapshot)
  activate(guardian, next)
  assert.equal(receiptSnapshot(id), snapshot)
  const periods = `lab.periods(${lit(kid)},'b',true)`
  assert.equal(readScalar(`count(*)=2 and bool_and(status='timed' and case order_id
    when ${lit(id)} then starts_at=${at(later)} and ends_at=${at(feb)}
    when ${lit(next)} then starts_at=${at(feb)} and ends_at=${at(mar)}
    else false end) from ${periods}`), 't')
  assert.equal(lesson(guardian, kid, 'junior', feb), 'child-only')
  assert.equal(lesson(guardian, kid, 'junior', mar), '')
  pass(id)
}

// A second receipt can be hidden behind the first review's legacy key.
// Resolution can release future orders but must not change settlement proof.
async function collidingReceipts() {
  for (const resolvedFirst of [false, true]) {
    const id = resolvedFirst ? 'resolution1354-collision-closed' : 'resolution1354-collision-open'
    await expectOffer(id, id, { a: id })
    await approve(id, id)
    const first = firstAttempt(id, id, id + '-first')
    saveNotice(id + '-decline', first, later, { status: 'failed' })
    applyNotice(id + '-decline', 'failed')
    const second = firstAttempt(id, id, id + '-second')
    const original = readScalar('receipt from lab.attempts where attempt_id=' + lit(first))
    const other = id + '-other'
    const qualifying = dispute(id, first, '-late', original)
    const mismatch = dispute(id, first, '-different', other)
    assert.notEqual(qualifying.key, mismatch.key)
    assert.equal(count('reviews', id), 1)
    assert.equal(count('review_evidence', id), 2)
    assert.equal(readScalar(`count(*)=2 and count(distinct d.receipt)=2
      and bool_and(d.received_at=r.received_at and d.received_at>=a.started_at)
      from lab.review_evidence d join lab.reviews r on r.order_id=d.order_id
        and (r.amount,r.currency,r.paid_at)=(d.amount,d.currency,d.occurred_at)
      join lab.attempts a on a.order_id=d.order_id
      where d.order_id=${lit(id)} and d.attempt_id=${lit(first)}
        and d.status='paid' and r.receipt=${lit(original)} and r.reason='attempt_conflict'
        and a.attempt_id=${lit(second)} and a.state='pending'
        and d.reason=case when d.receipt=r.receipt then 'attempt_conflict' else 'attempt_receipt' end`), 't')
    if (resolvedFirst) {
      close(qualifying, id + '-resolve-a')
      close(mismatch, id + '-resolve-b')
    }
    assert.equal(open(id), resolvedFirst ? 'f' : 't')
    assert.equal(blockedCharge(id), 't')
    saveNotice(id + '-settle', second, later)
    applyNotice(id + '-settle', 'review')
    assert.equal(readScalar(`count(*) from lab.review_evidence
      where order_id=${lit(id)} and attempt_id=${lit(second)} and reason='unresolved'`), '1')
    assert.equal(count('review_evidence', id), 3)
    assert.equal(orderState(id, id), 'review')
    assert.deepEqual(beginPayment(id, id, id + '-third'),
      { attempt_id: null, state: 'review', created: false })
    assert.equal(count('attempts', id), 2)
    noCharge(id)
    assert.equal(lesson(id, null, 'adult', later), '')
  }
  pass('distinct-receipts-cannot-share-a-settlement-exception')
}

async function mismatchedFirstPayment() {
  const id = 'resolution1354-first-mismatch'
  const next = id + '-next'
  await expectOffer(id, id, { a: id })
  await approve(id, id)
  const attempt = firstAttempt(id, id, id + '-first')
  const baseline = ungranted()
  saveNotice(id + '-short', attempt, later, { amount: 19999 })
  applyNotice(id + '-short', 'review')
  assert.equal(readScalar(`count(*) from lab.attempts a join lab.orders o on o.id=a.order_id
    join lab.review_evidence d on d.attempt_id=a.attempt_id and d.order_id=o.id
    where a.attempt_id=${lit(attempt)} and a.state='review' and a.amount=20000
      and o.id=${lit(id)} and o.state='accepted' and o.total_minor=20000
      and d.reason='amount_or_currency' and d.amount=19999 and d.status='paid'`), '1')
  assert.equal(orderState(id, id), 'review')
  stillUngranted(id, attempt, 19999, baseline)
  await expectOffer(id, next, { a: id })
  await approve(id, next, 'busy')
  const before = receiptSnapshot(id)
  close(evidence(id, 'paid'), id + '-resolution')
  assert.equal(receiptSnapshot(id), before)
  await verifiedReturn(id, attempt, 19999, next, baseline)
  assert.equal(blockedCharge(id), 'f')
  assert.equal(orderState(id, id), 'expired')
  assert.equal(readScalar('state from lab.attempts where attempt_id=' + lit(attempt)), 'review')
  assert.deepEqual(beginPayment(id, id, id + '-forbidden'),
    { attempt_id: null, state: 'expired', created: false })
  assert.equal(count('attempts', id), 1)
  assert.equal(ungranted(), baseline)
  noCharge(id)
  await approve(id, next)
  assert.equal(orderState(id, next), 'pay')
  assert.equal(count('attempts', next), 0)
  noCharge(next)
  assert.equal(ungranted(), baseline)
  noCharge(id)
  assert.equal(lesson(id, null, 'adult', later), '')
  pass('initial-mismatched-payment-remains-ungranted')
}

try {
  setTime(later)
  await evidenceIdentity()
  await retiredOrder()
  await retainedExcess()
  await withdrawn()
  await resolveVsRenew(true)
  await resolveVsRenew(false)
  await collidingReceipts()
  await mismatchedFirstPayment()
  assert.equal(passed, 8)
} finally {
  setTime(originalClock)
}
assert.equal(readScalar('at_time from lab.test_clock where id'), originalClock)
console.log('RESOLUTION1354_FINISHED', passed)
