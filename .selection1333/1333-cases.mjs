// Isolated multi-product simulation. All timestamps are UTC and all money is in minor units.
import test from 'node:test';
import assert from 'node:assert/strict';
import { priceSelection } from './1333-price.ts';
import { makeShop } from './1333-shop.ts';

const day = date => Date.parse(date + 'T00:00:00Z');
const jan = day('2027-01-01');
const feb = day('2027-02-01');
const ctx = (person = 'student-a', nowMs = jan) => ({ person, nowMs, market: 'EG', currency: 'EGP' });
const a = ctx();
const b = ctx('student-b');
const pick = (...ids) => ({ ids });
const both = () => ({ ids: ['a', 'b'], code: 'TEN' });
const item = (id, productId, amountMinor, kind = 'track', term = 'month') => ({
  id, productId, kind, term, market: 'EG', currency: 'EGP', amountMinor,
  revision: 1, rightsRevision: 3, enabled: true,
});
function catalog() {
  return {
    items: [
      item('a', 'academic', 20000), item('b', 'ai', 30000),
      item('c', 'technical', 25000), item('d', 'kids', 25000),
      item('ay', 'academic', 180000, 'track', 'year'),
      item('by', 'ai', 270000, 'track', 'year'),
      item('x', 'course-x', 10000, 'course', 'permanent'),
      item('y', 'course-y', 15000, 'course', 'permanent'),
      item('bot', 'assistant', 5000, 'assistant'),
    ],
    bundles: [
      { id: 'tracks', revision: 1, bps: 2000, eligibleIds: ['a', 'b'] },
      { id: 'courses', revision: 1, bps: 1000, eligibleIds: ['x', 'y'] },
    ],
    coupons: [
      { id: 'ten', code: 'TEN', revision: 1, bps: 1000, eligibleIds: ['a', 'b'],
        startsAtMs: jan, endsAtMs: feb, person: null },
      { id: 'invite', code: 'FREE', revision: 1, bps: 10000, eligibleIds: ['a', 'b'],
        startsAtMs: jan, endsAtMs: feb, person: a.person },
    ],
  };
}
function ok(result) {
  assert.equal(result.ok, true, result.reason);
  return result.value;
}
function refused(result) {
  assert.equal(result.ok, false);
  assert.equal(typeof result.reason, 'string');
  assert(result.reason.trim().length > 0);
}
function quote(c, selection, who = a) {
  const q = priceSelection(c, selection, who);
  assert.equal(q.ok, true, q.reason);
  assert.deepEqual(q.lines.map(line => line.id).sort(), [...selection.ids].sort());
  for (const line of q.lines) {
    assert.equal(line.originalMinor, line.amountMinor);
    assert.equal(line.originalMinor - line.bundleDiscountMinor - line.couponDiscountMinor, line.finalMinor);
    for (const n of [line.originalMinor, line.bundleDiscountMinor, line.couponDiscountMinor, line.finalMinor]) {
      assert(Number.isSafeInteger(n) && n >= 0);
    }
  }
  for (const key of ['originalMinor', 'bundleDiscountMinor', 'couponDiscountMinor', 'finalMinor']) {
    const sum = q.lines.reduce((total, line) => total + line[key], 0);
    assert.equal(sum, key === 'finalMinor' ? q.totalMinor : q[key]);
  }
  return q;
}
const lines = q => q.lines.map(l => [
  l.id, l.originalMinor, l.bundleDiscountMinor, l.couponDiscountMinor, l.finalMinor,
]).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0);

