// Run after the source checks in the same isolated fixture. Every decision
// below starts with a real lab attempt, two notices and a reviewed payment.
import assert from 'node:assert/strict'
import {
  query, readScalar, lit, at, child, revoke, jan, later, setTime, expectOffer, approve,
  firstAttempt, beginPayment, paid, saveNotice, applyNotice, orderState, receiptSnapshot,
  count, grants, lesson, blocked, session, transact, jsonValue
} from './1354-month.mjs'

const originalClock = readScalar('at_time from lab.test_clock where id')
const actor = 'operator-1354'
const decisionTime = '2027-01-10 12:21+02'
const yes = sql => assert.equal(readScalar(sql), 't')
let passed = 0
const pass = name => console.log('REMEDY1360_OK', ++passed, name)

function report() {
  const result = JSON.parse(readScalar("lab.reconciliation_report('operator-1354')"))
  assert.equal(result.status, 'read')
  assert(Number.isSafeInteger(result.ungranted))
  assert(Number.isSafeInteger(result.excess))
  return result
}

function noGrant(id) {
  assert.equal(count('captures', id), 0)
  assert.equal(grants(id), 0)
  yes(`lab.capture_proven(${lit(id)}) is not true`)
}

// Compare original facts separately from the mutable activation state.
function history({ id, attempt }) {
  return readScalar(`jsonb_build_array(
    (select quote from lab.orders where id=${lit(id)}),
    (select jsonb_agg(to_jsonb(l) order by item_id) from lab.lines l where order_id=${lit(id)}),
    (select to_jsonb(a) from lab.attempts a where attempt_id=${lit(attempt)}),
    (select jsonb_agg(to_jsonb(e) order by event_id) from lab.events e where attempt_id=${lit(attempt)}),
    (select jsonb_agg(to_jsonb(s) order by source_id) from lab.source_payments s where attempt_id=${lit(attempt)}),
    (select jsonb_agg(to_jsonb(r) order by evidence_key) from lab.review_evidence r where order_id=${lit(id)}),
    (select jsonb_agg(to_jsonb(v) order by v.evidence_key) from lab.review_resolutions v
      join lab.review_evidence e using(evidence_key,snapshot) where e.order_id=${lit(id)}))`)
}

async function reviewedPayment(id, payer, targets, { second = false, code } = {}) {
  setTime(later)
  await expectOffer(payer, id, targets, code)
  await approve(payer, id)
  return reviewAccepted(id, payer, second)
}

function reviewAccepted(id, payer, second = false, resolve = true) {
  const attempt = firstAttempt(payer, id, id + '-start')
  saveNotice(id + '-failed', attempt, later, { status: 'failed' })
  applyNotice(id + '-failed', 'failed')
  const other = second ? firstAttempt(payer, id, id + '-retry') : null
  saveNotice(id + '-paid', attempt, later)
  applyNotice(id + '-paid', 'review')
  yes(`lab.open_review(${lit(id)}) and lab.payment_hold(${lit(id)})`)
  const source = readScalar(`s.source_id from lab.source_payments s
    join lab.attempts a using(attempt_id,receipt) join lab.orders o on o.id=a.order_id
    where a.order_id=${lit(id)} and a.attempt_id=${lit(attempt)} and a.state='failed'
      and s.status='paid' and s.amount=o.total_minor and s.currency=o.currency
      and s.occurred_at=${at(later)} and s.occurred_at>=a.started_at and s.occurred_at<o.payment_until`)
  assert.match(source, /^[1-9][0-9]*$/)
  if (!resolve) return { id, payer, source, attempt }
  const before = receiptSnapshot(id)
  yes(`lab.resolve_evidence(evidence_key,snapshot,${lit(actor)},${lit(id+'-review')},'matched-source')
    from lab.review_evidence where order_id=${lit(id)} and attempt_id=${lit(attempt)} and status='paid'`)
  yes(`not lab.open_review(${lit(id)}) and lab.payment_hold(${lit(id)}) and lab.charge_unresolved(${lit(id)})`)
  assert.equal(receiptSnapshot(id), before)
  noGrant(id)
  const result = { id, payer, source, attempt, other }
  return { ...result, history: history(result) }
}

