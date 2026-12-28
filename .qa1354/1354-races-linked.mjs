// Imported once by the offline runner, after 1350-run in the same Node process.
import assert from 'node:assert/strict'
import {
  query, lit, at, readScalar, setTime, later, expectOffer, approve, transact, blocked,
  firstAttempt, pendingAttempt, beginPayment, orderState, startSql, saveSql,
  saveNotice, applyNotice, receiptSnapshot, grants, count, lesson
} from './1354-month.mjs'

const tied = '2027-01-10 12:02+02'
const beforeExpiry = '2027-01-10 12:19+02'
const afterExpiry = '2027-01-10 12:21+02'
const clock = 'at_time from lab.test_clock where id'
const originalClock = readScalar(clock)
const originalCapacity = Number(readScalar("capacity from lab.coupons where id='half'"))
assert(Number.isSafeInteger(originalCapacity) && originalCapacity > 0)
let passed = 0
const pass = name => console.log('RACE1354_OK', ++passed, name)
const assertReview = (id, attempt, event) => {
  assert.equal(count('reviews', id), 1)
  assert.equal(readScalar(`count(*) from lab.reviews r
    join lab.attempts a on a.order_id=r.order_id and a.receipt=r.receipt
    join lab.events e on e.attempt_id=a.attempt_id and e.receipt=a.receipt
    where r.order_id=${lit(id)} and a.attempt_id=${lit(attempt)} and a.state='failed'
      and e.event_id=${lit(event)} and e.status='paid' and e.outcome='review'
      and r.reason='attempt_conflict' and r.received_at=e.received_at
      and r.paid_at=e.occurred_at and r.amount=e.amount and r.currency=e.currency`), '1')
}

function activated(id, attempt, amount, now) {
  assert.equal(orderState(id, id), 'active')
  assert.equal(count('captures', id), 1)
  assert.equal(grants(id), 1)
  assert.equal(readScalar(`count(*) from lab.captures c
    join lab.attempts a on a.order_id=c.order_id and a.receipt=c.receipt
    join lab.events e on e.attempt_id=a.attempt_id and e.event_id=a.closed_event_id
    where c.order_id=${lit(id)} and a.attempt_id=${lit(attempt)} and a.state='active'
      and c.amount=${amount} and c.currency='EGP' and e.receipt=c.receipt
      and e.status='paid' and e.outcome='active' and e.saved_xid<>e.applied_xid
      and e.occurred_at=c.paid_at and e.amount=c.amount and e.currency=c.currency`), '1')
  assert.equal(lesson(id, null, 'adult', now), 'adult-only')
}

async function failedOnce(id) {
  setTime(later)
  await expectOffer(id, id, { a: id })
  await approve(id, id)
  const first = firstAttempt(id, id, id + '-one')
  saveNotice(id + '-decline', first, later, { status: 'failed' })
  applyNotice(id + '-decline', 'failed')
  assert.equal(orderState(id, id), 'pay')
  setTime(tied)
  return first
}

async function successFirst() {
  const id = 'race1354-success-first'
  const first = await failedOnce(id)
  const second = firstAttempt(id, id, id + '-two')
  saveNotice(id + '-settled', second, tied)
  applyNotice(id + '-settled')
  activated(id, second, 20000, tied)
  assert.equal(count('reviews', id), 0)
  const snapshot = receiptSnapshot(id)
  const arrived = '2027-01-10 12:03+02'
  setTime(arrived)
  saveNotice(id + '-late', first, later)
  assert.equal(receiptSnapshot(id), snapshot)
  applyNotice(id + '-late', 'review')
  assertReview(id, first, id + '-late')
  assert.equal(receiptSnapshot(id), snapshot)
  assert.equal(readScalar(`received_at=${at(arrived)} and received_at>
    (select activated_at from lab.orders where id=${lit(id)})
    from lab.events where event_id=${lit(id + '-late')}`), 't')
  assert.deepEqual(beginPayment(id, id, id + '-three'),
    { attempt_id: null, state: 'active', created: false })
  assert.equal(count('attempts', id), 2)
  activated(id, second, 20000, arrived)
  pass('confirmed-second-before-late-first')
}