function accept(shop, selection, who = a, name) {
  const issued = ok(shop.issue(who, selection, name));
  const accepted = ok(shop.accept(who, issued.key));
  assert.equal(accepted.totalMinor, issued.quote.totalMinor);
  return accepted;
}
function purchase(shop, selection, ref, who = a, name) {
  const { orderId, totalMinor } = accept(shop, selection, who, name);
  const order = ok(shop.settle(who, orderId, ref, totalMinor));
  assert.equal(order.id, orderId);
  assert.equal(order.quote.totalMinor, totalMinor);
  assert.equal(order.grants.length, selection.ids.length);
  for (const grant of order.grants) {
    assert.equal(grant.person, who.person);
    assert.equal(grant.orderId, orderId);
  }
  return order;
}
function period(order, productId, from, until, rightsRevision = 3) {
  const grants = order.grants.filter(grant => grant.productId === productId);
  assert.equal(grants.length, 1);
  const [grant] = grants;
  assert.deepEqual([grant.from, grant.until, grant.rightsRevision], [from, until, rightsRevision]);
}

test('track bundle is priced before the single coupon and the accepted total reaches settlement', () => {
  const c = catalog();
  const q = quote(c, both());
  assert.deepEqual([q.originalMinor, q.bundleDiscountMinor, q.couponDiscountMinor, q.totalMinor],
    [50000, 10000, 4000, 36000]);
  assert.deepEqual(lines(q), [['a', 20000, 4000, 1600, 14400], ['b', 30000, 6000, 2400, 21600]]);
  const shop = makeShop(() => c);
  const order = purchase(shop, both(), 'receipt-1');
  assert.deepEqual(order.quote, q);
  assert.equal(shop.uses('ten', a.person), 1);
});

test('equal prices use a stable remainder tie break and the half unit rounds up once', () => {
  const c = catalog();
  c.items[0].amountMinor = c.items[1].amountMinor = 101;
  c.bundles[0].bps = c.coupons[0].bps = 5000;
  const expected = [['a', 101, 51, 25, 25], ['b', 101, 50, 26, 25]];
  assert.deepEqual(lines(quote(c, both())), expected);
  c.items.reverse();
  assert.deepEqual(lines(quote(c, { ids: ['b', 'a'], code: 'TEN' })), expected);
});

test('a partial discount cannot silently become a free purchase through rounding', () => {
  const c = catalog();
  c.items[0].amountMinor = 1;
  c.coupons[0].bps = 9999;
  refused(priceSelection(c, { ids: ['a'], code: 'TEN' }, a));
});

test('market and currency must each match the trusted offer', () => {
  const c = catalog();
  const international = { ...a, market: 'INTL', currency: 'USD' };
  refused(priceSelection(c, pick('a'), international));
  refused(priceSelection(c, pick('a'), { ...a, market: 'INTL' }));
  refused(priceSelection(c, pick('a'), { ...a, currency: 'USD' }));
  c.items[0].market = 'INTL';
  c.items[0].currency = 'USD';
  assert.equal(quote(c, pick('a'), international).totalMinor, 20000);
  refused(priceSelection(c, both(), international));
});

test('prices must be positive safe integers and their sum must be safe', () => {
  for (const amount of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    const c = catalog();
    c.items[0].amountMinor = amount;
    refused(priceSelection(c, pick('a'), a));
  }
  const c = catalog();
  c.items[0].amountMinor = Number.MAX_SAFE_INTEGER;
  refused(priceSelection(c, pick('a', 'c'), a));
});

test('invalid selections cannot cause partial fulfilment or mixed terms', () => {
  const c = catalog();
  for (const ids of [[], ['a', 'missing'], ['a', 'a'], ['a', 'by'], ['a', 'ay'], ['a', 'x'], ['a', 'bot']]) {
    refused(priceSelection(c, pick(...ids), a));
  }
  c.items[1].enabled = false;
  refused(priceSelection(c, both(), a));
});

test('a bundle must cover the whole set and match unambiguously', () => {
  const c = catalog();
  assert.equal(quote(c, pick('a')).bundle, null);
  assert.equal(quote(c, pick('a', 'c')).totalMinor, 45000);
  assert.equal(quote(c, pick('c', 'd')).totalMinor, 50000);
  refused(priceSelection(c, { ids: ['a', 'c'], code: 'TEN' }, a));
  c.bundles.push({ ...c.bundles[0], id: 'other-bundle' });
  refused(priceSelection(c, both(), a));
});

