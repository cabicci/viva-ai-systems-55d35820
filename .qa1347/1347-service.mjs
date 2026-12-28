// Isolated browser lab. The fixture import completes its original assertions first.
// Only offers and the restricted call dispatcher cross the page boundary.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { priceSelection } from './1345-price.ts'
import {
  query, lit, at, readScalar, request, paid, lesson, child, setTime, later, jan,
  grants, count, receiptSnapshot, expectOffer, approve, session, jsonValue, paySql
} from './1346-month.mjs'

const fields = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) &&
  Object.keys(v).every(k => keys.includes(k))
const unavailable = () => ({ status: 'unavailable' })
const denied = () => ({ allowed: false, text: '' })
const now = () => readScalar('at_time::text from lab.test_clock where id')
const readJSON = sql => JSON.parse(readScalar(sql))

export async function makeJourney(index, locale) {
  assert(Number.isInteger(index) && index >= 0 && index < 8)
  assert(['ar-EG', 'ar-MSA', 'ar-Gulf', 'en'].includes(locale))
  const en = locale === 'en'
  const payer = 'ui-parent-' + index
  const prior = 'ui-prior-' + index
  const u = lit(payer)
  const dismissed = new Map()
  const nextOrder = () => 'ui-month-' + index + '-' + (dismissed.size + 1)
  let order = nextOrder()
  const adult = en ? 'AI' : 'الذكاء الاصطناعي'
  const kids = en ? 'Kids' : 'الأطفال'
  const first = en ? 'Child 1' : 'الطفل الأول'
  const second = en ? 'Child 2' : 'الطفل الثاني'
  const profiles = [
    { key: 'self', person: payer, name: adult, product: 'a', label: en ? 'Open my lesson' : 'افتح درسي' },
    { key: 'first', person: 'ui-child-one-' + index, name: first, product: 'b',
      label: en ? 'Open lesson for Child 1' : 'افتح درس الطفل الأول' },
    { key: 'second', person: 'ui-child-two-' + index, name: second, product: 'b',
      label: en ? 'Open lesson for Child 2' : 'افتح درس الطفل الثاني' }
  ]
  const beneficiaries = profiles.slice(1).map((p, i) => ({ id: 'profile-' + index + '-' + i, name: p.name }))
  const money = minor => {
    assert(Number.isSafeInteger(minor) && minor >= 0)
    return String(minor / 100) + (en ? ' EGP' : ' ج.م')
  }
  const format = new Intl.DateTimeFormat(en ? 'en-GB' : 'ar-EG', {
    timeZone: 'Africa/Cairo', day: 'numeric', month: 'long', year: 'numeric'
  })
  const date = t => format.format(new Date(t))

  // The runner finishes each journey before advancing this shared fixture clock.
  for (const p of profiles.slice(1)) child(payer, p.person)
  setTime(jan)
  try {
    await expectOffer(payer, prior, { b: profiles[1].person })
    await approve(payer, prior)
    paid(payer, prior, Number(readScalar('total_minor from lab.orders where id=' + lit(prior))), jan)
  } finally {
    setTime(later)
  }
  const source = readJSON('snapshot from lab.catalog where id')
  const amount = id => {
    const matches = source.items.filter(x => x.id === id && x.enabled && x.term === 'month' &&
      x.market === 'EG' && x.currency === 'EGP' && x.kind === 'track')
    assert.equal(matches.length, 1)
    return matches[0].amountMinor
  }
  assert.equal(amount('b'), amount('b2'))
  function resume(key) {
    if (key !== 'first') return denied()
    const text = lesson(payer, profiles[1].person, 'junior', now())
    return text ? { allowed: true, text } : denied()
  }
  const offers = {
    version: 'month-' + index, familyContext: randomUUID(), tracksUpdating: false,
    tracks: ['a', 'b'].map(id => ({
      id, name: id === 'a' ? adult : kids, line: id === 'a' ? 'ai' : 'kids',
      descriptions: { month: en ? 'One month' : 'شهر واحد', year: '' },
      offers: { month: 'available', year: 'unavailable' },
      priceTexts: { month: money(amount(id)) + (id === 'a' ? '' : en ? ' per child' : ' لكل طفل'), year: '' },
      hasAccess: id === 'b' && resume('first').allowed,
      ...(id === 'b' ? { beneficiaries: structuredClone(beneficiaries) } : {})
    })),
    courses: [], assistantOptions: [], assistantWallets: []
  }

  // b2 is a private fixture alias, never an input from the screen. The sibling
  // example is separate from the adult + child bundle. No three-seat pricing.
  function resolve(choice) {
    if (!fields(choice, ['view','period','tracks']) || choice.view !== 'tracks' ||
        choice.period !== 'month' || !Array.isArray(choice.tracks) ||
        choice.tracks.length < 1 || choice.tracks.length > 2) return null
    const targets = {}
    for (const row of choice.tracks) {
      if (!fields(row, ['id','beneficiaryId'])) return null
      if (row.id === 'a' && row.beneficiaryId === undefined && !targets.a) {
        targets.a = payer
      } else if (row.id === 'b') {
        const i = beneficiaries.findIndex(x => x.id === row.beneficiaryId)
        if (i < 0 || targets.b === profiles[i+1].person) return null
        targets[targets.b ? 'b2' : 'b'] = profiles[i+1].person
      } else return null
    }
    return targets
  }

  // No drafts are written while boxes are toggled. The fixture has no free
  // windows. Its estimate uses the same grant calendar and verified balance.
  async function estimate(targets) {
    const tx = session('preview-' + index)
    try {
      const map = jsonValue(targets)
      const ticket = JSON.parse(await tx.one(`select coalesce((select
        jsonb_build_object('catalog',catalog,'at',at_time)
        from lab.lock_selection(${u},${lit(order)},${map})),'null'::jsonb);`))
      if (!ticket) return null
      const q = priceSelection(ticket.catalog, { ids: Object.keys(targets) }, {
        person: payer, market: 'EG', currency: 'EGP', nowMs: Date.parse(ticket.at)
      }, targets)
      if (!q.ok || q.coupon !== null || q.totalMinor <= 0) return null
      const t = at(ticket.at)
      const periods = JSON.parse(await tx.one(`select coalesce(jsonb_object_agg(x->>'id',
        jsonb_build_object('start',p.starts_at,'end',p.ends_at)),'{}'::jsonb)
        from jsonb_array_elements(${jsonValue(q.lines)}) x
        left join lateral lab.balance(x->>'beneficiaryId',x->>'productId') g on true
        cross join lateral lab.grant_period(g.ends_at,g.chain_anchor,g.chain_months,
          x->>'term',${t},${t}) p where not exists(select from lab.windows);`))
      if (Object.keys(periods).length !== q.lines.length) return null
      return { q, periods, at: ticket.at }
    } finally {
      try { await tx.end(false) } finally { tx.stop() }
    }
  }
  const profile = line => {
    const p = profiles.find(x => x.person === line.beneficiaryId && x.product === line.productId)
    assert(p)
    return p
  }
  const identity = p => p.key === 'self' ? { id: p.key, name: adult }
    : { id: p.key, name: kids, beneficiaryName: p.name }
  const range = period => date(period.start) + ' – ' + date(period.end)
  const seen = new Set()
  let current = null, reviewed = null, activated = false

  async function quote(input) {
    const requestId = input?.requestId
    const fail = { status: 'error', requestId: typeof requestId === 'string' ? requestId : '' }
    if (!fields(input, ['requestId','locale','choice','couponCode']) || input.locale !== locale ||
        typeof requestId !== 'string' || !/^[a-f0-9-]{36}-[0-9]+$/i.test(requestId) ||
        (input.couponCode !== undefined && input.couponCode !== '')) return fail
    if (current?.requestId === requestId) {
      return isDeepStrictEqual(input.choice, current.choice) ? current.response : fail
    }
    if (reviewed || seen.has(requestId)) return fail
    current = null
    seen.add(requestId)
    const targets = resolve(input.choice)
    if (!targets) return fail
    const result = await estimate(targets)
    if (!result) return fail
    const { q, periods } = result
    const response = {
      status: 'ready', requestId, locale, choice: input.choice, dueNowText: money(q.totalMinor),
      lines: q.bundleDiscountMinor ? [
        (en ? 'Before discount ' : 'قبل الخصم ') + money(q.originalMinor),
        (en ? 'Bundle discount ' : 'خصم التجميع ') + money(q.bundleDiscountMinor)
      ] : [],
      items: q.lines.map(line => {
        const person = profile(line)
        return {
          id: person.key, name: person.key === 'self' ? adult : kids + ' · ' + person.name,
          priceText: money(line.renewalMinor), dateText: date(periods[line.id].end), status: 'needsConsent'
        }
      })
    }
    current = { ...result, targets, choice: input.choice, requestId, response }
    return response
  }

  async function review(input) {
    if (!current || !fields(input, ['requestId','choice','pathName']) ||
        (input.pathName !== undefined && input.pathName !== '') ||
        input.requestId !== current.requestId || !isDeepStrictEqual(input.choice, current.choice)) {
      return unavailable()
    }
    if (reviewed) return reviewed.data
    if (await request(payer, order, { targets: current.targets }) !== 'offered') return unavailable()
    const saved = readJSON(`jsonb_build_object('q',quote,'at',offered_at,'amount',total_minor)
      from lab.orders where id=${lit(order)} and student=${u} and state='offered'`)
    if (!isDeepStrictEqual(saved.q, current.q) || saved.amount !== current.q.totalMinor ||
        Date.parse(saved.at) !== Date.parse(current.at)) return unavailable()
    const data = {
      status: 'review', reference: randomUUID(), dueTodayText: money(saved.amount),
      items: saved.q.lines.map(line => ({
        ...identity(profile(line)), durationText: en ? 'One month' : 'شهر واحد',
        dateText: range(current.periods[line.id]),
        ...(line.originalMinor !== line.finalMinor ? { priceBeforeText: money(line.originalMinor) } : {}),
        priceText: money(line.finalMinor)
      }))
    }
    reviewed = { data, q: saved.q, amount: saved.amount, started: false }
    return data
  }

  // An unconfirmed offer stays untouched. Its opaque reference cannot be reused.
  function dismiss(reference) {
    if (!reviewed || reviewed.started || reference !== reviewed.data.reference) return unavailable()
    dismissed.set(reference, { id: order, snapshot: receiptSnapshot(order) })
    reviewed = null
    order = nextOrder()
    return { status: 'dismissed' }
  }

  // Access dates come from the activated beneficiaries' actual period rows.
  function dates() {
    return readJSON(`coalesce(jsonb_object_agg(l.item_id,jsonb_build_object(
      'person',l.student,'start',p.starts_at,'end',p.ends_at)), '{}'::jsonb)
      from lab.orders o join lab.lines l on l.order_id=o.id
      cross join lateral lab.periods(l.student,l.product_id,true) p
      where o.id=${lit(order)} and o.student=${u} and o.state='active'
        and p.order_id=l.order_id and p.status='timed'`)
  }
  async function confirm(reference) {
    if (!reviewed || dismissed.has(reference) || reference !== reviewed.data.reference) return unavailable()
    reviewed.started = true
    let phase = await request(payer, order)
    if (phase === 'accepted') {
      const sql = paySql(payer, order, reviewed.amount, now())
      phase = readScalar(sql)
      if (phase === 'active') {
        const before = receiptSnapshot(order)
        assert.equal(readScalar(sql), 'active')
        assert.equal(receiptSnapshot(order), before)
      }
    }
    if (phase !== 'active') {
      return { status: ['busy','review','expired','pending'].includes(phase) ? phase : 'unavailable' }
    }
    const rows = dates()
    const lines = reviewed.q.lines
    if (lines.some(line => rows[line.id]?.person !== line.beneficiaryId ||
        !rows[line.id].start || !rows[line.id].end)) return { status: 'review' }
    activated = true
    return {
      status: 'active',
      items: lines.map(line => ({
        ...identity(profile(line)), status: 'temporary',
        startText: date(rows[line.id].start), endText: date(rows[line.id].end)
      })),
      lessons: lines.map(line => {
        const p = profile(line)
        return { id: p.key, label: p.label }
      })
    }
  }

  function open(key) {
    if (!activated) return denied()
    const p = reviewed.q.lines.map(profile).find(v => v.key === key)
    if (!p) return denied()
    const own = p.key === 'self'
    const text = lesson(payer, own ? null : p.person, own ? 'adult' : 'junior', now())
    return text ? { allowed: true, text } : denied()
  }

  async function dispatch(op, input) {
    switch (op) {
      case 'quote': return quote(input)
      case 'review': return review(input)
      case 'dismiss': return dismiss(input)
      case 'resume': return activated ? denied() : resume(input)
      case 'confirm': return confirm(input)
      case 'open': return open(input)
      default: return unavailable()
    }
  }
  let ready = Promise.resolve()
  async function call(op, payload) {
    const copy = structuredClone(payload)
    const result = ready.then(() => dispatch(op, copy))
    ready = result.then(() => undefined, () => undefined)
    return structuredClone(await result)
  }

  async function verify() {
    await ready
    assert(activated && reviewed)
    const siblings = index % 2 === 0
    const amountDue = siblings ? 60000 : 40000
    assert.equal(reviewed.amount, amountDue)
    assert.equal(reviewed.q.bundleDiscountMinor, siblings ? 0 : 10000)
    assert(dismissed.size > 0)
    assert.equal(offers.tracks[0].hasAccess, false)
    assert.equal(offers.tracks[1].hasAccess, true)
    const committed = receiptSnapshot(order)
    for (const [reference, old] of dismissed) {
      assert.deepEqual(await call('confirm', reference), unavailable())
      assert.equal(receiptSnapshot(order), committed)
      assert.equal(receiptSnapshot(old.id), old.snapshot)
      assert.equal(readScalar(`count(*) from lab.orders where id=${lit(old.id)} and student=${u}
        and state='offered' and accepted_at is null and activated_at is null`), '1')
      assert.equal(count('captures', old.id), 0)
      assert.equal(count('reviews', old.id), 0)
      assert.equal(count('uses', old.id), 0)
      assert.equal(grants(old.id), 0)
    }
    const initial = dismissed.values().next().value
    assert.equal(readScalar(`count(*)=1 and bool_and(student=${lit(profiles[1].person)}
      and product_id='b') from lab.lines where order_id=${lit(initial.id)}`), 't')
    assert.equal(readScalar(`count(*) from lab.orders where student=${u} and id<>${lit(prior)}
      and (accepted_at is not null or state in ('accepted','active'))`), '1')
    assert.equal(readScalar(`count(*) from lab.orders o join lab.captures c on c.order_id=o.id
      where o.student=${u} and o.id<>${lit(prior)}`), '1')
    assert.equal(readScalar(`count(*) from lab.orders o join lab.captures c on c.order_id=o.id
      where o.student=${u} and o.id=${lit(order)} and o.state='active' and c.amount=o.total_minor
        and c.amount=${amountDue} and c.currency='EGP' and c.paid_at=${at(later)}`), '1')
    assert.equal(count('captures', order), 1)
    assert.equal(count('reviews', order), 0)
    assert.equal(count('uses', order), 0)
    assert.equal(grants(order), 2)
    assert.equal(grants(prior), 1)
    const expected = siblings ? [profiles[1], profiles[2]] : [profiles[0], profiles[1]]
    const rows = dates()
    assert.equal(Object.keys(rows).length, 2)
    for (const p of expected) {
      const line = reviewed.q.lines.find(x => profile(x) === p)
      assert(line)
      const row = rows[line.id]
      assert.equal(row.person, p.person)
      const extended = p.key === 'first'
      assert.equal(Date.parse(row.start), Date.parse(extended ? '2027-02-01T12:00:00+02:00' : '2027-01-10T12:00:00+02:00'))
      assert.equal(Date.parse(row.end), Date.parse(extended ? '2027-03-01T12:00:00+02:00' : '2027-02-10T12:00:00+02:00'))
      assert.deepEqual(await call('open', p.key), {
        allowed: true, text: p.key === 'self' ? 'adult-only' : 'child-only'
      })
    }
    const original = receiptSnapshot(order)
    const other = siblings ? 'second' : 'self'
    assert.deepEqual(await call('open', siblings ? 'self' : 'second'), denied())
    // At this boundary the prior month alone cannot open the first child's lesson.
    setTime('2027-02-01 12:00+02')
    try {
      assert.deepEqual(await call('open', 'first'), { allowed: true, text: 'child-only' })
      query(`update lab.child_links set consented=false where payer=${u} and child=${lit(profiles[1].person)};`)
      assert.deepEqual(await call('open', 'first'), denied())
      assert.equal((await call('open', other)).allowed, true)
      assert.equal(receiptSnapshot(order), original)
    } finally {
      setTime(later)
    }
  }
  return { offers, call, verify }
}