async function raceRetry(startFirst) {
  const id = startFirst ? 'race1354-start-first' : 'race1354-notice-first'
  const first = await failedOnce(id)
  const event = id + '-late'
  const start = s => s.one('select to_jsonb(s) ' + startSql(id, id, id + '-two') + ';')
  const save = s => s.one('select ' + saveSql(event, first, later) + ';')
  let second
  if (startFirst) {
    await blocked(id, async s => {
      const row = JSON.parse(await start(s))
      assert.equal(row.created, true)
      assert.equal(row.state, 'pending')
      second = row.attempt_id
      assert(second && second !== first)
    }, save, 'saved')
    assert.equal(pendingAttempt(id, id), second)
    assert.equal(readScalar(`a.started_at=e.received_at and a.receipt<>e.receipt
      from lab.events e cross join lab.attempts a where e.event_id=${lit(event)}
        and a.attempt_id=${lit(second)}`), 't')
  } else {
    await blocked(id, async s => assert.equal(await save(s), 'saved'), async s => {
      const row = JSON.parse(await start(s))
      assert.deepEqual(row, { attempt_id: null, state: 'pending', created: false })
      return 'blocked-before-apply'
    }, 'blocked-before-apply')
    assert.equal(pendingAttempt(id, id), '')
  }
  assert.equal(readScalar(`received_at=${at(tied)} and outcome='pending'
    from lab.events where event_id=${lit(event)}`), 't')
  assert.equal(count('reviews', id), 0)
  assert.equal(orderState(id, id), 'pending')
  applyNotice(event, 'review')
  assertReview(id, first, event)
  assert.deepEqual(beginPayment(id, id, id + '-three'),
    { attempt_id: null, state: 'review', created: false })
  assert.equal(count('attempts', id), startFirst ? 2 : 1)
  assert.equal(grants(id), 0)
  assert.equal(count('captures', id), 0)
  assert.equal(lesson(id, null, 'adult', tied), '')
  if (startFirst) {
    assert.equal(pendingAttempt(id, id), second)
    saveNotice(id + '-paid', second, tied)
    applyNotice(id + '-paid')
    activated(id, second, 20000, tied)
    assertReview(id, first, event)
  } else {
    assert.equal(orderState(id, id), 'review')
  }
  pass(id)
}

const occupied = () => Number(readScalar("count(*) from lab.uses where coupon_id='half'"))
const owns = id => readScalar(`lab.holds_coupon(${lit(id)},${lit(id)},'half')`)
const slot = id => readScalar(`slot_no||':'||generation from lab.held_slots where order_id=${lit(id)}`)
const advance = async s => {
  assert.equal(await s.one(`update lab.test_clock set at_time=${at(afterExpiry)} where id;
    select at_time=${at(afterExpiry)} from lab.test_clock where id;`), 't')
}