function snapshot(row) {
  const value = readScalar(`lab.payment_snapshot(${row.source})`)
  assert.match(value, /^[0-9a-f]{64}$/i)
  return value
}

function decide(row, token, action, suffix = action) {
  return 'lab.decide_payment(' + [row.source, lit(token), lit(actor), lit(row.id + '-' + suffix),
    "'verified-source'", lit(action)].join(',') + ')'
}

function recorded(row, token, action, when) {
  assert.equal(count('payment_decisions', row.id), 1)
  yes(`d.action=${lit(action)} and d.reference=${lit(row.id+'-'+action)} and d.snapshot=${lit(token)}
    and d.actor=${lit(actor)} and d.reason='verified-source' and d.decided_at=${at(when)}
    and d.source_id=${row.source} and d.attempt_id=${lit(row.attempt)} and d.receipt=s.receipt
    from lab.payment_decisions d join lab.source_payments s using(source_id)
    where d.order_id=${lit(row.id)}`)
  assert.equal(history(row), row.history)
}

function activated(row, total, lines) {
  const key = lit(row.id)
  assert.equal(orderState(row.payer, row.id), 'active')
  assert.equal(count('attempts', row.id), 1)
  assert.equal(count('captures', row.id), 1)
  assert.equal(grants(row.id), lines)
  yes(`lab.capture_proven(o.id) and not lab.payment_hold(o.id)
    and c.receipt=s.receipt and c.amount=s.amount and c.amount=${total}
    and c.currency=s.currency and c.currency='EGP' and c.paid_at=s.occurred_at
    and c.paid_at=${at(later)} and c.paid_at<o.payment_until and o.payment_until<o.activated_at
    and o.activated_at=${at(decisionTime)}
    from lab.orders o join lab.captures c on c.order_id=o.id
    join lab.source_payments s on s.source_id=${row.source} where o.id=${key}`)
}

// Exercise both actions independently. The empty strings here are fixed SQL
// literals because the ordinary fixture encoder rejects empty input.
function rejectBoth(row, token, { who = actor, blank, link } = {}) {
  const key = lit(row.id)
  const setup = link ? `insert into lab.child_links(payer,child,level,consented,active)
    values(${lit(actor)},${lit(link)},'L1',true,true);` : ''
  const commands = ['grant', 'reserve_refund'].map(action => {
    const ref = blank === 'reference' ? "''" : lit(row.id + '-' + action)
    const reason = blank === 'reason' ? "''" : "'verified-source'"
    return `select lab.decide_payment(${row.source},${lit(token)},${lit(who)},${ref},${reason},${lit(action)});
      select lab.payment_hold(${key}) and not exists(select from lab.payment_decisions where order_id=${key})
        and not exists(select from lab.captures where order_id=${key})
        and not exists(select from lab.grants where order_id=${key});`
  })
  assert.equal(query(`begin; ${setup} ${commands.join('\n')} rollback;`), 'f\nt\nf\nt')
}

// The only reviewer cannot even resolve a conflict on their own account.
// Check the independence predicate itself as well as the final refusal.
async function selfInterest() {
  setTime(later)
  const payerId = 'remedy-actor-payer', kid = 'remedy-actor-child'
  child(actor, kid)
  await expectOffer(actor, payerId, { b: kid })
  await approve(actor, payerId)
  const payerCase = reviewAccepted(payerId, actor, false, false)
  yes(`o.student=${lit(actor)} and l.student<>${lit(actor)} and not lab.independent_reviewer(${lit(actor)},o.id)
    from lab.orders o join lab.lines l on l.order_id=o.id where o.id=${lit(payerId)}`)
  rejectBoth(payerCase, snapshot(payerCase))

  // SOURCE already holds this child's b product. Use an independent product
  // for b2 in this transaction only. No other session sees the catalog change.
  const beneficiaryId = 'remedy-actor-benefit', parent = 'remedy-actor-guardian'
  child(parent, actor)
  const before = readScalar('snapshot from lab.catalog where id')
  const tx = session('remedy-beneficiary')
  try {
    assert.equal(await tx.one(`update lab.catalog set snapshot=jsonb_set(snapshot,
      '{items,2,productId}','"remedy-b"'::jsonb)
      where id and snapshot#>>'{items,2,id}'='b2' returning 1;`), '1')
    assert.equal(await transact(tx, parent, beneficiaryId, { targets: { b2: actor } }), 'offered')
    assert.equal(await transact(tx, parent, beneficiaryId), 'accepted')
    assert.equal(await tx.one(`update lab.catalog set snapshot=${jsonValue(JSON.parse(before))}
      where id returning 1;`), '1')
    await tx.end()
  } finally { tx.stop() }
  assert.equal(readScalar('snapshot from lab.catalog where id'), before)
  const beneficiaryCase = reviewAccepted(beneficiaryId, parent, false, false)
  yes(`o.student<>${lit(actor)} and l.student=${lit(actor)} and l.product_id='remedy-b'
    and not lab.independent_reviewer(${lit(actor)},o.id)
    from lab.orders o join lab.lines l on l.order_id=o.id where o.id=${lit(beneficiaryId)}`)
  rejectBoth(beneficiaryCase, snapshot(beneficiaryCase))
}