test('coupon validity includes its start, excludes its end and respects the person', () => {
  const c = catalog();
  const invite = { ids: ['a', 'b'], code: 'FREE' };
  refused(priceSelection(c, invite, b));
  refused(priceSelection(c, invite, ctx(a.person, jan - 1)));
  assert.equal(quote(c, invite).totalMinor, 0);
  assert.equal(quote(c, invite, ctx(a.person, feb - 1)).totalMinor, 0);
  refused(priceSelection(c, invite, ctx(a.person, feb)));
  refused(priceSelection(c, { ids: ['a'], code: 'UNKNOWN' }, a));
});

test('issuing twice is read-only for rights and accepting twice cannot open a second order', () => {
  const shop = makeShop(catalog);
  const first = ok(shop.issue(a, both()));
  const second = ok(shop.issue(a, both()));
  assert.deepEqual(first.quote, second.quote);
  assert.deepEqual(shop.orders(a.person), []);
  assert.deepEqual(shop.grants(a.person), []);
  assert.equal(shop.uses('ten', a.person), 0);
  const pending = ok(shop.accept(a, first.key));
  assert.deepEqual(ok(shop.accept(a, first.key)), pending);
  const competing = shop.accept(a, second.key);
  if (competing.ok) assert.deepEqual(competing.value, pending);
  else refused(competing);
  assert.deepEqual(shop.grants(a.person), []);
  ok(shop.settle(a, pending.orderId, 'receipt-2', 36000));
  assert.equal(shop.orders(a.person).length, 1);
  assert.equal(shop.grants(a.person).length, 2);
  assert.equal(shop.uses('ten', a.person), 1);
});

test('acceptance revalidates price, rights, availability and matching rules, even at the same total', () => {
  for (const change of [
    c => { c.items[0].amountMinor += 1; },
    c => { c.items[0].revision += 1; },
    c => { c.items[0].rightsRevision += 1; },
    c => { c.items[0].enabled = false; },
    c => { c.bundles[0].revision += 1; },
    c => { c.coupons[0].revision += 1; },
    c => { c.coupons[0].person = b.person; },
  ]) {
    const c = catalog();
    const shop = makeShop(() => c);
    const offer = ok(shop.issue(a, both()));
    change(c);
    refused(shop.accept(a, offer.key));
    assert.deepEqual(shop.orders(a.person), []);
    assert.deepEqual(shop.grants(a.person), []);
    assert.equal(shop.uses('ten', a.person), 0);
  }
});

test('a coupon expiring before acceptance leaves no order, grant or use', () => {
  const shop = makeShop(catalog);
  const offer = ok(shop.issue(ctx(a.person, feb - 1), both()));
  refused(shop.accept(ctx(a.person, feb), offer.key));
  assert.deepEqual(shop.orders(a.person), []);
  assert.deepEqual(shop.grants(a.person), []);
  assert.equal(shop.uses('ten', a.person), 0);
});

test('an accepted order keeps the exact price and rights revision after a catalog change', () => {
  const c = catalog();
  const shop = makeShop(() => c);
  const offer = ok(shop.issue(a, pick('a')));
  const original = structuredClone(offer.quote);
  const pending = ok(shop.accept(a, offer.key));
  Object.assign(c.items[0], { amountMinor: 24000, revision: 2, rightsRevision: 4 });
  refused(shop.settle(a, pending.orderId, 'receipt-new-price', 24000));
  assert.deepEqual(shop.grants(a.person), []);
  const paid = ok(shop.settle(a, pending.orderId, 'receipt-old-price', 20000));
  assert.deepEqual(paid.quote, original);
  period(paid, 'academic', jan, feb);
  const next = purchase(shop, pick('a'), 'receipt-next', ctx(a.person, jan + 1000));
  assert.equal(next.quote.totalMinor, 24000);
  period(next, 'academic', feb, day('2027-03-01'), 4);
  const old = shop.orders(a.person).find(order => order.id === paid.id);
  assert.deepEqual(old.quote, original);
  period(old, 'academic', jan, feb);
});

