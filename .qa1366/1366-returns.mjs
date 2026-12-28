// Synthetic gateway settlements. No SDK, HTTP, personal data or live clock.
import assert from 'node:assert/strict'
import {
  readScalar, lit, at, child, jan, later, setTime, expectOffer, approve, firstAttempt,
  saveNotice, applyNotice, appSql, pendingAttempt, count, grants, lesson, receiptSnapshot, blocked
} from './1354-month.mjs'

const clock = readScalar('at_time from lab.test_clock where id')
const received = '2027-01-15 12:00+02'
const beforeReturn = '2027-01-15 11:59:59+02'
const processorAt = '2027-01-10 12:03+02'
const operator = 'operator-1354'
const truth = sql => assert.equal(readScalar(sql), 't')
const state = r => readScalar('lab.refund_state(' + lit(r.receipt) + ')')
const ended = r => readScalar('lab.subscription_refunded(' + lit(r.id) + ')')
const token = r => readScalar('lab.payment_snapshot(' + r.src + ')')
const owner = r => lesson(r.payer, null, 'adult', received)
const expected = []
const pass = title => {
  assert(!expected.includes(title))
  expected.push(title)
  console.log('RETURNS1366_OK', expected.length, title)
}

function report() {
  const summary = JSON.parse(readScalar("lab.refund_report('operator-1354')"))
  assert.equal(summary.status, 'read')
  for (const k of ['unknown','review','conflict','blocked','partial','full','refundedActive']) {
    assert(Number.isSafeInteger(summary[k]) && summary[k] >= 0, k)
  }
  return summary
}

async function accepted(id, payer = id, targets = { a: payer }, when = later) {
  setTime(when)
  await expectOffer(payer, id, targets)
  await approve(payer, id)
  return { id, payer, when }
}

function attempt(order, label = 'start') {
  const key = order.id + '-' + label
  const aid = firstAttempt(order.payer, order.id, key)
  const receipt = readScalar(`receipt from lab.attempts where attempt_id=${lit(aid)}`)
  assert(receipt)
  return { ...order, aid, receipt, notice: key + '-ok' }
}

function prepare(r) {
  saveNotice(r.notice, r.aid, r.when)
  r.src = readScalar(`source_id from lab.source_payments where status='paid'
    and attempt_id=${lit(r.aid)} and receipt=${lit(r.receipt)}`)
  assert.match(r.src, /^[1-9][0-9]*$/)
  return r
}

function pay(order) {
  const r = prepare(attempt(order))
  applyNotice(r.notice)
  truth(`lab.capture_proven(${lit(r.id)})`)
  return r
}

function fail(r) {
  saveNotice(r.notice + '-fail', r.aid, r.when, { status: 'failed' })
  applyNotice(r.notice + '-fail', 'failed')
}

function resolve(r) {
  truth(`lab.resolve_evidence(evidence_key,snapshot,${lit(operator)},${lit(r.notice+'-checked')},'matched-source')
    from lab.review_evidence where order_id=${lit(r.id)} and attempt_id=${lit(r.aid)} and status='paid'`)
}

async function delayed(id) {
  const r = attempt(await accepted(id))
  fail(r)
  prepare(r)
  applyNotice(r.notice, 'review')
  resolve(r)
  setTime(received)
  return r
}

function returnSQL(r, suffix, amount, currency = 'EGP', when = processorAt, trusted = true) {
  return `lab.record_source_refund(${lit(r.id + '-' + suffix)},${lit(r.receipt)},${amount},
    ${lit(currency)},${at(when)},${trusted},'fake','merchant1','isolated')`
}

function returned(r, key, amount, result = 'saved', currency = 'EGP') {
  assert.equal(readScalar(returnSQL(r, key, amount, currency)), result, r.id + '-' + key)
}

function decision(r, action, snapshot = token(r)) {
  return `lab.decide_payment(${r.src},${lit(snapshot)},${lit(operator)},${lit(r.notice + '-' + action)},'matched-source',${lit(action)})`
}

function noActivation(r) {
  assert.equal(grants(r.id), 0)
  assert.equal(count('captures', r.id), 0)
  assert.equal(ended(r), 'f')
}

function checkEnd(r) {
  assert.equal(ended(r), 't')
  truth(`lab.subscription_refund_at(${lit(r.id)})=${at(received)} and lab.capture_proven(${lit(r.id)})`)
  assert.equal(count('captures', r.id), 1)
}