async function changedEvidence() {
  const id = 'remedy-changed-evidence'
  const row = await reviewedPayment(id, id, { a: id })
  const old = snapshot(row)
  // Same event id and receipt, contradictory status. No additional paid source.
  saveNotice(id + '-paid', row.attempt, later, { status: 'failed' }, 'conflict')
  yes(`lab.open_review(${lit(id)}) and exists(select from lab.event_conflicts c
    join lab.source_payments s on s.source_id=${row.source}
    where c.event_id=${lit(id + '-paid')} and c.receipt=s.receipt and c.status='failed')`)
  const current = snapshot(row)
  assert.notEqual(current, old)
  rejectBoth(row, old)
  rejectBoth(row, current)
  yes(`lab.resolve_evidence(evidence_key,snapshot,${lit(actor)},${lit(id+'-second-review')},'matched-source')
    from lab.review_evidence where order_id=${lit(id)} and status='failed'`)
  yes(`not lab.open_review(${lit(id)})`)
  const fresh = snapshot(row)
  assert.notEqual(fresh, old)
  assert.notEqual(fresh, current)
  rejectBoth(row, old)
  rejectBoth(row, current)
  yes(decide(row, fresh, 'reserve_refund'))
  assert.equal(count('payment_decisions', id), 1)
  yes(`lab.payment_hold(${lit(id)})`)
  noGrant(id)
}

async function continuousFamily() {
  const payer = 'remedy-parent', kid = 'remedy-child', prior = 'remedy-prior'
  child(payer, kid)
  setTime(jan)
  await expectOffer(payer, prior, { b: kid })
  await approve(payer, prior)
  paid(payer, prior, 30000, jan)
  const original = receiptSnapshot(prior)
  const row = await reviewedPayment('remedy-combined', payer, { a: payer, b: kid })
  setTime(decisionTime)
  const missing = report().ungranted
  const token = snapshot(row)
  const grant = decide(row, token, 'grant')
  yes(`lab.independent_reviewer(${lit(actor)},${lit(row.id)})`)
  rejectBoth(row, token, { who: 'remedy-visitor' })
  rejectBoth(row, (token[0] === '0' ? '1' : '0') + token.slice(1))
  rejectBoth(row, token, { blank: 'reference' })
  rejectBoth(row, token, { blank: 'reason' })
  assert.equal(lesson(payer, kid, 'junior', decisionTime), 'child-only')
  assert.equal(lesson(payer, null, 'adult', decisionTime), '')
  query(revoke(payer, kid))
  assert.equal(lesson(payer, kid, 'junior', decisionTime), '')
  assert.equal(readScalar(grant), 'f')
  noGrant(row.id)
  assert.equal(count('payment_decisions', row.id), 0)
  yes(`lab.payment_hold(${lit(row.id)})`)
  query(`update lab.child_links set active=true where payer=${lit(payer)} and child=${lit(kid)} and level='L1';`)
  assert.equal(snapshot(row), token)
  assert.equal(lesson(payer, kid, 'junior', decisionTime), 'child-only')
  assert.equal(readScalar(grant), 't')
  recorded(row, token, 'grant', decisionTime)
  activated(row, 40000, 2)
  assert.equal(receiptSnapshot(prior), original)
  assert.equal(report().ungranted, missing - 1)
  yes(`count(*)=2 and count(distinct order_id)=2 and bool_and(status='timed' and case order_id
    when ${lit(prior)} then starts_at=${at(jan)} and ends_at='2027-02-01 12:00+02'
    when ${lit(row.id)} then starts_at='2027-02-01 12:00+02' and ends_at='2027-03-01 12:00+02'
    else false end) from lab.periods(${lit(kid)},'b',true)`)
  yes(`order_id=${lit(row.id)} and status='timed' and starts_at=${at(decisionTime)}
    and ends_at='2027-02-10 12:21+02' from lab.periods(${lit(payer)},'a',true)`)
  const childLesson = when => lesson(payer, kid, 'junior', when)
  const parentLesson = when => lesson(payer, null, 'adult', when)
  assert.equal(childLesson(decisionTime), 'child-only')
  assert.equal(childLesson('2027-02-01 12:00+02'), 'child-only')
  assert.equal(childLesson('2027-03-01 11:59:59+02'), 'child-only')
  assert.equal(childLesson('2027-03-01 12:00+02'), '')
  assert.equal(parentLesson('2027-01-10 12:20:59+02'), '')
  assert.equal(parentLesson(decisionTime), 'adult-only')
  assert.equal(parentLesson('2027-02-10 12:20:59+02'), 'adult-only')
  assert.equal(parentLesson('2027-02-10 12:21+02'), '')
  await selfInterest()
  await changedEvidence()
  pass('late-grant-protects-original-and-full-following-month')
}