test('a positive settlement needs the exact total and a receipt, with one grant per line on replay', () => {
  const shop = makeShop(catalog);
  const { orderId } = accept(shop, both());
  refused(shop.settle(a, orderId, null, 36000));
  refused(shop.settle(a, orderId, 'bad-low', 35999));
  refused(shop.settle(a, orderId, 'bad-high', 36001));
  assert.deepEqual(shop.grants(a.person), []);
  const first = structuredClone(ok(shop.settle(a, orderId, 'receipt-3', 36000)));
  const later = ctx(a.person, jan + 2000);
  assert.deepEqual(ok(shop.settle(later, orderId, 'receipt-3', 36000)), first);
  refused(shop.settle(later, orderId, 'receipt-3', 35999));
  refused(shop.settle(later, orderId, 'other-receipt', 36000));
  period(first, 'academic', jan, feb);
  period(first, 'ai', jan, feb);
  assert.equal(shop.grants(a.person).length, 2);
  assert.equal(shop.orders(a.person).length, 1);
  assert.equal(shop.uses('ten', a.person), 1);
});

test('one receipt cannot fund another order even for an equally priced product', () => {
  const shop = makeShop(catalog);
  const original = purchase(shop, pick('c'), 'shared-ref');
  const other = accept(shop, pick('d'));
  refused(shop.settle(a, other.orderId, 'shared-ref', other.totalMinor));
  assert.deepEqual(shop.grants(a.person), original.grants);
  const paid = ok(shop.settle(a, other.orderId, 'independent-ref', 25000));
  period(paid, 'kids', jan, feb);
  assert.equal(shop.grants(a.person).length, 2);
});

test('the offer and order are bound to the student and their purchase market', () => {
  const shop = makeShop(catalog);
  const offer = ok(shop.issue(a, pick('a')));
  refused(shop.accept(b, offer.key));
  refused(shop.accept({ ...a, market: 'INTL', currency: 'USD' }, offer.key));
  const { orderId } = ok(shop.accept(a, offer.key));
  refused(shop.settle(b, orderId, 'wrong-person', 20000));
  assert.deepEqual(shop.grants(a.person), []);
  const paid = ok(shop.settle(a, orderId, 'owner-ref', 20000));
  refused(shop.settle(b, orderId, 'owner-ref', 20000));
  assert.deepEqual(shop.orders(b.person), []);
  assert.deepEqual(shop.grants(b.person), []);
  assert.deepEqual(shop.grants(a.person), paid.grants);
});

test('a personal full exemption requires null evidence and activates both items exactly once', () => {
  const shop = makeShop(catalog);
  const selection = { ids: ['a', 'b'], code: 'FREE' };
  refused(shop.issue(b, selection));
  const { orderId, totalMinor } = accept(shop, selection);
  assert.equal(totalMinor, 0);
  refused(shop.settle(a, orderId, 'fabricated', 0));
  refused(shop.settle(a, orderId, null, 1));
  assert.deepEqual(shop.grants(a.person), []);
  const first = structuredClone(ok(shop.settle(a, orderId, null, 0)));
  assert.deepEqual(ok(shop.settle(a, orderId, null, 0)), first);
  assert.deepEqual(lines(first.quote), [['a', 20000, 4000, 16000, 0], ['b', 30000, 6000, 24000, 0]]);
  period(first, 'academic', jan, feb);
  period(first, 'ai', jan, feb);
  assert.equal(shop.grants(a.person).length, 2);
  assert.equal(shop.uses('invite', a.person), 1);
  assert.equal(shop.uses('invite', b.person), 0);
});