async function fullBeforeDecision() {
  const r = await delayed('rf-full')
  const old = token(r)
  assert.equal(readScalar(returnSQL(r,'unverified',20000,'EGP',processorAt,false)), 'ignored')
  assert.equal(state(r), 'none')
  returned(r, 'all', 20000)
  assert.equal(state(r), 'full')
  assert.notEqual(token(r), old)
  for (const kind of ['grant','reserve_refund']) {
    assert.equal(readScalar(decision(r, kind, old)), 'f')
    assert.equal(readScalar(decision(r, kind)), 'f')
  }
  truth(`not lab.charge_unresolved(${lit(r.id)})`)
  noActivation(r)
  const next = pay(await accepted('rf-repurchase', r.payer, { a: r.payer }, received))
  assert.equal(owner(next), 'adult-only')
  assert.equal(readScalar(decision(r, 'grant')), 'f')
  noActivation(r)
  pass('full-before-decision-allows-replacement-only')
}

async function partialBeforeDecision() {
  const r = await delayed('rf-part')
  const old = token(r)
  returned(r, 'one', 7000)
  returned(r, 'one', 7000, 'duplicate')
  assert.equal(state(r), 'partial')
  truth(`lab.payment_hold(${lit(r.id)})`)
  for (const kind of ['grant','reserve_refund']) assert.equal(readScalar(decision(r, kind, old)), 'f')
  assert.equal(readScalar(decision(r, 'grant')), 'f')
  truth(decision(r, 'reserve_refund'))
  const ref = r.notice + '-reserve_refund'
  truth(`reserved_amount=13000 from lab.payment_decisions where reference=${lit(ref)}`)
  const close = amount => readScalar(`lab.fixture_refund(${lit(ref)},'rf-part-final',${lit(r.receipt)},
    ${amount},'EGP',${at(received)},true,'fake','merchant1','isolated')`)
  assert.equal(close(13001), 'f')
  assert.equal(close(13000), 't')
  assert.equal(close(13000), 't')
  assert.equal(readScalar(returnSQL(r,'final',13000,'EGP',received)), 'duplicate')
  assert.equal(state(r), 'full')
  truth(`not lab.charge_unresolved(${lit(r.id)})`)
  noActivation(r)
  pass('partial-refund-reserves-exact-balance-once')
}

async function firstNoticeIsReturn() {
  const r = attempt(await accepted('rf-before-payment'))
  setTime(received)
  returned(r, 'full', 20000)
  assert.equal(state(r), 'unmatched')
  prepare(r)
  applyNotice(r.notice, 'review')
  assert.equal(state(r), 'full')
  assert.equal(pendingAttempt(r.payer, r.id), '')
  noActivation(r)
  truth(`lab.open_review(${lit(r.id)})`)
  resolve(r)
  assert.equal(readScalar(decision(r, 'grant')), 'f')
  truth(`not lab.charge_unresolved(${lit(r.id)})`)
  pass('source-return-before-payment-does-not-open-a-month')
}

async function race(manual, returnFirst) {
  const tag = 'rf-' + (manual ? 'manual' : 'automatic') + (returnFirst ? '-refund' : '-grant')
  const r = manual ? await delayed(tag) : prepare(attempt(await accepted(tag)))
  setTime(received)
  const apply = manual ? decision(r, 'grant') : appSql(r.notice)
  const credit = returnSQL(r, 'full', 20000)
  const first = returnFirst ? credit : apply
  const second = returnFirst ? apply : credit
  const wins = returnFirst ? 'saved' : manual ? 't' : 'active'
  const follows = returnFirst ? (manual ? 'f' : 'review') : 'saved'
  await blocked(tag, async s => {
    assert.equal(await s.one('select ' + first + ';'), wins)
  }, s => s.one('select ' + second + ';'), follows)
  assert.equal(state(r), 'full')
  if (returnFirst) noActivation(r)
  else {
    checkEnd(r)
    assert.equal(grants(r.id), 1)
  }
  assert.equal(owner(r), '')
  pass(tag)
}