async function sameBeneficiary() {
  const payer = 'remedy-payer', other = 'remedy-guardian'
  const kid = 'remedy-shared', sibling = 'remedy-sibling'
  child(payer, kid)
  child(other, kid)
  child(payer, sibling)
  const row = await reviewedPayment('remedy-held', payer, { b: kid }, { code: 'HALF' })
  const slot = () => readScalar(`slot_no||':'||generation from lab.held_slots
    where order_id=${lit(row.id)} and student=${lit(payer)} and coupon_id='half'`)
  const held = slot()
  assert.match(held, /^[1-9][0-9]*:[1-9][0-9]*$/)
  const original = receiptSnapshot(row.id)
  setTime(decisionTime)
  yes(`state='accepted' and payment_until<${at(decisionTime)} from lab.orders where id=${lit(row.id)}`)
  assert.equal(beginPayment(payer, row.id, 'remedy-blocked-start').created, false)
  assert.equal(count('attempts', row.id), 1)
  const denied = 'remedy-same-child'
  await expectOffer(other, denied, { b: kid })
  await approve(other, denied, 'busy')
  yes(`accepted_at is null from lab.orders where id=${lit(denied)}`)
  assert.equal(count('attempts', denied), 0)
  noGrant(denied)
  assert.equal(lesson(other, kid, 'junior', decisionTime), '')

  const independent = 'remedy-independent'
  await expectOffer(payer, independent, { a: payer, b: sibling })
  await approve(payer, independent)
  assert.equal(orderState(payer, independent), 'pay')
  paid(payer, independent, 40000, decisionTime)
  assert.equal(lesson(payer, null, 'adult', decisionTime), 'adult-only')
  assert.equal(lesson(payer, sibling, 'junior', decisionTime), 'child-only')
  assert.equal(lesson(payer, kid, 'junior', decisionTime), '')
  assert.equal(receiptSnapshot(row.id), original)
  assert.equal(history(row), row.history)
  yes(`lab.payment_hold(${lit(row.id)})`)

  const capacity = readScalar("capacity from lab.coupons where id='half'")
  assert.match(capacity, /^[1-9][0-9]*$/)
  const outside = 'remedy-outside'
  try {
    query("update lab.coupons set capacity=(select count(*) from lab.uses where coupon_id='half') where id='half';")
    await expectOffer(outside, outside, { a: outside }, 'HALF')
    await approve(outside, outside, 'unavailable')
    assert.equal(count('uses', outside), 0)
    assert.equal(slot(), held)
    // Roll back only the synthetic reviewer link. An inactive link is still a link.
    const token = snapshot(row)
    rejectBoth(row, token, { link: kid })
    yes(`lab.independent_reviewer(${lit(actor)},${lit(row.id)})`)
    assert.equal(snapshot(row), token)
    yes(decide(row, token, 'grant'))
    recorded(row, token, 'grant', decisionTime)
    activated(row, 15000, 1)
    assert.equal(slot(), held)
    yes(`lab.holds_coupon(${lit(row.id)},${lit(payer)},'half')`)
    assert.equal(lesson(payer, kid, 'junior', decisionTime), 'child-only')
  } finally {
    query(`update lab.coupons set capacity=${capacity} where id='half';`)
  }
  assert.equal(readScalar("capacity from lab.coupons where id='half'"), capacity)
  pass('hold-follows-child-not-payer-or-sibling')
}