test('coupon use is once per person across orders, independent of another student', () => {
  const shop = makeShop(catalog);
  purchase(shop, { ids: ['a'], code: 'TEN' }, 'first-student');
  const again = shop.issue(a, { ids: ['b'], code: 'TEN' });
  if (again.ok) refused(shop.accept(a, again.value.key));
  else refused(again);
  assert.equal(shop.grants(a.person).length, 1);
  assert.equal(shop.uses('ten', a.person), 1);
  assert.equal(shop.uses('ten', b.person), 0);
  const second = purchase(shop, { ids: ['b'], code: 'TEN' }, 'second-student', b);
  assert.equal(second.quote.totalMinor, 27000);
  assert.equal(shop.uses('ten', b.person), 1);
  assert.equal(shop.uses('ten', a.person), 1);
});

test('each purchased track extends only its own remaining balance for the same student', () => {
  const late = day('2027-01-21');
  const initial = [
    { person: a.person, productId: 'ai', rightsRevision: 2, from: day('2026-12-21'), until: late, orderId: 'old-ai' },
    { person: a.person, productId: 'technical', rightsRevision: 1, from: day('2026-12-21'), until: late, orderId: 'old-tech' },
    { person: b.person, productId: 'academic', rightsRevision: 3, from: day('2026-12-24'), until: day('2027-01-24'), orderId: 'other' },
  ];
  const old = structuredClone(initial);
  const shop = makeShop(catalog, initial);
  const order = purchase(shop, both(), 'early');
  period(order, 'academic', jan, feb);
  period(order, 'ai', late, day('2027-02-21'));
  const all = shop.grants(a.person);
  assert.equal(all.length, 4);
  for (const original of old.slice(0, 2)) {
    assert.deepEqual(all.find(g => g.orderId === original.orderId), original);
  }
  assert.deepEqual(shop.grants(b.person), [old[2]]);
});

test('monthly and annual terms clamp independently at month and leap-year boundaries', () => {
  const shop = makeShop(catalog);
  const start = day('2027-01-31');
  const month = purchase(shop, pick('a'), 'month', ctx(a.person, start));
  period(month, 'academic', start, day('2027-02-28'));
  const leap = day('2028-02-29');
  const year = purchase(shop, pick('ay', 'by'), 'annual', ctx(a.person, leap));
  assert.equal(year.quote.totalMinor, 450000);
  period(year, 'academic', leap, day('2029-02-28'));
  period(year, 'ai', leap, day('2029-02-28'));
});

test('temporary access pauses only covered items and overlapping dates count once', () => {
  const shop = makeShop(catalog, [], [
    { productId: 'ai', from: day('2027-01-10'), until: day('2027-01-17') },
    { productId: null, from: day('2027-01-15'), until: day('2027-01-20') },
  ]);
  const order = purchase(shop, both(), 'before-promo');
  period(order, 'academic', jan, day('2027-02-06'));
  period(order, 'ai', jan, day('2027-02-11'));
  assert.equal(order.quote.totalMinor, 36000);
});

test('the exclusive end of paid access never earns compensation from a later promotion', () => {
  const shop = makeShop(catalog, [], [
    { productId: 'ai', from: feb, until: day('2027-02-08') },
  ]);
  const order = purchase(shop, pick('b'), 'boundary');
  period(order, 'ai', jan, feb);
});

test('new purchases during free access are blocked by scope and resume at its exclusive end', () => {
  const shop = makeShop(catalog, [], [
    { productId: 'course-x', from: jan, until: feb },
    { productId: 'ai', from: jan, until: feb },
  ]);
  refused(shop.issue(a, pick('x')));
  refused(shop.issue(a, pick('a', 'b')));
  refused(shop.issue(ctx(a.person, feb - 1), pick('b')));
  assert.deepEqual(shop.orders(a.person), []);
  assert.deepEqual(shop.grants(a.person), []);
  assert.equal(ok(shop.issue(b, pick('a'))).quote.totalMinor, 20000);
  const restored = purchase(shop, pick('b'), 'after-promo', ctx(a.person, feb));
  period(restored, 'ai', feb, day('2027-03-01'));
});