async function refundAfterActivation() {
  const r = pay(await accepted('rf-after'))
  const evidence = receiptSnapshot(r.id)
  const before = report()
  setTime(received)
  returned(r, 'a', 5000)
  returned(r, 'a', 5000, 'duplicate')
  assert.equal(state(r), 'partial')
  assert.equal(ended(r), 'f')
  assert.equal(lesson(r.payer, null, 'adult', '2027-02-10 11:59:59+02'), 'adult-only')
  assert.equal(lesson(r.payer, null, 'adult', '2027-02-10 12:00+02'), '')
  returned(r, 'b', 15000)
  returned(r, 'b', 15000, 'duplicate')
  checkEnd(r)
  assert.equal(state(r), 'full')
  assert.equal(lesson(r.payer, null, 'adult', beforeReturn), 'adult-only')
  assert.equal(owner(r), '')
  assert.equal(receiptSnapshot(r.id), evidence)
  assert.equal(report().refundedActive, before.refundedActive)
  assert.equal(report().full, before.full + 1)
  const next = pay(await accepted('rf-immediate',r.payer,{a:r.payer},received))
  assert.equal(owner(next), 'adult-only')
  assert.equal(lesson(r.payer,null,'adult','2027-02-15 11:59:59+02'), 'adult-only')
  assert.equal(lesson(r.payer,null,'adult','2027-02-15 12:00+02'), '')
  assert.equal(receiptSnapshot(r.id), evidence)
  pass('two-parts-end-only-one-month-and-new-purchase-starts-now')
}

async function afterEndContradiction() {
  const r = pay(await accepted('rf-ended-before-dispute'))
  setTime(received)
  returned(r,'original',20000)
  checkEnd(r)
  const replacement = pay(await accepted('rf-kept',r.payer,{a:r.payer},received))
  const span = () => readScalar(`jsonb_build_array(starts_at,ends_at,status) from lab.periods(${lit(r.payer)},'a',true) where order_id=${lit(replacement.id)}`)
  const prior = span()
  assert.ok(prior.includes('timed'))
  const before = report()
  setTime('2027-01-16 12:00+02')
  returned(r,'original',10000,'conflict')
  assert.equal(state(r),'conflict')
  checkEnd(r)
  assert.equal(report().review,before.review+1)
  assert.equal(span(),prior)
  assert.equal(ended(replacement),'f')
  assert.equal(lesson(r.payer,null,'adult','2027-02-15 11:59:59+02'),'adult-only')
  assert.equal(lesson(r.payer,null,'adult','2027-02-15 12:00+02'),'')
  pass('later-contradiction-cannot-revive-or-move-promised-access')
}

async function contradiction() {
  for (const kind of ['mismatch','currency','excess']) {
    const r = pay(await accepted('rf-' + kind))
    setTime(received)
    const before = report()
    const snapshot = receiptSnapshot(r.id)
    returned(r, 'a', 4000)
    if (kind === 'mismatch') returned(r, 'a', 5000, 'conflict')
    if (kind === 'currency') returned(r, 'b', 16000, 'conflict', 'USD')
    if (kind === 'excess') returned(r, 'b', 16001, 'conflict')
    assert.equal(state(r), 'conflict')
    assert.equal(ended(r), 'f')
    assert.equal(report().review, before.review + 1)
    assert.equal(owner(r), 'adult-only')
    assert.equal(receiptSnapshot(r.id), snapshot)
  }
  const orphan = { id: 'rf-orphan', receipt: 'orphan-refund-example' }
  const before = report()
  returned(orphan, 'a', 20000)
  returned(orphan, 'a', 20000, 'duplicate')
  assert.equal(state(orphan), 'unmatched')
  assert.equal(report().unknown, before.unknown + 1)
  truth("lab.refund_report('ordinary-user') is null")
  pass('contradictions-and-unmatched-are-not-grounds-to-revoke')
}