async function race(tag, winner, challenger) {
  const row = await reviewedPayment(tag, tag, { a: tag })
  setTime(decisionTime)
  const token = snapshot(row)
  const left = decide(row, token, winner)
  const right = decide(row, token, challenger)
  const before = receiptSnapshot(row.id)
  const missing = report().ungranted
  await blocked(tag, async s => {
    assert.equal(await s.one('select ' + left + ';'), 't')
  }, s => s.one('select ' + right + ';'), winner === challenger ? 't' : 'f')

  recorded(row, token, winner, decisionTime)
  if (winner === 'grant') {
    activated(row, 20000, 1)
    assert.equal(lesson(tag, null, 'adult', decisionTime), 'adult-only')
    assert.equal(report().ungranted, missing - 1)
  } else {
    // A reservation alone neither returns funds nor grants access.
    assert.equal(receiptSnapshot(row.id), before)
    yes(`lab.payment_hold(${lit(row.id)})`)
    noGrant(row.id)
    assert.equal(lesson(tag, null, 'adult', decisionTime), '')
    assert.equal(report().ungranted, missing)
  }
  pass(tag)
}

async function pendingThenExcess() {
  const id = 'remedy-two-attempts'
  const row = await reviewedPayment(id, id, { a: id }, { second: true })
  yes(`state='pending' from lab.attempts where attempt_id=${lit(row.other)}`)
  assert.equal(readScalar(decide(row, snapshot(row), 'grant', 'pending-grant')), 'f')
  assert.equal(count('payment_decisions', id), 0)
  noGrant(id)
  const priorExcess = report().excess
  saveNotice(id + '-success', row.other, later)
  applyNotice(id + '-success')
  assert.equal(count('attempts', id), 2)
  assert.equal(count('captures', id), 1)
  assert.equal(grants(id), 1)
  yes(`lab.capture_proven(c.order_id) and c.receipt=a.receipt and c.receipt<>s.receipt
    from lab.captures c join lab.attempts a on a.order_id=c.order_id
    join lab.source_payments s on s.source_id=${row.source}
    where c.order_id=${lit(id)} and a.attempt_id=${lit(row.other)}`)
  assert.equal(report().excess, priorExcess + 1)
  const captured = receiptSnapshot(id)
  const token = snapshot(row)
  assert.equal(readScalar(decide(row, token, 'grant')), 'f')
  assert.equal(readScalar(decide(row, token, 'reserve_refund')), 't')
  recorded(row, token, 'reserve_refund', later)
  assert.equal(receiptSnapshot(id), captured)
  assert.equal(report().excess, priorExcess + 1)
  assert.equal(lesson(id, null, 'adult', later), 'adult-only')
  yes(`lab.fixture_refund(${lit(id+'-reserve_refund')},${lit(id+'-returned')},
    receipt,amount,currency,${at(later)},true,'fake','merchant1','isolated')
    from lab.source_payments where source_id=${row.source}`)
  yes(`exists(select from lab.returned_payments where source_id=${row.source})
    and lab.capture_proven(${lit(id)}) and not lab.payment_hold(${lit(id)})`)
  assert.equal(report().excess, priorExcess)
  assert.equal(receiptSnapshot(id), captured)
  assert.equal(history(row), row.history)
  assert.equal(lesson(id, null, 'adult', later), 'adult-only')
  pass('pending-attempt-blocks-grant-excess-can-only-be-returned')
}

