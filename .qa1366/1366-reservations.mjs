// Run after 1366-returns.mjs in the same isolated fixture process.
import assert from 'node:assert/strict'
import {
  query, readScalar, lit, at, jan, later, setTime, expectOffer, approve, orderState,
  beginPayment, firstAttempt, saveNotice, applyNotice, saveSql, blocked, count, receiptSnapshot, lesson
} from './1354-month.mjs'

const previousClock = readScalar('at_time from lab.test_clock where id')
const returned = '2027-01-10 12:01+02'
const confirmed = '2027-01-10 12:02+02'
const truth = sql => assert.equal(readScalar(sql), 't', sql)

function pay(person, id, amount, when) {
  const attempt = firstAttempt(person, id, id + '-start')
  saveNotice(id + '-paid', attempt, when, { amount })
  applyNotice(id + '-paid')
  assert.equal(orderState(person, id), 'active')
  for (const table of ['attempts', 'captures', 'grants']) assert.equal(count(table, id), 1)
  truth(`lab.capture_proven(order_id) and amount=${amount} and currency='EGP'
    and paid_at=${at(when)} from lab.captures where order_id=${lit(id)}`)
}

async function initial(person, id, product, amount) {
  await expectOffer(person, id, { [product]: person })
  await approve(person, id)
  pay(person, id, amount, jan)
}

function refundSql(id, occurredAt = returned) {
  return `lab.record_source_refund(${lit(id + '-refund')},receipt,amount,currency,
    ${at(occurredAt)},true,'fake','merchant1','isolated') from lab.captures where order_id=${lit(id)}`
}

function refund(id, recordedAt = confirmed) {
  const snapshot = receiptSnapshot(id)
  assert.equal(readScalar(refundSql(id, recordedAt === confirmed ? returned : recordedAt)), 'saved')
  truth(`lab.refund_state(receipt)='full' and lab.subscription_refund_at(order_id)=${at(recordedAt)}
    and lab.capture_proven(order_id) from lab.captures where order_id=${lit(id)}`)
  assert.equal(receiptSnapshot(id), snapshot)
}

function frozenPrice(id) {
  return readScalar(`jsonb_build_array(o.quote,o.total_minor,o.currency,o.offered_at,o.expires_at,
    o.accepted_at,o.payment_until,to_jsonb(l)) from lab.orders o join lab.lines l on l.order_id=o.id
    where o.id=${lit(id)}`)
}

function checkStale(person, id, before) {
  assert.equal(orderState(person, id), 'offered')
  assert.deepEqual(beginPayment(person, id, id + '-blocked'),
    { attempt_id: null, created: false, state: 'offered' })
  truth(`state='offered' and accepted_at is null and payment_until is null
    and expires_at>${at(confirmed)} from lab.orders where id=${lit(id)}`)
  for (const table of ['attempts', 'captures', 'grants']) assert.equal(count(table, id), 0)
  assert.equal(frozenPrice(id), before)
}

async function acceptanceBoundary() {
  const draft = 'rs66-draft'
  const buyer = 'rs66-buyer'
  const offer = draft + '-next'
  const accepted = buyer + '-next'
  setTime(jan)
  for (const person of [draft, buyer]) await initial(person, person + '-prior', 'a', 20000)
  setTime(later)
  await expectOffer(draft, offer, { a: draft })
  await expectOffer(buyer, accepted, { a: buyer })
  await approve(buyer, accepted)
  assert.equal(orderState(buyer, accepted), 'pay')
  assert.equal(count('attempts', accepted), 0)
  const quoted = frozenPrice(offer)
  const held = frozenPrice(accepted)
  setTime(confirmed)
  for (const [person, id] of [[draft, offer], [buyer, accepted]]) {
    const prior = person + '-prior'
    refund(prior)
    truth(`l.previous_order_id=${lit(prior)} and l.term_parent_id=${lit(prior)}
      and not lab.balance_changed(l.order_id) and l.final_minor=20000
      and not exists(select from lab.term_balance(l.student,l.product_id))
      from lab.lines l where l.order_id=${lit(id)}`)
  }
  await approve(draft, offer, 'stale')
  checkStale(draft, offer, quoted)
  await approve(buyer, accepted)
  assert.equal(orderState(buyer, accepted), 'pay')
  assert.equal(frozenPrice(accepted), held)
  pay(buyer, accepted, 20000, confirmed)
  assert.equal(frozenPrice(accepted), held)
  // Check the whole frozen promise without choosing a new policy for early purchases.
  truth(`p.status='timed' and p.starts_at=l.previous_end and p.starts_at='2027-02-01 12:00+02'
    and p.ends_at='2027-03-01 12:00+02'
    from lab.periods(${lit(buyer)},'a',true) p join lab.lines l on l.order_id=p.order_id
    where p.order_id=${lit(accepted)}`)
  assert.equal(lesson(buyer, null, 'adult', '2027-02-01 12:00+02'), 'adult-only')
  assert.equal(lesson(buyer, null, 'adult', '2027-03-01 11:59:59+02'), 'adult-only')
  assert.equal(lesson(buyer, null, 'adult', '2027-03-01 12:00+02'), '')
}