test('a single course is permanent and is not a named group or a repeat purchase', () => {
  const shop = makeShop(catalog);
  const order = purchase(shop, pick('x'), 'one-course');
  assert.equal(order.name, null);
  assert.equal(order.quote.totalMinor, 10000);
  period(order, 'course-x', jan, null);
  assert.equal(shop.rename(a.person, order.id, 'مجموعة'), false);
  refused(shop.issue(a, pick('x')));
  assert.equal(shop.grants(a.person).length, 1);
});

test('a course group has an owner-only default name and renaming cannot change price or rights', () => {
  const shop = makeShop(catalog);
  const order = structuredClone(purchase(shop, pick('x', 'y'), 'courses'));
  assert.equal(order.name, 'مساري الخاص');
  assert.equal(order.quote.totalMinor, 22500);
  period(order, 'course-x', jan, null);
  period(order, 'course-y', jan, null);
  assert.equal(shop.rename(b.person, order.id, 'اسم آخر'), false);
  assert.deepEqual(shop.orders(a.person), [order]);
  assert.equal(shop.rename(a.person, order.id, 'تجربتي الأولى'), true);
  assert.deepEqual(shop.orders(a.person), [{ ...order, name: 'تجربتي الأولى' }]);
  assert.deepEqual(shop.grants(a.person), order.grants);
  assert.deepEqual(shop.orders(b.person), []);
  const named = purchase(shop, pick('x', 'y'), 'other-courses', b, 'رحلتي');
  assert.equal(named.name, 'رحلتي');
  assert.equal(shop.orders(a.person)[0].name, 'تجربتي الأولى');
});

test('the monthly assistant is an independent product with no track or course rights', () => {
  const shop = makeShop(catalog);
  const order = purchase(shop, pick('bot'), 'assistant');
  assert.equal(order.quote.totalMinor, 5000);
  assert.equal(order.name, null);
  period(order, 'assistant', jan, feb);
  assert.deepEqual(shop.grants(a.person), order.grants);
});

// Review regressions: same selection from two tabs, prepaid rights and renewal amount.
test('a second tab must get fresh consent if the selected balance changed',()=>{
  const shop=makeShop(catalog)
  const other=ok(shop.issue(a,pick('a','c')))
  purchase(shop,pick('a'),'settled-first')
  refused(shop.accept(a,other.key))
  assert.equal(shop.grants(a.person).length,1)
  ok(shop.issue(a,pick('a','c')))
})
test('free days apply to old credit once, and renewal starts after that credit',()=>{
  const old={person:a.person,productId:'academic',rightsRevision:1,from:jan,until:feb,orderId:'existing'}
  const shop=makeShop(catalog,[old],[
    {productId:null,from:day('2027-01-10'),until:day('2027-01-15')},
    {productId:'academic',from:day('2027-01-12'),until:day('2027-01-17')}])
  assert.equal(shop.grants(a.person)[0].until,day('2027-02-08'))
  assert.equal(old.until,feb)
  period(purchase(shop,pick('a'),'later'), 'academic',day('2027-02-08'),day('2027-03-08'))
})
test('renewal retains the bundle amount, one-time coupon does not recur',()=>{
  const q=quote(catalog(),both())
  assert.deepEqual(q.lines.map(l=>l.renewalMinor),[16000,24000])
  assert.deepEqual(q.lines.map(l=>l.finalMinor),[14400,21600])
  const row=purchase(makeShop(catalog),pick('x'),'course')
  assert.equal(row.grants[0].kind,'permanent')
  assert.equal(row.quote.lines[0].renewalMinor,null)
})