async function raceCoupon(startFirst) {
  const tag = startFirst ? 'race1354-start-before-move' : 'race1354-move-before-start'
  const holder = tag + '-owner'
  const buyer = tag + '-buyer'
  // Earlier cases keep their consumed claims. Only one more seat is available.
  const capacity = occupied() + 1
  assert(capacity <= originalCapacity)
  query(`update lab.coupons set capacity=${capacity} where id='half';`)
  setTime(later)
  await expectOffer(holder, holder, { a: holder }, 'HALF')
  await approve(holder, holder)
  assert.equal(occupied(), capacity)
  assert.equal(owns(holder), 't')
  const original = slot(holder)
  assert(original)
  setTime(beforeExpiry)
  await expectOffer(buyer, buyer, { a: buyer }, 'HALF')
  assert.equal(orderState(holder, holder), 'pay')
  assert.equal(orderState(buyer, buyer), 'offered')
  const start = s => s.one('select to_jsonb(s) ' + startSql(holder, holder, tag + '-start') + ';')
  const move = async s => {
    // Observe the real post-lock pricing ticket without changing input or result.
    let observed
    const result = await transact({
      async one(sql) {
        const answer = await s.one(sql)
        if (sql.includes('lab.lock_selection(')) observed = JSON.parse(answer).at
        return answer
      }
    }, buyer, buyer)
    assert.equal(Date.parse(observed), Date.parse('2027-01-10T12:21:00+02:00'))
    return result
  }
  const beforeCommit = async s => {
    assert.equal(await s.one(`select at_time=${at(beforeExpiry)} from lab.test_clock where id;`), 't')
  }
  let attempt
  // Stage the clock in the winning transaction. The waiter cannot observe
  // the new time or its competitor's writes until that transaction commits.
  if (startFirst) {
    await blocked(tag, async s => {
      const row = JSON.parse(await start(s))
      assert.equal(row.created, true)
      assert.equal(row.state, 'pending')
      attempt = row.attempt_id
      assert(attempt)
      await advance(s)
    }, async s => {
      await beforeCommit(s)
      return move(s)
    }, 'unavailable')
    assert.equal(slot(holder), original)
    assert.equal(owns(holder), 't')
    assert.equal(orderState(holder, holder), 'pending')
    assert.equal(pendingAttempt(holder, holder), attempt)
    assert.equal(orderState(buyer, buyer), 'offered')
    assert.equal(owns(buyer), 'f')
    assert.equal(count('attempts', buyer), 0)
    assert.equal(count('coupon_slots', buyer), 0)
    assert.equal(readScalar(`a.started_at=${at(beforeExpiry)} and a.started_at<o.payment_until
      and o.payment_until<${at(afterExpiry)} from lab.attempts a join lab.orders o on o.id=a.order_id
      where a.attempt_id=${lit(attempt)}`), 't')
    saveNotice(tag + '-success', attempt, beforeExpiry)
    applyNotice(tag + '-success')
    activated(holder, attempt, 10000, afterExpiry)
    assert.equal(slot(holder), original)
  } else {
    await blocked(tag, async s => {
      await advance(s)
      assert.equal(await move(s), 'accepted')
    }, async s => {
      await beforeCommit(s)
      const row = JSON.parse(await start(s))
      assert.deepEqual(row, { attempt_id: null, state: 'expired', created: false })
      return 'expired'
    }, 'expired')
    assert.equal(orderState(holder, holder), 'expired')
    assert.equal(owns(holder), 'f')
    assert.equal(count('attempts', holder), 0)
    assert.equal(count('captures', holder), 0)
    assert.equal(grants(holder), 0)
    assert.equal(owns(buyer), 't')
    assert.equal(readScalar(`prev.slot_no=newer.slot_no and newer.generation=prev.generation+1
      and newer.assigned_at=${at(afterExpiry)} from lab.coupon_slots prev
      join lab.held_slots newer using(coupon_id)
      where prev.order_id=${lit(holder)} and newer.order_id=${lit(buyer)}`), 't')
    const current = firstAttempt(buyer, buyer, tag + '-new')
    saveNotice(tag + '-success', current, afterExpiry)
    applyNotice(tag + '-success')
    activated(buyer, current, 10000, afterExpiry)
    assert.equal(owns(buyer), 't')
  }
  assert.equal(occupied(), capacity)
  assert.equal(count('captures', holder) + count('captures', buyer), 1)
  assert.equal(grants(holder) + grants(buyer), 1)
  assert.equal(count('reviews', holder) + count('reviews', buyer), 0)
  pass(tag)
}

try {
  await successFirst()
  await raceRetry(true)
  await raceRetry(false)
  await raceCoupon(true)
  await raceCoupon(false)
  assert.equal(passed, 5)
} finally {
  query(`update lab.coupons set capacity=${originalCapacity} where id='half';`)
  setTime(originalClock)
}
assert.equal(readScalar("capacity from lab.coupons where id='half'"), String(originalCapacity))
assert.equal(readScalar(clock), originalClock)
console.log('RACE1354_FINISHED', passed)