async function assistantTerm() {
  const person = 'rs66-owner'
  const bot = 'rs66-bot'
  const stale = 'rs66-bot-before'
  const fresh = 'rs66-bot-after'
  const track = 'rs66-track'
  const course = 'rs66-course'
  setTime(jan)
  await initial(person, track, 'a', 20000)
  await initial(person, course, 'x', 10000)
  await initial(person, bot, 'bot', 5000)
  const records = [track, course, bot].map(receiptSnapshot)
  setTime(later)
  await expectOffer(person, stale, { bot: person })
  const before = frozenPrice(stale)
  truth(`term='month' and term_parent_id=${lit(bot)} from lab.lines where order_id=${lit(stale)}`)
  setTime(confirmed)
  refund(bot)
  truth(`status='timed' and starts_at=${at(jan)} and ends_at=${at(confirmed)}
    from lab.periods(${lit(person)},'bot',true) where order_id=${lit(bot)}`)
  await approve(person, stale, 'stale')
  checkStale(person, stale, before)
  await expectOffer(person, fresh, { bot: person })
  truth(`previous_order_id=${lit(bot)} and term_parent_id is null and final_minor=5000
    from lab.lines where order_id=${lit(fresh)}`)
  await approve(person, fresh)
  pay(person, fresh, 5000, confirmed)
  truth(`count(*)=2 and bool_and(status='timed' and case order_id
    when ${lit(bot)} then starts_at=${at(jan)} and ends_at=${at(confirmed)}
    when ${lit(fresh)} then starts_at=${at(confirmed)} and ends_at='2027-02-10 12:02+02'
    else false end is true) from lab.periods(${lit(person)},'bot',true)`)
  truth(`status='timed' and starts_at=${at(jan)} and ends_at='2027-02-01 12:00+02'
    and not lab.subscription_refunded(order_id)
    from lab.periods(${lit(person)},'a',true) where order_id=${lit(track)}`)
  truth(`status='permanent' and starts_at=${at(jan)} and ends_at is null
    and not lab.subscription_refunded(order_id)
    from lab.periods(${lit(person)},'x',true) where order_id=${lit(course)}`)
  assert.equal(lesson(person, null, 'adult', confirmed), 'adult-only')
  assert.equal(lesson(person, null, 'not-lesson', confirmed), '')
  assert.equal(lesson(person, null, 'single', '2027-03-01 12:00+02'), 'course-only')
  assert.deepEqual([track, course, bot].map(receiptSnapshot), records)
}

const jan15 = '2027-01-15 12:00+02'
const feb = '2027-02-01 12:00+02'
const mar = '2027-03-01 12:00+02'
const apr = '2027-04-01 12:00+02'

async function threeMonths(person) {
  const orders = [1, 2, 3].map(n => person + '-' + n)
  setTime(jan)
  for (const id of orders) await initial(person, id, 'a', 20000)
  setTime(jan15)
  return orders
}

async function consecutiveRefunds() {
  const person = 'rs66-chain'
  const originals = await threeMonths(person)
  const [first, second, third] = originals
  const records = originals.map(receiptSnapshot)
  for (const id of [second, third]) refund(id, jan15)
  const fourth = person + '-4'
  const fifth = person + '-5'
  for (const [id, parent, basis] of [[fourth, third, first], [fifth, fourth, fourth]]) {
    truth(`(select order_id from lab.balance(${lit(person)},'a'))=${lit(parent)}
      and (select order_id from lab.term_balance(${lit(person)},'a'))=${lit(basis)}`)
    await expectOffer(person, id, { a: person })
    truth(`previous_order_id=${lit(parent)} and term_parent_id=${lit(basis)}
      from lab.lines where order_id=${lit(id)}`)
    await approve(person, id)
    pay(person, id, 20000, jan15)
  }
  const expected = [[first, jan, feb], [second, jan15, jan15], [third, jan15, jan15],
    [fourth, feb, mar], [fifth, mar, apr]]
  truth(`count(*)=5 and count(distinct order_id)=5 and bool_and((status='timed' and case order_id
    ${expected.map(([id, start, end]) =>
      `when ${lit(id)} then starts_at=${at(start)} and ends_at=${at(end)}`).join(' ')}
    else false end) is true) from lab.periods(${lit(person)},'a',true)`)
  for (const t of [jan15, feb, mar, '2027-04-01 11:59:59+02']) {
    assert.equal(lesson(person, null, 'adult', t), 'adult-only')
  }
  assert.equal(lesson(person, null, 'adult', apr), '')
  assert.deepEqual(originals.map(receiptSnapshot), records)
}