async function unmatchedAfterFailure() {
  const r = attempt(await accepted('rf-not-funded'))
  fail(r)
  setTime(received)
  const before = report()
  returned(r,'unmatched',20000)
  assert.equal(state(r),'unmatched')
  assert.equal(report().review,before.review + 1)
  truth(`lab.charge_unresolved(${lit(r.id)})`)
  const snapshot = readScalar(`lab.refund_snapshot(${lit(r.receipt)})`)
  const note = (who,key,version=snapshot) =>
    readScalar(`lab.acknowledge_refund(${lit(r.receipt)},${lit(version)},${lit(who)},${lit(key)},'need-proof')`)
  assert.equal(note('ordinary-user','no-role'),'f')
  assert.equal(note(operator,'noted'),'t')
  assert.equal(note(operator,'noted'),'t')
  assert.equal(report().review,before.review)
  truth(`lab.charge_unresolved(${lit(r.id)})`)
  await expectOffer(r.id, 'rf-not-funded-retry', {a:r.id})
  await approve(r.id,'rf-not-funded-retry','busy')
  returned(r,'unmatched',20000,'duplicate')
  assert.equal(report().review,before.review)
  returned(r,'unmatched',19000,'conflict')
  assert.equal(report().review,before.review+1)
  assert.equal(note(operator,'stale-notice'),'f')
  assert.equal(report().conflict,before.conflict+1)
  assert.equal(note(operator,'new-note',readScalar(`lab.refund_snapshot(${lit(r.receipt)})`)),'t')
  assert.equal(report().review,before.review)
  assert.equal(report().conflict,before.conflict+1)
  assert.equal(report().blocked,before.blocked+1)
  truth(`lab.charge_unresolved(${lit(r.id)})`)
  noActivation(r)
  pass('review-note-cannot-grant-or-release-unmatched-money')
}

async function unresolvedReview() {
  const r = attempt(await accepted('rf-review-block'))
  saveNotice(r.notice,r.aid,r.when,{status:'failed',amount:19999})
  applyNotice(r.notice,'review')
  setTime(received)
  const before = report()
  returned(r,'unseen',20000)
  assert.equal(state(r),'unmatched')
  truth(`lab.resolve_evidence(evidence_key,snapshot,${lit(operator)},'rf-clear-failure','matched-source')
    from lab.review_evidence where order_id=${lit(r.id)} and attempt_id=${lit(r.aid)} and status='failed'`)
  truth(`not lab.open_review(${lit(r.id)}) and lab.payment_pending(${lit(r.id)})`)
  assert.equal(report().review,before.review+1)
  assert.equal(report().blocked,before.blocked+1)
  truth(`lab.acknowledge_refund(${lit(r.receipt)},lab.refund_snapshot(${lit(r.receipt)}),${lit(operator)},'rf-reviewed','need-proof')`)
  assert.equal(report().review,before.review)
  assert.equal(report().blocked,before.blocked+1)
  truth(`lab.charge_unresolved(${lit(r.id)})`)
  noActivation(r)
  pass('failed-in-review-without-financial-proof-stays-blocked')
}

async function twoReceipts(refundWinner) {
  const id = refundWinner ? 'rf-keep' : 'rf-spare'
  const order = await accepted(id)
  const first = attempt(order)
  fail(first)
  const second = attempt(order, 'retry')
  prepare(first)
  applyNotice(first.notice, 'review')
  resolve(first)
  if (!refundWinner) {
    fail(second)
    prepare(second)
    applyNotice(second.notice, 'review')
    resolve(second)
    setTime(received)
    const keep = token(second)
    returned(first, 'extra', 20000)
    assert.equal(token(second), keep)
    truth(decision(second,'grant',keep))
    const original = receiptSnapshot(id)
    returned(first, 'extra', 20000, 'duplicate')
    assert.equal(receiptSnapshot(id), original)
  } else {
    prepare(second)
    applyNotice(second.notice, 'active')
    setTime(received)
    const original = receiptSnapshot(id)
    const countBefore = report().refundedActive
    returned(second, 'winning', 20000)
    assert.equal(report().refundedActive, countBefore + 1)
    assert.equal(receiptSnapshot(id), original)
  }
  assert.equal(ended(second), 'f')
  assert.equal(owner(second), 'adult-only')
  assert.equal(grants(id), 1)
  truth(`receipt=${lit(second.receipt)} from lab.captures where order_id=${lit(id)}`)
  pass(refundWinner ? 'other-paid-receipt-still-funded-needs-review' : 'refunded-spare-cannot-touch-valid-receipt')
}

