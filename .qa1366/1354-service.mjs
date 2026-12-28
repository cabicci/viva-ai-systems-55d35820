// Isolated browser lab. The fixture import completes its original assertions first.
// Only offers and the restricted call dispatcher cross the page boundary.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { priceSelection } from './1345-price.ts'
import {
  query, lit, at, readScalar, request, paid, lesson, child, setTime, later, jan,
  grants, count, receiptSnapshot, expectOffer, approve, session, jsonValue,
  pendingAttempt, orderState, beginPayment, saveNotice, applyNotice
} from './1354-month.mjs'

const fields = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) &&
  Object.keys(v).every(k => keys.includes(k))
const unavailable = () => ({ status: 'unavailable' })
const denied = () => ({ allowed: false, text: '' })
const now = () => readScalar('at_time::text from lab.test_clock where id')
const readJSON = sql => JSON.parse(readScalar(sql))

export async function makeJourney(index, locale) {
  return buildJourney(index, locale, request)
}

// Only the host-side lost-response check supplies a different delivery path.
async function buildJourney(index, locale, submit) {
  assert(Number.isInteger(index) && index >= 0 && index <= 19)
  assert(['ar-EG', 'ar-MSA', 'ar-Gulf', 'en'].includes(locale))
  const en = locale === 'en'
  const payer = 'ui-parent-' + index
  const prior = 'ui-prior-' + index
  const u = lit(payer)
  const dismissed = new Map()
  const retired = new Set()
  let sequence = 0
  const nextOrder = () => 'ui-month-' + index + '-' + (++sequence)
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
  const familyContext = randomUUID()
  const offers = {
    version: 'month-' + index, familyContext, tracksUpdating: false,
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
        jsonb_build_object('start',p.starts_at,'end',p.ends_at,'parent',g.order_id)),'{}'::jsonb)
        from jsonb_array_elements(${jsonValue(q.lines)}) x
        left join lateral lab.term_balance(x->>'beneficiaryId',x->>'productId') g on true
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
  let current = null, reviewed = null, permit = null
  let late = false

  async function quote(input) {
    const requestId = input?.requestId
    const fail = { status: 'error', requestId: typeof requestId === 'string' ? requestId : '' }
    if (!fields(input, ['requestId','locale','choice','couponCode']) || input.locale !== locale ||
        typeof requestId !== 'string' || !/^[a-f0-9-]{36}-[0-9]+$/i.test(requestId) ||
        (input.couponCode !== undefined && input.couponCode !== '')) return fail
    if (ownedOrder()) return fail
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
    if (ownedOrder() || !current || !fields(input, ['requestId','choice','pathName']) ||
        (input.pathName !== undefined && input.pathName !== '') ||
        input.requestId !== current.requestId || !isDeepStrictEqual(input.choice, current.choice)) {
      return unavailable()
    }
    if (reviewed) return reviewed.data
    if (await request(payer, order, { targets: current.targets }) !== 'offered') return unavailable()
    const saved = readJSON(`jsonb_build_object('q',quote,'at',offered_at,'amount',total_minor,
        'terms',(select jsonb_object_agg(item_id,term_parent_id) from lab.lines where order_id=${lit(order)}))
      from lab.orders where id=${lit(order)} and student=${u} and state='offered'`)
    if (!saved.terms || current.q.lines.some(line => saved.terms[line.id] !== current.periods[line.id].parent)) {
      // The previously shown dates no longer apply. Never authorize that draft.
      current = null
      order = nextOrder()
      return unavailable()
    }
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
    reviewed = { id: order, data, q: saved.q, amount: saved.amount, started: false }
    return data
  }

  // An unconfirmed offer stays untouched. Its opaque reference cannot be reused.
  function dismiss(reference) {
    if (!reviewed || reviewed.started || ownedOrder() || reference !== reviewed.data.reference) return unavailable()
    dismissed.set(reference, { id: order, snapshot: receiptSnapshot(order) })
    reviewed = null
    order = nextOrder()
    return { status: 'dismissed' }
  }

  // Access dates come from the activated beneficiaries' actual period rows.
  function dates(id) {
    return readJSON(`coalesce(jsonb_object_agg(l.item_id,jsonb_build_object(
      'person',l.student,'start',p.starts_at,'end',p.ends_at)), '{}'::jsonb)
      from lab.orders o join lab.lines l on l.order_id=o.id
      cross join lateral lab.periods(l.student,l.product_id,true) p
      where o.id=${lit(id)} and o.student=${u} and o.state='active'
        and p.order_id=l.order_id and p.status='timed'`)
  }
  // The host session, not the page, pins the accepted order. Older orders
  // remain in the ledger and may block a new purchase independently.
  // A refund ends this purchase's access, never the historical receipt.
  // A conflicting notice can require review without resurrecting the old grant.
  const returnedProof = `lab.subscription_refunded(o.id)
    and lab.capture_proven(o.id)
    and exists (select from lab.captures c where c.order_id=o.id
      and c.amount=o.total_minor and c.currency=o.currency and c.currency='EGP')
    and not lab.charge_unresolved(o.id)`

  async function leaveReturned(row, reference) {
    const id = lit(row.id)
    const tx = session('returned-' + index)
    try {
      const locked = await tx.one(`select exists(select from lab.lock_purchase(${u},${id},null,'settle',null) w where w.linked);`)
      const clear = locked === 't' && await tx.one(`select exists(select from lab.orders o
        where o.student=${u} and o.id=${id} and o.state='active' and o.accepted_at is not null
          and o.quote=${jsonValue(reviewed.q)} and (${returnedProof})
          and not exists(select from lab.orders p where lab.same_purchase(p.id,o.id)
            and (lab.charge_unresolved(p.id) or
                 (p.state='accepted' and not lab.retired_charge(p.id)
                  and p.payment_until>(select at_time from lab.test_clock where id)))));`) === 't'
      await tx.end(clear)
      if (!clear || !matchesReview(row) || order !== row.id ||
          reviewed.data.reference !== reference) return unavailable()
      retired.add(row.id)
      permit = reviewed = current = null
      order = nextOrder()
      return { status: 'empty' }
    } finally { tx.stop() }
  }

  function ownedOrder() {
    const rows = readJSON(`coalesce(jsonb_agg(jsonb_build_object(
      'id',o.id,'state',lab.order_status(${u},o.id),'q',o.quote,'amount',o.total_minor,
      'otherAmountInReview',exists(select from lab.refund_alerts x where x.order_id=o.id and x.refunded_active),
      'ended',lab.subscription_refunded(o.id),
      'clearReturn',(${returnedProof}),
      'capture',(select jsonb_build_object('amount',c.amount,'paidAt',c.paid_at)
        from lab.captures c where c.order_id=o.id and c.amount=o.total_minor
          and c.currency=o.currency and c.currency='EGP' and lab.capture_proven(o.id) is true),
      'linked',not exists (
        select from lab.lines l where l.order_id=o.id and l.student<>o.student and not exists (
          select from lab.child_links c where c.payer=o.student and c.child=l.student
            and c.consented and c.active and c.level=l.target_level)),
      'attempts',coalesce((select jsonb_agg(jsonb_build_object(
        'permitId',a.start_key,'failed',a.state='failed')
        order by a.started_at,a.state<>'failed',a.start_key)
        from lab.attempts a where a.order_id=o.id and a.student=o.student), '[]'::jsonb)
      )), '[]'::jsonb) from lab.orders o
      where o.student=${u} and o.id=${lit(order)} and o.accepted_at is not null`)
    const visible = rows.filter(r => !retired.has(r.id) || (r.state !== 'expired' && r.ended !== true))
    if (visible.length === 0) return null
    if (visible.length !== 1) return { state: 'unavailable' }
    const row = visible[0]
    row.failed = row.attempts.filter(a => a.failed).length
    return row
  }

  // The host session retains the review reference across page reloads.
  // Only recover it for the same committed order, family and reviewed quote.
  function matchesReview(row) {
    return reviewed?.started && row?.linked === true && row.id === reviewed.id &&
      offers.familyContext === familyContext && isDeepStrictEqual(row.q, reviewed.q)
  }

  // A submitted quote may have no accepted order. Never infer failure from
  // silence. Only retire a definitively rejected draft with no payment history.
  function attemptedDraft() {
    if (!reviewed?.started || reviewed.id !== order || offers.familyContext !== familyContext) return null
    const hold = { ...scope(), attempts: [] }
    if (!reviewed.declined) return {status:'pending', ...hold}
    const state = readScalar(`case
      when exists (select from lab.attempts where order_id=o.id)
        or exists (select from lab.captures where order_id=o.id)
        or exists (select from lab.grants where order_id=o.id)
        or lab.charge_unresolved(o.id) then 'pending'
      when o.state='expired' then 'expired'
      when exists (select from lab.lines wanted join lab.lines held using(product_id,student)
        where wanted.order_id=o.id and lab.charge_unresolved(held.order_id)) then 'busy'
      when exists (select from lab.orders other where other.id<>o.id and other.state='accepted'
        and ((other.payment_until>c.at_time and not lab.retired_charge(other.id)) or lab.charge_unresolved(other.id))
        and ((other.student=o.student and other.coupon_id=o.coupon_id) or lab.same_purchase(o.id,other.id)))
        then 'busy'
      else 'expired' end
      from lab.orders o cross join lab.test_clock c
      where c.id and o.student=${u} and o.id=${lit(order)} and o.accepted_at is null
        and o.state in ('offered','expired','cancelled') and o.quote=${jsonValue(reviewed.q)}`)
    if (state === 'busy') return { status: 'busy', canReselect: true, ...hold }
    return { status: state === 'expired' ? 'expired' : 'pending', ...hold }
  }

  async function retireDraft(reference, timeoutOnly = false) {
    const draft = attemptedDraft()
    if (!draft || reference !== draft.orderReference || draft.attempts.length ||
        !current || !isDeepStrictEqual(current.q, reviewed.q)) return false
    if (timeoutOnly) {
      if (reviewed.declined || draft.status !== 'pending') return false
    } else if (!reviewed.declined || !(draft.status === 'expired' ||
               (draft.status === 'busy' && draft.canReselect === true))) return false
    const id = lit(reviewed.id)
    const tx = session('retire-' + index)
    try {
      // Wait for any acceptance writer, then check the committed row in a fresh statement.
      const locked = await tx.one(`select exists(select from
        lab.lock_purchase(${u},${id},null,'cancel',null) w
        where w.targets=${jsonValue(current.targets)});`)
      // Dropping a draft does not require permission to buy for the child.
      const ended = locked === 't' && await tx.one(`with eligible as (
        select o.id, o.state from lab.orders o
        where o.student=${u} and o.id=${id} and o.quote=${jsonValue(reviewed.q)}
          and (${!timeoutOnly} or o.expires_at <= (select at_time from lab.test_clock where id))
          and o.state in ('offered','expired') and o.accepted_at is null and o.activated_at is null
          and not exists (select from lab.attempts where order_id=o.id)
          and not exists (select from lab.captures where order_id=o.id)
          and not exists (select from lab.grants where order_id=o.id)
          and not lab.charge_unresolved(o.id)
      ), ended as (
        update lab.orders o set state='expired' from eligible e
        where o.id=e.id and e.state='offered' returning o.id
      ) select exists(select from ended) or exists(select from eligible where state='expired');`) === 't'
      const clear = ended && offers.familyContext === familyContext &&
        reviewed.id === order && reviewed.data.reference === reference
      await tx.end(clear)
      return clear
    } finally { tx.stop() }
  }

  async function recoverSubmission() {
    const row = ownedOrder()
    if (row || !reviewed?.started || reviewed.declined) return status(row)
    // This cheap read only decides whether to wait for the writer. An accepted
    // order wins even when its commit becomes visible during that wait.
    const due = readScalar(`exists(select from lab.orders o cross join lab.test_clock c
      where c.id and o.id=${lit(order)} and o.student=${u} and o.expires_at<=c.at_time)`)
    if (due !== 't') return status(null)
    if (await retireDraft(reviewed.data.reference, true)) reviewed.declined = true
    return status()
  }

  async function choose(reference) {
    const row = ownedOrder()
    if (!row) {
      if (!await retireDraft(reference)) return unavailable()
      permit = reviewed = current = null
      order = nextOrder()
      return {status:'empty'}
    }
    if (!matchesReview(row) || reference !== reviewed.data.reference) return unavailable()
    if (row.state === 'active' && row.ended === true && row.clearReturn === true && row.capture) {
      return leaveReturned(row,reference)
    }
    if (row.state !== 'expired') return unavailable()
    const id = lit(row.id)
    const clear = readScalar(`lab.order_status(${u},${id})='expired'
      and not exists (select from lab.captures where order_id=${id})
      and not exists (select from lab.orders o
        where (o.id=${id} or lab.same_purchase(o.id,${id}))
          and (lab.charge_unresolved(o.id) or lab.open_review(o.id)
            or (o.state='accepted' and not lab.retired_charge(o.id) and o.payment_until>(select at_time from lab.test_clock where id))))`)
    if (clear !== 't') return unavailable()
    // Retire only this session's selection. Keep the full order and every attempt.
    retired.add(row.id)
    permit = reviewed = current = null
    order = nextOrder()
    return { status: 'empty' }
  }

  function scope() {
    return { orderReference: reviewed.data.reference, context: familyContext }
  }

  function status(row = ownedOrder()) {
    if (!row) return attemptedDraft() ?? { status: 'empty' }
    if (!matchesReview(row)) return unavailable()
    const history = { ...scope(), attempts: row.attempts }
    if (row.state === 'pay') {
      if (permit?.order !== row.id || permit.failed !== row.failed) {
        permit = { order: row.id, failed: row.failed, token: randomUUID(), used: false }
      }
      if (permit.used) return unavailable()
      return {
        status: 'pay', ...history, paymentToken: permit.token,
        dueTodayText: money(row.amount), retry: row.failed > 0
      }
    }
    if (row.state !== 'active') {
      return ['busy','review','expired','pending'].includes(row.state)
        ? { status: row.state, ...history } : unavailable()
    }
    const publicReference = 'MS-' + (100001 + index + (sequence-1)*1000)
    if (row.ended === true) {
      return row.clearReturn === true && row.capture
        ? {status:'refunded', ...history, publicReference}
        : {status:'review', ...history}
    }
    const rows = dates(row.id)
    const lines = row.q.lines
    if (lines.some(line => rows[line.id]?.person !== line.beneficiaryId ||
        !rows[line.id].start || !rows[line.id].end)) return { status: 'review', ...history }
    if (!row.capture) return { status: 'review', ...history }
    return {
      status: 'active', ...scope(),
      ...(row.otherAmountInReview ? {otherAmountInReview:true} : {}),
      receipt: {
        confirmed: true, kind: 'paid', publicReference,
        totalText: money(row.capture.amount), dateText: date(row.capture.paidAt),
        items: lines.map(line => {
          const p = profile(line)
          return { ...identity(p), line: p.key === 'self' ? 'ai' : 'kids' }
        })
      },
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

  async function confirm(reference) {
    if (!reviewed || dismissed.has(reference) || reference !== reviewed.data.reference) return unavailable()
    const existing = ownedOrder()
    if (existing) return existing.id === order ? status(existing) : unavailable()
    if (reviewed.started) return recoverSubmission()
    reviewed.started = true
    let phase
    try {
      phase = await submit(payer, order)
    } catch (error) {
      // An interrupted reply proves neither acceptance nor rejection. Do not resubmit.
      if (error instanceof assert.AssertionError) throw error
      return recoverSubmission()
    }
    const row = ownedOrder()
    if (phase !== 'accepted') {
      if (row) return status(row)
      reviewed.declined = ['busy','expired','invalid','stale','unavailable'].includes(phase)
      return recoverSubmission()
    }
    if (row?.id !== order || !isDeepStrictEqual(row.q, reviewed.q)) return unavailable()
    assert.equal(count('attempts', order), 0)
    assert.equal(count('captures', order), 0)
    assert.equal(grants(order), 0)
    return status(row)
  }

  function start(token) {
    const row = ownedOrder()
    if (!matchesReview(row) || !permit || token !== permit.token ||
        permit.order !== row.id || permit.failed !== row.failed) {
      return unavailable()
    }
    if (row.state !== 'pay') return status(row)
    if (permit.used) return unavailable()
    permit.used = true
    // The opaque permit is the start key. All payment evidence stays on the host.
    const entry = beginPayment(payer, row.id, permit.token)
    if (entry.created) {
      assert.equal(entry.state, 'pending')
      assert.equal(pendingAttempt(payer, row.id), entry.attempt_id)
      assert.equal(count('captures', row.id), 0)
      assert.equal(grants(row.id), 0)
      const restored = status()
      assert.deepEqual(restored, {
        status: 'pending', orderReference: reviewed.data.reference, context: familyContext,
        attempts: [...row.attempts, { permitId: token, failed: false }]
      })
      return restored
    }
    return status()
  }

  function open(key) {
    // An old review may block a renewal but cannot revoke a valid lesson.
    // The purchase button is scoped to the accepted beneficiaries. Check
    // the effective grant and current link again in lab.lesson below.
    const p = profiles.find(v => v.key === key)
    if (!p || readScalar(`exists(select from lab.lines l join lab.orders o on o.id=l.order_id
      where o.student=${u} and o.id=${lit(order)} and o.state='active' and not lab.subscription_refunded(o.id)
      and l.student=${lit(p.person)})`) !== 't') return denied()
    const own = p.key === 'self'
    const text = lesson(payer, own ? null : p.person, own ? 'adult' : 'junior', now())
    return text ? { allowed: true, text } : denied()
  }

  async function dispatch(op, input) {
    if (offers.familyContext !== familyContext) {
      return op === 'open' || op === 'resume' ? denied() : unavailable()
    }
    switch (op) {
      case 'quote': return quote(input)
      case 'review': return review(input)
      case 'dismiss': return dismiss(input)
      case 'resume': {
        const row = ownedOrder()
        if (row?.state === 'active' && (!matchesReview(row) || row.ended !== true &&
            row.q.lines.some(line => line.beneficiaryId !== payer))) return denied()
        return resume(input)
      }
      case 'confirm': return confirm(input)
      case 'status': return input === undefined ? recoverSubmission() : unavailable()
      case 'start': return start(input)
      case 'choose': return choose(input)
      case 'open': return open(input)
      default: return unavailable()
    }
  }
  let ready = Promise.resolve()
  function serialize(fn) {
    const result = ready.then(fn)
    ready = result.then(() => undefined, () => undefined)
    return result
  }
  async function call(op, payload) {
    const copy = structuredClone(payload)
    return structuredClone(await serialize(() => dispatch(op, copy)))
  }

  // Host only. The page has no route to this callback, no receipt and no
  // authority over the attempt, amount, currency or occurrence time.
  function simulate(kind) {
    return serialize(() => {
      assert(['paid','late','failed'].includes(kind))
      const row = ownedOrder()
      assert.equal(row?.state, 'pending')
      const id = row.id
      const attempt = pendingAttempt(payer, id)
      assert(attempt)
      const evidence = readJSON(`jsonb_build_object('time',a.started_at,'amount',a.amount,
        'currency',a.currency,'receipt',a.receipt) from lab.attempts a
        where a.order_id=${lit(id)} and a.attempt_id=${lit(attempt)}
          and a.student=${u} and a.state='pending'`)
      assert.equal(evidence.amount, row.amount)
      assert.equal(evidence.currency, 'EGP')
      if (kind === 'late') {
        late = true
        setTime('2027-01-10 12:21+02')
        assert.equal(readScalar(`payment_until <= ${at(now())} from lab.orders where id=${lit(id)}`), 't')
        assert.deepEqual(status(), {
          status: 'pending', orderReference: reviewed.data.reference, context: familyContext, attempts: row.attempts
        })
        assert.equal(pendingAttempt(payer, id), attempt)
      }
      const event = 'ui-event-' + attempt
      const failed = kind === 'failed'
      const expected = failed ? 'failed' : 'active'
      const { time, amount, currency, receipt } = evidence
      const message = { amount, currency, receipt, status: failed ? 'failed' : 'paid' }
      saveNotice(event, attempt, time, message)
      assert.equal(orderState(payer, id), 'pending')
      assert.equal(count('captures', id), 0)
      assert.equal(grants(id), 0)
      assert.deepEqual(open('first'), denied())
      assert.deepEqual(resume('first'), { allowed: true, text: 'child-only' })
      applyNotice(event, expected)
      const committed = receiptSnapshot(id)
      saveNotice(event, attempt, time, message, 'duplicate')
      applyNotice(event, expected)
      assert.equal(receiptSnapshot(id), committed)
      assert.equal(pendingAttempt(payer, id), '')
      assert.equal(count('captures', id), failed ? 0 : 1)
      assert.equal(grants(id), failed ? 0 : row.q.lines.length)
      const result = orderState(payer, id)
      assert.equal(result, failed ? 'pay' : 'active')
      assert.equal(count('attempts', id), row.failed + 1)
      if (failed) {
        const history = ownedOrder().attempts
        assert.equal(history.length, row.attempts.length)
        assert(history.every(a => a.failed))
        assert.deepEqual(history.map(a => a.permitId).sort(), row.attempts.map(a => a.permitId).sort())
      }
      return result
    })
  }

  async function verify() {
    await ready
    assert(reviewed?.started)
    const done = ownedOrder()
    assert.equal(done?.state, 'active')
    assert.equal(done.id, order)
    assert.deepEqual(done.q, reviewed.q)
    assert.equal(done.amount, reviewed.amount)
    const siblings = index % 2 === 0
    const amountDue = siblings ? 60000 : 40000
    assert.equal(reviewed.amount, amountDue)
    assert.equal(reviewed.q.bundleDiscountMinor, siblings ? 0 : 10000)
    assert(dismissed.size > 0)
    assert.equal(offers.tracks[0].hasAccess, false)
    assert.equal(offers.tracks[1].hasAccess, true)
    const visible = await call('status')
    assert.equal(visible.status, 'active')
    assert.equal(visible.context, familyContext)
    assert.equal(visible.orderReference, reviewed.data.reference)
    assert.equal(visible.receipt.totalText, money(amountDue))
    assert.equal(visible.receipt.dateText, date(done.capture.paidAt))
    assert.match(visible.receipt.publicReference, /^MS-[0-9]{6}$/)
    assert.deepEqual(await call('choose', visible.orderReference), unavailable())
    const committed = receiptSnapshot(order)
    for (const [reference, old] of dismissed) {
      assert.deepEqual(await call('confirm', reference), unavailable())
      assert.equal(receiptSnapshot(order), committed)
      assert.equal(receiptSnapshot(old.id), old.snapshot)
      assert.equal(readScalar(`count(*) from lab.orders where id=${lit(old.id)} and student=${u}
        and state='offered' and accepted_at is null and activated_at is null`), '1')
      assert.equal(count('attempts', old.id), 0)
      assert.equal(count('captures', old.id), 0)
      assert.equal(count('reviews', old.id), 0)
      assert.equal(count('uses', old.id), 0)
      assert.equal(grants(old.id), 0)
    }
    const initial = dismissed.values().next().value
    assert.equal(readScalar(`count(*)=1 and bool_and(student=${lit(profiles[1].person)}
      and product_id='b') from lab.lines where order_id=${lit(initial.id)}`), 't')
    assert.equal(readScalar(`count(*) from lab.orders where student=${u} and id<>${lit(prior)}
      and (accepted_at is not null or state in ('accepted','active'))`), String(1 + retired.size))
    for (const id of retired) {
      assert.equal(orderState(payer, id), 'expired')
      assert.equal(count('captures', id), 0)
      assert.equal(grants(id), 0)
    }
    assert.equal(readScalar(`count(*) from lab.orders o join lab.captures c on c.order_id=o.id
      where o.student=${u} and o.id<>${lit(prior)}`), '1')
    assert.equal(readScalar(`count(*) from lab.orders o join lab.captures c on c.order_id=o.id
      where o.student=${u} and o.id=${lit(order)} and o.state='active' and c.amount=o.total_minor
        and c.amount=${amountDue} and c.currency='EGP' and c.paid_at=${at(later)}`), '1')
    assert.equal(count('attempts', order), done.failed + 1)
    assert.equal(readScalar(`count(*) from lab.attempts a join lab.events e
      on e.attempt_id=a.attempt_id and e.event_id=a.closed_event_id
      where a.order_id=${lit(order)} and a.student=${u} and a.amount=${amountDue}
        and a.currency='EGP' and a.started_at=${at(later)} and e.outcome=a.state
        and e.saved_xid<>e.applied_xid and e.receipt=a.receipt
        and e.amount=a.amount and e.currency=a.currency and e.occurred_at=a.started_at
        and ((a.state='active' and e.status='paid' and exists(
          select 1 from lab.captures c where c.order_id=a.order_id and c.receipt=a.receipt
        )) or (a.state='failed' and e.status='failed'))`), String(done.failed + 1))
    assert.equal(readScalar(`count(*) from lab.events e join lab.attempts a using(attempt_id)
      where a.order_id=${lit(order)}`), String(done.failed + 1))
    assert.equal(count('captures', order), 1)
    assert.equal(count('reviews', order), 0)
    assert.equal(count('uses', order), 0)
    assert.equal(grants(order), 2)
    assert.equal(grants(prior), 1)
    const expected = siblings ? [profiles[1], profiles[2]] : [profiles[0], profiles[1]]
    const rows = dates(order)
    const activation = late ? '12:21:00+02:00' : '12:00:00+02:00'
    assert.equal(Object.keys(rows).length, 2)
    for (const p of expected) {
      const line = reviewed.q.lines.find(x => profile(x) === p)
      assert(line)
      const row = rows[line.id]
      assert.equal(row.person, p.person)
      const extended = p.key === 'first'
      assert.equal(Date.parse(row.start), Date.parse(extended ? '2027-02-01T12:00:00+02:00' : '2027-01-10T' + activation))
      assert.equal(Date.parse(row.end), Date.parse(extended ? '2027-03-01T12:00:00+02:00' : '2027-02-10T' + activation))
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
      assert.deepEqual(await call('status'), unavailable())
      assert.deepEqual(await call('open', 'first'), denied())
      assert.equal((await call('open', other)).allowed, true)
      assert.equal(receiptSnapshot(order), original)
    } finally {
      setTime(later)
    }
  }
  return { offers, call, simulate, verify }
}

// Host-only check. Its ninth family never shares a session with a browser.
export async function verifyExpiredChoice() {
  const locale = 'ar-EG'
  const payer = 'ui-parent-8'
  const { call } = await makeJourney(8, locale)
  const choice = { view: 'tracks', period: 'month', tracks: [{ id: 'a' }] }
  async function select(n) {
    const requestId = randomUUID() + '-' + n
    const quote = await call('quote', { requestId, locale, choice })
    assert.equal(quote.status, 'ready')
    const offer = await call('review', { requestId, choice })
    assert.equal(offer.status, 'review')
    return offer.reference
  }
  try {
    const first = await select(1)
    assert.deepEqual(await call('status'), { status: 'empty' })
    const original = await call('confirm', first)
    assert.equal(original.status, 'pay')
    assert.equal(original.orderReference, first)
    assert.deepEqual(original.attempts, [])
    assert.deepEqual(await call('choose', first), unavailable())
    const id = readScalar(`id from lab.orders where student=${lit(payer)} and state='accepted'`)
    const before = receiptSnapshot(id)
    setTime('2027-01-10 12:21+02')
    const expired = {
      status: 'expired', orderReference: first, context: original.context, attempts: []
    }
    assert.deepEqual(await call('status'), expired)
    assert.deepEqual(await call('start', original.paymentToken), expired)
    assert.deepEqual(await call('choose', randomUUID()), unavailable())
    assert.deepEqual(await call('choose', first), { status: 'empty' })
    assert.deepEqual(await call('status'), { status: 'empty' })
    assert.deepEqual(await call('confirm', first), unavailable())
    assert.deepEqual(await call('start', original.paymentToken), unavailable())
    assert.equal(receiptSnapshot(id), before)

    const second = await select(2)
    assert.notEqual(second, first)
    assert.deepEqual(await call('status'), { status: 'empty' })
    const next = await call('confirm', second)
    assert.equal(next.status, 'pay')
    assert.equal(next.orderReference, second)
    assert.equal(next.context, original.context)
    assert.notEqual(next.paymentToken, original.paymentToken)
    assert.deepEqual(next.attempts, [])
    assert.deepEqual(await call('start', original.paymentToken), unavailable())
    assert.deepEqual(await call('choose', first), unavailable())
    assert.deepEqual(await call('status'), next)
    assert.equal(orderState(payer, id), 'expired')
    assert.equal(readScalar(`count(*) from lab.orders where student=${lit(payer)}
      and id<>${lit(id)} and state='accepted'`), '1')
    assert.equal(count('attempts', id), 0)
    assert.equal(count('captures', id), 0)
    assert.equal(grants(id), 0)
  } finally {
    setTime(later)
  }
}


// The old transaction reappears after the family has already paid a replacement.
// A successful actual lesson read, not an order count, proves the child's right.
export async function verifyReviewAfterReplacement() {
  const payer = 'ui-parent-9'
  const locale = 'en'
  const { call, simulate } = await makeJourney(9, locale)
  const choice = {view:'tracks',period:'month',tracks:[{id:'a'},{id:'b',beneficiaryId:'profile-9-0'}]}
  async function select() {
    const requestId = randomUUID() + '-9'
    assert.equal((await call('quote',{requestId,locale,choice})).status,'ready')
    const offer = await call('review',{requestId,choice})
    assert.equal(offer.status,'review')
    const selected = await call('confirm',offer.reference)
    assert.equal(selected.status,'pay')
    assert.equal((await call('start',selected.paymentToken)).status,'pending')
    return selected
  }
  try {
    const first = await select()
    const old = 'ui-month-9-1'
    const attempt = pendingAttempt(payer,old)
    assert(attempt)
    assert.equal(await simulate('failed'),'pay')
    setTime('2027-01-10 12:21+02')
    assert.equal((await call('choose',first.orderReference)).status,'empty')
    const second = await select()
    assert.notEqual(first.orderReference,second.orderReference)
    assert.equal(await simulate('paid'),'active')
    const activated = await call('status')
    assert.equal(activated.status,'active')
    assert.equal(activated.orderReference,second.orderReference)
    const original = receiptSnapshot('ui-month-9-2')
    saveNotice('ui-late-contradiction',attempt,'2027-01-10 12:01+02')
    applyNotice('ui-late-contradiction','review')
    assert.equal(orderState(payer,old),'review')
    assert.equal(grants(old),0)
    assert.equal(count('captures',old),0)
    assert.deepEqual(await call('status'),activated)
    setTime('2027-02-01 12:00+02')
    assert.deepEqual(await call('open','first'),{allowed:true,text:'child-only'})
    assert.deepEqual(await call('open','self'),{allowed:true,text:'adult-only'})
    assert.deepEqual(await call('open','second'),denied())
    query("update lab.child_links set consented=false where payer='ui-parent-9' and child='ui-child-one-9';")
    assert.deepEqual(await call('open','first'),denied())
    assert.equal((await call('open','self')).allowed,true)
    assert.equal(receiptSnapshot('ui-month-9-2'),original)
    console.log('OLD_REVIEW_LESSON_OK')
  } finally { setTime(later) }
}


// The original session must recover after an expired quote or a renewal
// blocked by an open review. A late duplicate confirm never accepts the draft.
export async function verifyDeclinedDrafts(onBusyChoice) {
  for (const index of [10,11]) {
    const payer = 'ui-parent-' + index
    const prior = 'ui-prior-' + index
    const currentId = 'ui-month-' + index + '-1'
    const locale = 'en'
    const { call } = await makeJourney(index,locale)
    const choice = {view:'tracks',period:'month',tracks:[{id:'b',beneficiaryId:'profile-'+index+'-0'}]}
    async function select(n) {
      const requestId = randomUUID()+'-'+n
      assert.equal((await call('quote',{requestId,locale,choice})).status,'ready')
      const offer = await call('review',{requestId,choice})
      assert.equal(offer.status,'review')
      return offer.reference
    }
    try {
      const blocked = index===11
      const reference = await select(1)
      if (blocked) {
        const old = readScalar('attempt_id from lab.attempts where order_id='+lit(prior))
        assert(old)
        saveNotice('review-prior-11',old,jan,{status:'failed'})
        applyNotice('review-prior-11','review')
        assert.equal(readScalar('lab.open_review('+lit(prior)+')'),'t')
      } else {
        setTime('2027-01-10 12:21+02')
      }
      const declined = await call('confirm',reference)
      assert.equal(declined.status,blocked?'busy':'expired')
      assert.equal(declined.orderReference,reference)
      assert.deepEqual(await call('status'),declined)
      assert.deepEqual(await call('choose',randomUUID()),unavailable())
      assert.deepEqual(await call('resume','first'),{allowed:true,text:'child-only'})
      if (blocked) {
        assert.equal(declined.canReselect,true)
        assert.equal(readScalar(`lab.resolve_evidence(evidence_key,snapshot,'operator-1354',
          'prior-11-only','checked-in-fixture') from lab.review_evidence where order_id=${lit(prior)}`),'t')
      }
      assert.deepEqual(await call('status'),{
        status:'expired',orderReference:reference,context:declined.context,attempts:[]
      })
      assert.equal((await call('confirm',reference)).status,'expired')
      assert.deepEqual(await call('choose',reference),{status:'empty'})
      assert.deepEqual(await call('status'),{status:'empty'})
      const fresh = await select(2)
      assert.notEqual(fresh,reference)
      assert.deepEqual(await call('confirm',reference),unavailable())
      const payable = await call('confirm',fresh)
      assert.equal(payable.status,'pay')
      assert.equal(payable.orderReference,fresh)
      assert.equal(count('attempts',currentId),0)
      assert.equal(count('captures',currentId),0)
      assert.equal(grants(currentId),0)
      assert.equal(readScalar('accepted_at is null from lab.orders where id='+lit(currentId)),'t')
      console.log('DRAFT_RECOVERED',blocked?'review':'expired')
    } finally {setTime(later)}
  }
  await verifyInterruptedConfirmation()
  await verifyParentReselect(onBusyChoice)
  console.log('PARENT_RESELECT_OK')
  await verifyAbandonment(14, 'withdrawn')
  await verifyAbandonment(15, 'lost-busy')
  await verifyAbandonment(16, 'not-delivered')
  console.log('DRAFT_ABANDONMENT_OK')
}

async function reviewTracks(call, locale, tracks, n) {
  const choice = { view: 'tracks', period: 'month', tracks }
  const requestId = randomUUID() + '-' + n
  assert.equal((await call('quote', { requestId, locale, choice })).status, 'ready')
  const offer = await call('review', { requestId, choice })
  assert.equal(offer.status, 'review')
  return offer.reference
}

async function verifyInterruptedConfirmation() {
  // The page loses the response while the original writer is still in flight.
  // Deliver that single submission later, then recover solely through status.
  const lost = new Error('LAB_REPLY_LOST')
  let release, completion, submitted = 0
  const gate = new Promise(resolve => { release = resolve })
  const { call, offers } = await buildJourney(13, 'en', (payer, id) => {
    submitted++
    completion = gate.then(() => request(payer, id))
    throw lost
  })
  const reference = await reviewTracks(call, 'en', [{ id: 'a' }], 1)
  const hold = { status: 'pending', orderReference: reference, context: offers.familyContext, attempts: [] }
  assert.deepEqual(await call('confirm', reference), hold)
  assert.deepEqual(await call('status'), hold)
  assert.deepEqual(await call('choose', reference), unavailable())
  assert.deepEqual(await call('status'), hold)
  release()
  assert.equal(await completion, 'accepted')
  const recovered = await call('status')
  assert.equal(recovered.status, 'pay')
  assert.equal(recovered.orderReference, reference)
  assert.equal(recovered.context, offers.familyContext)
  assert.deepEqual(recovered.attempts, [])
  assert.deepEqual(await call('status'), recovered)
  assert.equal(submitted, 1)
  assert.equal(count('attempts', 'ui-month-13-1'), 0)
}

async function verifyParentReselect(onBusyChoice) {
  const payer = 'ui-parent-12', prior = 'ui-prior-12', draft = 'ui-month-12-1'
  const locale = 'ar-EG'
  const { call, offers, simulate } = await makeJourney(12, locale)
  const first = { id: 'b', beneficiaryId: 'profile-12-0' }
  const reference = await reviewTracks(call, locale, [{ id: 'a' }, first], 1)
  const old = readScalar('attempt_id from lab.attempts where order_id=' + lit(prior))
  assert(old)
  saveNotice('review-prior-12', old, jan, { status: 'failed' })
  applyNotice('review-prior-12', 'review')
  const original = receiptSnapshot(prior)
  const busy = {
    status: 'busy', canReselect: true, orderReference: reference,
    context: offers.familyContext, attempts: []
  }
  assert.deepEqual(await call('confirm', reference), busy)
  assert.deepEqual(await call('choose', randomUUID()), unavailable())
  assert.deepEqual(await call('status'), busy)
  const result = onBusyChoice ? await onBusyChoice({ call, reference, offers, locale })
    : await call('choose', reference)
  assert.deepEqual(result, { status: 'empty' })
  assert.deepEqual(await call('status'), { status: 'empty' })
  assert.deepEqual(await call('confirm', reference), unavailable())
  assert.equal(readScalar('state from lab.orders where id=' + lit(draft)), 'expired')
  assert.equal(await request(payer, draft), 'expired')
  const fresh = await reviewTracks(call, locale, [{ id: 'a' }], 2)
  assert.notEqual(fresh, reference)
  const payable = await call('confirm', fresh)
  assert.equal(payable.status, 'pay')
  assert.equal(payable.orderReference, fresh)
  assert.deepEqual(await call('confirm', reference), unavailable())
  assert.deepEqual(await call('status'), payable)
  const pending = await call('start', payable.paymentToken)
  assert.equal(pending.status, 'pending')
  assert.equal(pending.attempts.length, 1)
  assert.deepEqual(await call('choose', fresh), unavailable())
  assert.deepEqual(await call('status'), pending)
  assert.equal(await simulate('paid'), 'active')
  const active = await call('status')
  assert.equal(active.status, 'active')
  assert.deepEqual(active.items.map(item => item.id), ['self'])
  assert.deepEqual(await call('open', 'self'), { allowed: true, text: 'adult-only' })
  assert.deepEqual(await call('open', 'first'), denied())
  assert.deepEqual(await call('resume', 'first'), { allowed: true, text: 'child-only' })
  assert.equal(readScalar('lab.open_review(' + lit(prior) + ')'), 't')
  await expectOffer(payer, 'ui-child-blocked-12', { b: 'ui-child-one-12' })
  assert.equal(await request(payer, 'ui-child-blocked-12'), 'busy')
  assert.equal(receiptSnapshot(prior), original)
  assert.equal(readScalar('accepted_at is null from lab.orders where id=' + lit(draft)), 't')
  assert.equal(count('attempts', draft), 0)
  assert.equal(count('captures', draft), 0)
  assert.equal(grants(draft), 0)
}

async function verifyAbandonment(index, mode) {
  const payer = 'ui-parent-' + index, prior = 'ui-prior-' + index
  const kid = 'ui-child-one-' + index, draft = 'ui-month-' + index + '-1'
  const locale = 'en'
  let submissions = 0
  const { call, offers } = await buildJourney(index, locale, async (owner, id) => {
    if (id !== draft || mode === 'withdrawn') return request(owner, id)
    submissions++
    if (mode === 'lost-busy') assert.equal(await request(owner, id), 'busy')
    throw new Error('LAB_CONFIRMATION_INTERRUPTED')
  })
  try {
    const reference = await reviewTracks(call, locale, [
      { id: 'b', beneficiaryId: 'profile-' + index + '-0' }
    ], 1)
    const scope = { context: offers.familyContext, orderReference: reference, attempts: [] }
    const expired = { status: 'expired', ...scope }
    if (mode === 'withdrawn') {
      query(`update lab.child_links set active=false where payer=${lit(payer)} and child=${lit(kid)};`)
      assert.deepEqual(await call('resume', 'first'), denied())
      assert.deepEqual(await call('confirm', reference), expired)
    } else {
      if (mode === 'lost-busy') {
        const old = readScalar('attempt_id from lab.attempts where order_id=' + lit(prior))
        assert(old)
        saveNotice('review-prior-15', old, jan, { status: 'failed' })
        applyNotice('review-prior-15', 'review')
      }
      const pending = { status: 'pending', ...scope }
      assert.deepEqual(await call('confirm', reference), pending)
      const expiry = readScalar('expires_at from lab.orders where id=' + lit(draft))
      setTime(readScalar(`${at(expiry)} - interval '1 second'`))
      assert.deepEqual(await call('status'), pending)
      assert.deepEqual(await call('choose', reference), unavailable())
      assert.equal(readScalar('state from lab.orders where id=' + lit(draft)), 'offered')
      setTime(expiry)
      assert.deepEqual(await call('status'), expired)
      assert.equal(readScalar('state from lab.orders where id=' + lit(draft)), 'expired')
      assert.equal(submissions, 1)
    }

    assert.deepEqual(await call('status'), expired)
    assert.deepEqual(await call('choose', reference), { status: 'empty' })
    assert.equal(readScalar('state from lab.orders where id=' + lit(draft)), 'expired')
    assert.deepEqual(await call('status'), { status: 'empty' })
    const fresh = await reviewTracks(call, locale, [{ id: 'a' }], 2)
    const result = await call('confirm', fresh)
    assert.equal(result.status, 'pay')
    assert.equal(result.orderReference, fresh)
    assert.deepEqual(result.attempts, [])
    assert.notEqual(fresh, reference)
    assert.equal(await request(payer, draft), 'expired')
    assert.deepEqual(await call('confirm', reference), unavailable())
    assert.deepEqual(await call('status'), result)
    assert.equal(readScalar('accepted_at is null from lab.orders where id=' + lit(draft)), 't')
    assert.equal(count('attempts', draft), 0)
    assert.equal(count('captures', draft), 0)
    assert.equal(grants(draft), 0)
    if (mode === 'withdrawn') assert.deepEqual(await call('resume', 'first'), denied())
    if (mode === 'lost-busy') assert.equal(readScalar('lab.open_review(' + lit(prior) + ')'), 't')
  } finally { setTime(later) }
}

// The child can resume an earlier month independently of the parent's refunded order.
// Returning the granting charge alone is inconclusive when the same order has another payment.
async function checkAlternateFunds(extra) {
  const index = extra ? 19 : 18
  const locale = 'ar-EG'
  const payer = 'ui-parent-' + index
  const {call,simulate} = await makeJourney(index,locale)
  const choice = {view:'tracks',period:'month',tracks: extra ? [{id:'a'}] :
    [{id:'b',beneficiaryId:'profile-18-0'}]}
  const requestId = randomUUID() + '-1'
  assert.equal((await call('quote',{requestId,locale,choice})).status,'ready')
  const offer = await call('review',{requestId,choice})
  assert.equal(offer.status,'review')
  const start = async state => {
    assert.equal(state.status,'pay')
    assert.equal((await call('start',state.paymentToken)).status,'pending')
  }
  await start(await call('confirm',offer.reference))
  const id = readScalar(`id from lab.orders where student=${lit(payer)} and state='accepted'`)
  if (extra) {
    const first = pendingAttempt(payer,id)
    assert.equal(await simulate('failed'),'pay')
    await start(await call('status'))
    saveNotice('ui-later-19',first,later)
    applyNotice('ui-later-19','review')
    assert.equal(readScalar(`lab.resolve_evidence(evidence_key,snapshot,'operator-1354','ui-check-19','matched-source')
      from lab.review_evidence where order_id=${lit(id)} and attempt_id=${lit(first)} and status='paid'`),'t')
    const second = pendingAttempt(payer,id)
    saveNotice('ui-paid-19',second,later)
    applyNotice('ui-paid-19','active')
  } else {
    assert.equal(await simulate('paid'),'active')
  }
  const firstView = await call('status')
  assert.equal(firstView.status,'active')
  setTime('2027-01-15 12:00+02')
  assert.equal(readScalar(`lab.record_source_refund(${lit('ui-return-' + index)},c.receipt,c.amount,c.currency,
    ${at('2027-01-10 12:03+02')},true,'fake','merchant1','isolated') from lab.captures c where c.order_id=${lit(id)}`),'saved')
  const after = await call('status')
  if (extra) {
    assert.equal(after.status,'active')
    assert.equal(after.otherAmountInReview,true)
    assert.deepEqual(await call('open','self'),{allowed:true,text:'adult-only'})
  } else {
    assert.equal(after.status,'refunded')
    assert.deepEqual(await call('open','first'),denied())
    assert.deepEqual(await call('resume','first'),{allowed:true,text:'child-only'})
  }
}

// Same account, two independent authorizations, no financial signal from the page.
export async function verifyReturnedChoice(goBack) {
  const locale = 'ar-EG'
  const originalTime = now()
  const { call, offers, simulate } = await makeJourney(17, locale)
  const payer = 'ui-parent-17'
  const choice = { view: 'tracks', period: 'month', tracks: [{ id: 'a' }] }
  const permits = new Set()
  async function buy() {
    const requestId = randomUUID() + '-' + permits.size
    assert.equal((await call('quote', { requestId, locale, choice })).status, 'ready')
    const offer = await call('review', { requestId, choice })
    assert.equal(offer.status, 'review')
    const order = await call('confirm', offer.reference)
    assert.equal(order.status, 'pay')
    assert.deepEqual(order.attempts, [])
    assert(!permits.has(order.paymentToken))
    for (const old of permits) assert.deepEqual(await call('start', old), unavailable())
    permits.add(order.paymentToken)
    assert.equal((await call('start', order.paymentToken)).status, 'pending')
    assert.equal(await simulate('paid'), 'active')
    const result = await call('status')
    assert.equal(result.status, 'active')
    assert.equal(result.orderReference, offer.reference)
    return result
  }
  try {
    const paidOrder = await buy()
    const id = readScalar(`id from lab.orders where student=${lit(payer)} and state='active' and id<>'ui-prior-17'`)
    const receipt = receiptSnapshot(id)
    const notice = (key, amount) => readScalar(`lab.record_source_refund(${lit(key)},c.receipt,${amount},c.currency,
      ${at('2027-01-10 12:03+02')},true,'fake','merchant1','isolated') from lab.captures c where c.order_id=${lit(id)}`)
    setTime('2027-01-15 12:00+02')
    assert.equal(notice('refund-ui-part',5000),'saved')
    assert.equal((await call('status')).status,'active')
    assert.deepEqual(await call('open','self'),{allowed:true,text:'adult-only'})
    assert.deepEqual(await call('choose',paidOrder.orderReference),unavailable())
    assert.equal(notice('refund-ui-rest',15000),'saved')
    const ended = await call('status')
    assert.equal(ended.status,'refunded')
    assert.equal(ended.publicReference,paidOrder.receipt.publicReference)
    assert.deepEqual(await call('open','self'),denied())
    assert.deepEqual(await call('resume','first'),{allowed:true,text:'child-only'})
    assert.deepEqual(await call('choose',randomUUID()),unavailable())
    assert.equal(notice('refund-ui-rest',12000),'conflict')
    assert.deepEqual(await call('status'),ended)
    await goBack({call,reference:ended.orderReference,offers,locale,expected:ended.publicReference})
    assert.deepEqual(await call('status'),{status:'empty'})
    assert.deepEqual(await call('choose',ended.orderReference),unavailable())
    assert.deepEqual(await call('confirm',ended.orderReference),unavailable())
    assert.equal(count('attempts',id),1)
    const replacement = await buy()
    assert.notEqual(replacement.orderReference,ended.orderReference)
    assert.notEqual(replacement.receipt.publicReference,ended.publicReference)
    assert.deepEqual(await call('open','self'),{allowed:true,text:'adult-only'})
    assert.equal((await call('status')).status,'active')
    assert.equal(receiptSnapshot(id),receipt)
    await checkAlternateFunds(false)
    await checkAlternateFunds(true)
    console.log('REFUNDED_REBUY_OK')
  } finally { setTime(originalTime) }
}