async function openFreeWindow() {
  const person = 'rs66-pause'
  const orders = await threeMonths(person)
  const [first, second, third] = orders
  const records = orders.map(receiptSnapshot)
  const resume = '2027-02-05 12:00+02'
  const end = '2027-03-05 12:00+02'
  const periods = `lab.periods(${lit(person)},'a',true)`
  const access = t => `lab.lesson(${lit(person)},null,'adult',${at(t)},true)`
  // Keep this synthetic pause local. Cut the first month while it is paused,
  // then the third while it is waiting. The middle month must survive both.
  const result = query(`begin;
    insert into lab.windows(id,scope,product_id,starts_at)
      values ('rs66-break','track','a','2027-01-05 12:00+02');
    select count(*)=3 and bool_and((status='paused' and ends_at is null and
      case when order_id=${lit(first)} then starts_at=${at(jan)} else starts_at is null end) is true)
      from ${periods};
    select ${refundSql(first, jan15)};
    select count(*)=3 and bool_and((case when order_id=${lit(first)}
      then status='timed' and starts_at=${at(jan)} and ends_at=${at(jan15)}
      else status='paused' and starts_at is null and ends_at is null end) is true)
      from ${periods};
    select ${refundSql(third, jan15)};
    select count(*)=3 and bool_and((case order_id
      when ${lit(first)} then status='timed' and starts_at=${at(jan)} and ends_at=${at(jan15)}
      when ${lit(second)} then status='paused' and starts_at is null and ends_at is null
      when ${lit(third)} then status='timed' and starts_at=${at(jan15)} and ends_at=${at(jan15)}
      else false end) is true) from ${periods};
    update lab.test_clock set at_time=${at(resume)} where id;
    update lab.windows set ends_at=${at(resume)} where id='rs66-break';
    select status='timed' and starts_at=${at(resume)} and ends_at=${at(end)}
      and not lab.subscription_refunded(order_id) from ${periods} where order_id=${lit(second)};
    select ${access(jan15)} is null and ${access('2027-02-05 11:59:59+02')} is null
      and ${access(resume)}='adult-only' and ${access('2027-03-05 11:59:59+02')}='adult-only'
      and ${access(end)} is null;
    rollback;`)
  assert.deepEqual(result.split('\n'), ['t', 'saved', 't', 'saved', 't', 't', 't'])
  truth(`at_time=${at(jan15)} and not exists(select from lab.windows where id='rs66-break')
    from lab.test_clock where id`)
  assert.deepEqual(orders.map(receiptSnapshot), records)
}

const afterRecheck = '2027-01-16 12:00+02'

function checkOriginalRefund(id, receipt) {
  truth(`count(*)=1 and bool_and(refund_id=${lit(id + '-refund')} and amount=20000
    and currency='EGP' and occurred_at=${at(returned)} and received_at=${at(confirmed)})
    from lab.source_refunds where receipt=${lit(receipt)}`)
}

function noEnd(id, when) {
  assert.equal(count('subscription_refunds', id), 0)
  truth(`not lab.subscription_refunded(${lit(id)}) and lab.subscription_refund_at(${lit(id)}) is null`)
  assert.equal(lesson(id, null, 'adult', when), 'adult-only')
}