async function family(late) {
  const id = late ? 'rf-fam-late' : 'rf-fam-early'
  const friend = id + '-parent'
  const kid = id + '-child'
  child(id, kid)
  child(friend, kid)
  const first = pay(await accepted(id, id, { b: kid }, jan))
  const next = pay(await accepted(id + '-next', friend, { b: kid }))
  const control = pay(await accepted(id + '-control'))
  const snapshots = [first,next,control].map(r => receiptSnapshot(r.id))
  const time = late ? '2027-02-03 12:00+02' : received
  setTime(time)
  returned(first,'family',30000)
  returned(first,'family',30000,'duplicate')
  assert.deepEqual([first,next,control].map(r => receiptSnapshot(r.id)), snapshots)
  assert.equal(ended(first),'t')
  assert.equal(ended(next),'f')
  assert.equal(ended(control),'f')
  assert.equal(lesson(control.payer, null, 'adult', time), 'adult-only')
  truth(`count(*)=2 and bool_and(status='timed') and
    max(ends_at) filter(where order_id=${lit(first.id)})<=min(starts_at) filter(where order_id=${lit(next.id)})
    from lab.periods(${lit(kid)},'b',true)`)
  assert.equal(lesson(friend,kid,'junior','2027-02-01 12:00+02'),'child-only')
  {
    assert.equal(lesson(friend,kid,'junior','2027-03-01 11:59:59+02'),'child-only')
    assert.equal(lesson(friend,kid,'junior','2027-03-01 12:00+02'),'')
  }
  pass(id)
}

async function futureAndGift() {
  const id = 'rf-later'
  const a = pay(await accepted(id, id, { a: id }, jan))
  const b = pay(await accepted(id+'-next',id,{a:id}))
  const gift = id+'-gift'
  await expectOffer(id,gift,{a:id},'GIFT')
  await approve(id,gift,'active')
  const giftSpan = () => readScalar(`jsonb_build_array(starts_at,ends_at,status) from lab.periods(${lit(id)},'a',true) where order_id=${lit(gift)}`)
  const promised = giftSpan()
  const records = [a.id,b.id,gift].map(receiptSnapshot)
  setTime(received)
  returned(b,'early',20000)
  checkEnd(b)
  assert.equal(ended(a),'f')
  assert.equal(owner(a),'adult-only')
  truth(`exists(select from lab.periods(${lit(id)},'a',true)
    where order_id=${lit(gift)} and status='timed' and ends_at>starts_at)`)
  truth(`exists(select from lab.periods(${lit(id)},'a',true)
    where order_id=${lit(a.id)} and starts_at=${at(jan)} and ends_at='2027-02-01 12:00+02')`)
  assert.deepEqual([a.id,b.id,gift].map(receiptSnapshot),records)
  assert.equal(giftSpan(),promised)
  pass('return-of-next-month-preserves-active-month-and-gift')
}

async function twoStudents() {
  const id = 'rf-duo'
  const kid = 'rf-duo-child'
  child(id, kid)
  const r = pay(await accepted(id, id, {a:id,b:kid}, jan))
  const second = pay(await accepted(id+'-renew',id,{a:id,b:kid}))
  const before = [r,second].map(x=>receiptSnapshot(x.id))
  setTime(received)
  returned(r,'portion',20000)
  assert.equal(ended(r),'f')
  assert.equal(owner(r),'adult-only')
  assert.equal(lesson(id,kid,'junior',received),'child-only')
  returned(r,'balance',20000)
  checkEnd(r)
  assert.equal(ended(second),'f')
  for (const person of [id,kid]) {
    truth(`count(*)=2 and bool_and(status='timed' and case order_id
      when ${lit(id)} then ends_at=${at(received)}
      when ${lit(second.id)} then ends_at>starts_at else false end)
      from lab.periods(${lit(person)},${lit(person === id ? 'a' : 'b')},true)`)
  }
  assert.equal(lesson(id,null,'adult','2027-02-01 12:00+02'),'adult-only')
  assert.equal(lesson(id,kid,'junior','2027-02-01 12:00+02'),'child-only')
  assert.deepEqual([r,second].map(x=>receiptSnapshot(x.id)),before)
  pass('full-charge-ends-both-lines-no-other-invoice')
}

try {
  await fullBeforeDecision()
  await partialBeforeDecision()
  await firstNoticeIsReturn()
  for (const manual of [false, true]) {
    await race(manual, true)
    await race(manual, false)
  }
  await refundAfterActivation()
  await afterEndContradiction()
  await contradiction()
  await unmatchedAfterFailure()
  await unresolvedReview()
  await twoReceipts(false)
  await twoReceipts(true)
  await family(false)
  await family(true)
  await futureAndGift()
  await twoStudents()
  assert.equal(expected.length, 18)
} finally {
  setTime(clock)
}
console.log('RETURNS1366_FINISHED', expected.length)