// Both failed attempts subsequently have separate, verified paid receipts.
async function refundFirstThenGrantSecond() {
  const id = 'remedy-two-reviewed'
  const key = lit(id)
  setTime(later)
  await expectOffer(id, id, { a: id })
  await approve(id, id)
  const rows = []
  for (const tag of ['first', 'second']) {
    const attempt = firstAttempt(id, id, id + '-' + tag)
    const event = id + '-' + tag + '-failed'
    saveNotice(event, attempt, later, { status: 'failed' })
    applyNotice(event, 'failed')
    rows.push({ id, tag, attempt })
  }
  yes(`count(*)=2 and count(distinct receipt)=2 and bool_and(state='failed')
    from lab.attempts where order_id=${key}`)
  const baseline = report()
  for (const row of rows) {
    const event = id + '-' + row.tag + '-paid'
    saveNotice(event, row.attempt, later)
    applyNotice(event, 'review')
    row.source = readScalar(`s.source_id from lab.source_payments s
      join lab.attempts a using(attempt_id,receipt)
      where a.order_id=${key} and a.attempt_id=${lit(row.attempt)}
        and s.status='paid' and s.amount=20000 and s.currency='EGP' and s.occurred_at=${at(later)}`)
    assert.match(row.source, /^[1-9][0-9]*$/)
  }
  assert.equal(count('review_evidence', id), 2)
  for (const row of rows) {
    yes(`lab.resolve_evidence(evidence_key,snapshot,${lit(actor)},${lit(id+'-review-'+row.tag)},'matched-source')
      from lab.review_evidence where order_id=${key} and attempt_id=${lit(row.attempt)} and status='paid'`)
  }
  yes(`not lab.open_review(${key}) and lab.payment_hold(${key})`)
  const [first, second] = rows
  const original = rows.map(history)
  const one = snapshot(first), two = snapshot(second)
  const grant = decide(second, two, 'grant')
  const reference = lit(id + '-reserve_refund')
  yes(decide(first, one, 'reserve_refund'))
  function refund(part, amount) {
    yes(`lab.fixture_refund(${reference},${lit(id+'-'+part)},receipt,${amount},currency,
      ${at(later)},true,'fake','merchant1','isolated')
      from lab.source_payments where source_id=${first.source}`)
  }
  function stillHeld() {
    assert.equal(snapshot(second), two)
    assert.equal(readScalar(grant), 'f')
    assert.equal(count('payment_decisions', id), 1)
    yes(`lab.payment_hold(${key})`)
    noGrant(id)
    assert.equal(lesson(id, null, 'adult', later), '')
    assert.equal(report().ungranted, baseline.ungranted + 2)
  }
  stillHeld()
  refund('partial', 1000)
  stillHeld()
  refund('balance', 19000)
  yes(`exists(select from lab.returned_payments where source_id=${first.source})
    and not exists(select from lab.returned_payments where source_id=${second.source})
    and lab.payment_hold(${key})`)
  noGrant(id)
  assert.equal(report().ungranted, baseline.ungranted + 1)
  assert.equal(readScalar(decide(first, one, 'grant', 'already-returned')), 'f')
  assert.equal(snapshot(second), two)
  yes(grant)
  const active = receiptSnapshot(id)
  yes(grant)
  assert.equal(readScalar(decide(second, two, 'grant', 'grant-again')), 'f')
  assert.equal(readScalar(decide(first, one, 'grant', 'grant-first')), 'f')
  assert.equal(count('payment_decisions', id), 2)
  yes(`count(*)=2 and bool_and(d.receipt=s.receipt and d.attempt_id=s.attempt_id and
    case d.action when 'reserve_refund' then d.source_id=${first.source} and d.reference=${reference}
                  when 'grant' then d.source_id=${second.source} and d.reference=${lit(id+'-grant')}
                  else false end)
    from lab.payment_decisions d join lab.source_payments s using(source_id) where d.order_id=${key}`)
  assert.equal(count('attempts', id), 2)
  assert.equal(count('captures', id), 1)
  assert.equal(grants(id), 1)
  yes(`lab.capture_proven(c.order_id) and not lab.payment_hold(c.order_id)
    and (c.receipt,c.amount,c.currency,c.paid_at)=(s.receipt,s.amount,s.currency,s.occurred_at)
    from lab.captures c join lab.source_payments s on s.source_id=${second.source}
    where c.order_id=${key}`)
  assert.deepEqual(rows.map(history), original)
  assert.equal(receiptSnapshot(id), active)
  assert.equal(orderState(id, id), 'active')
  assert.equal(lesson(id, null, 'adult', later), 'adult-only')
  assert.equal(lesson(id, null, 'adult', '2027-02-10 12:00+02'), '')
  assert.deepEqual(report(), baseline)
  pass('refunded-first-receipt-allows-only-second-to-grant')
}