async function deferRefund(id, mode) {
  setTime(jan)
  await expectOffer(id, id, { a: id })
  await approve(id, id)
  let prior
  if (mode === 'extra') {
    prior = firstAttempt(id, id, id + '-first')
    saveNotice(id + '-failed', prior, jan, { status: 'failed' })
    applyNotice(id + '-failed', 'failed')
  }
  const winner = firstAttempt(id, id, id + '-winner')
  saveNotice(id + '-paid', winner, jan, { amount: 20000 })
  applyNotice(id + '-paid')
  const receipt = readScalar(`receipt from lab.captures where order_id=${lit(id)}`)
  const original = receiptSnapshot(id)
  const recheck = `lab.recheck_source_refund(${lit(receipt)})`
  setTime(confirmed)
  truth('available from lab.source_health where id')
  try {
    query('update lab.source_health set available=false where id;')
    assert.equal(readScalar(refundSql(id)), 'saved')
    truth(`lab.refund_state(${lit(receipt)})='full'`)
    checkOriginalRefund(id, receipt)
    noEnd(id, confirmed)
    if (mode === 'recheck') {
      assert.equal(readScalar(recheck), 'f')
      noEnd(id, confirmed)
    }
    setTime(jan15)
  } finally {
    query('update lab.source_health set available=true where id;')
  }
  noEnd(id, jan15)
  return { receipt, original, recheck, prior }
}

async function recoverRefund(duplicateOnly) {
  const id = duplicateOnly ? 'rs66-duplicate' : 'rs66-recheck'
  const { receipt, original, recheck } = await deferRefund(id, duplicateOnly ? 'duplicate' : 'recheck')
  // The first successful match must come from this one entry point alone.
  const match = () => duplicateOnly
    ? assert.equal(readScalar(refundSql(id)), 'duplicate')
    : assert.equal(readScalar(recheck), 't')
  for (const now of [jan15, afterRecheck]) {
    setTime(now)
    match()
    checkOriginalRefund(id, receipt)
    assert.equal(count('subscription_refunds', id), 1)
    truth(`receipt=${lit(receipt)} and confirmed_at=${at(jan15)}
      and lab.subscription_refund_at(order_id)=confirmed_at
      from lab.subscription_refunds where order_id=${lit(id)}`)
    assert.equal(lesson(id, null, 'adult', '2027-01-15 11:59:59+02'), 'adult-only')
    assert.equal(lesson(id, null, 'adult', jan15), '')
    assert.equal(receiptSnapshot(id), original)
  }
}

async function retainedPayment() {
  const id = 'rs66-extra'
  const { receipt, original, recheck, prior } = await deferRefund(id, 'extra')
  const event = id + '-late'
  truth(`not lab.other_payment_retained(${lit(id)})`)
  // The other receipt is only visible after the matching transaction waits.
  await blocked('rs66-extra', async left => {
    assert.equal(await left.one('select ' + saveSql(event, prior, jan, { amount: 20000 }) + ';'), 'saved')
  }, right => right.one('select ' + recheck + ';'), 'f')
  truth(`lab.other_payment_retained(${lit(id)}) and exists (
    select from lab.source_payments where attempt_id=${lit(prior)} and receipt<>${lit(receipt)}
      and status='paid' and amount=20000 and currency='EGP')`)
  noEnd(id, jan15)
  applyNotice(event, 'review')
  setTime(afterRecheck)
  assert.equal(readScalar(recheck), 'f')
  assert.equal(readScalar(refundSql(id)), 'duplicate')
  checkOriginalRefund(id, receipt)
  truth(`refunded_active and needs_review from lab.refund_alerts where receipt=${lit(receipt)}`)
  noEnd(id, afterRecheck)
  assert.equal(count('attempts', id), 2)
  assert.equal(count('captures', id), 1)
  assert.equal(count('grants', id), 1)
  assert.equal(receiptSnapshot(id), original)
}

try {
  await acceptanceBoundary()
  console.log('RESERVATION1366_OK 1 stale-offer-keeps-accepted-order-payable')
  await assistantTerm()
  console.log('RESERVATION1366_OK 2 assistant-repurchase-preserves-track-and-course')
  await consecutiveRefunds()
  console.log('RESERVATION1366_OK 3 two-refunded-months-then-two-new-months')
  await openFreeWindow()
  console.log('RESERVATION1366_OK 4 open-pause-preserves-the-unrefunded-month')
  await recoverRefund(false)
  console.log('RESERVATION1366_OK 5 source-recheck-alone-fixes-cutoff-once')
  await recoverRefund(true)
  console.log('RESERVATION1366_OK 6 duplicate-refund-alone-fixes-cutoff-once')
  await retainedPayment()
  console.log('RESERVATION1366_OK 7 retained-payment-blocks-cutoff-after-lock-wait')
} finally {
  setTime(previousClock)
}
console.log('RESERVATION1366_FINISHED 7')