// Two independent parents. A delayed proof of the first charge must not
// extend, revoke, or replace the child's already active second purchase.
async function afterReplacement() {
  const payer = 'swap-first', other = 'swap-second', kid = 'swap-child'
  const id = 'swap-original', replacement = 'swap-replacement'
  const key = lit(id)
  setTime(decisionTime)
  const before = report()
  child(payer, kid)
  child(other, kid)
  setTime(later)
  await expectOffer(payer, id, { b: kid })
  await approve(payer, id)
  const attempt = firstAttempt(payer, id, 'swap-attempt')
  saveNotice('swap-failure', attempt, later, { status: 'failed' })
  applyNotice('swap-failure', 'failed')
  setTime(decisionTime)
  await expectOffer(other, replacement, { b: kid })
  await approve(other, replacement)
  yes(`not lab.balance_changed(${key})`)
  paid(other, replacement, 30000, decisionTime)
  const current = receiptSnapshot(replacement)
  function onlyReplacement() {
    noGrant(id)
    assert.equal(receiptSnapshot(replacement), current)
    assert.equal(grants(replacement), 1)
    assert.equal(orderState(other, replacement), 'active')
    assert.equal(lesson(other, kid, 'junior', decisionTime), 'child-only')
    assert.equal(lesson(other, kid, 'junior', '2027-02-10 12:20:59+02'), 'child-only')
    assert.equal(lesson(other, kid, 'junior', '2027-02-10 12:21+02'), '')
  }
  yes(`state='expired' and lab.balance_changed(id) from lab.orders where id=${key}`)
  onlyReplacement()
  saveNotice('swap-late-paid', attempt, '2027-01-10 12:01+02')
  applyNotice('swap-late-paid', 'review')
  const source = readScalar(`source_id from lab.source_payments
    where attempt_id=${lit(attempt)} and status='paid' and amount=30000`)
  assert.match(source, /^[1-9][0-9]*$/)
  yes(`lab.resolve_evidence(evidence_key,snapshot,${lit(actor)},'swap-review','matched-source')
    from lab.review_evidence where order_id=${key} and attempt_id=${lit(attempt)} and status='paid'`)
  const row = { id, payer, source, attempt }
  row.history = history(row)
  const token = snapshot(row)
  yes(`not lab.open_review(${key}) and lab.payment_hold(${key})`)
  assert.equal(orderState(payer, id), 'review')
  assert.equal(readScalar(decide(row, token, 'grant')), 'f')
  assert.equal(count('payment_decisions', id), 0)
  assert.equal(report().ungranted, before.ungranted + 1)
  onlyReplacement()
  yes(decide(row, token, 'reserve_refund'))
  recorded(row, token, 'reserve_refund', decisionTime)
  yes(`lab.fixture_refund('swap-original-reserve_refund','swap-refund',receipt,amount,currency,
    ${at(decisionTime)},true,'fake','merchant1','isolated')
    from lab.source_payments where source_id=${source}`)
  yes(`exists(select from lab.returned_payments where source_id=${source})
    and not lab.payment_hold(${key})`)
  assert.equal(orderState(payer, id), 'expired')
  assert.deepEqual(report(), before)
  onlyReplacement()
  pass('second-guardian-paid-before-first-proof-one-month-kept')
}

try {
  await continuousFamily()
  await sameBeneficiary()
  await race('remedy-grant-first', 'grant', 'reserve_refund')
  await race('remedy-refund-first', 'reserve_refund', 'grant')
  await race('remedy-grant-repeat', 'grant', 'grant')
  await pendingThenExcess()
  await refundFirstThenGrantSecond()
  await afterReplacement()
  assert.equal(passed, 8)
} finally {
  setTime(originalClock)
}
console.log('REMEDY1360_FINISHED', passed)
