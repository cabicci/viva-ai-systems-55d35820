// Pure URL contracts. No router, session, checkout or grant is created here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pricingDestination, unifiedPricingIntent } from './1336-links.ts';

const ready = Object.freeze(['technical', 'academic', 'kids']);
const locales = ['ar-EG', 'ar-MSA', 'ar-Gulf', 'en'];
const intent = (fields = {}) => ({
  line: null, topup: false, payment: null, locale: null, ...fields,
});
const destination = input => pricingDestination(input, ready);

test('only an explicitly ready legacy section can redirect, with or without a trailing slash', () => {
  for (const line of ready) {
    for (const suffix of ['', '/']) {
      const path = '/' + line + '/pricing' + suffix;
      assert.equal(pricingDestination(path, []), null);
      assert.equal(pricingDestination(path, ready.filter(other => other !== line)), null);
      assert.equal(pricingDestination(path, [line]), '/pricing?line=' + line);
      assert.equal(destination(path), '/pricing?line=' + line);
      assert.deepEqual(unifiedPricingIntent(path), null);
    }
  }
});

test('the original path fixes the section, even if the query requests a different ready section', () => {
  const input = '/kids/pricing?line=technical&locale=ar-EG&line=academic';
  assert.equal(pricingDestination(input, ['technical', 'academic']), null);
  assert.equal(destination(input), '/pricing?line=kids&locale=ar-EG');
  assert.equal(destination('/academic/pricing?line=kids#kids'), '/pricing?line=academic');
  assert.equal(destination('/technical/pricing?line=ai'), '/pricing?line=technical');
});

test('return hints keep the canonical order, supported locales and both payment notices', () => {
  for (const line of ready) {
    for (const locale of locales) {
      for (const payment of ['canceled', 'success']) {
        const old = '/' + line + '/pricing/?payment=' + payment + '&locale=' + locale + '#question-topup';
        const next = '/pricing?line=' + line + '&locale=' + locale + '&payment=' + payment + '#question-topup';
        assert.equal(destination(old), next);
        assert.deepEqual(unifiedPricingIntent(next), intent({ line, locale, payment, topup: true }));
        assert.equal(destination(next), null);
        assert.equal(destination(next) ?? next, next);
      }
    }
  }
});

test('legacy redirects drop purchase data, identity, arbitrary targets and unrecognized fragments', () => {
  const privateFields = [
    'price=1', 'amount=1', 'currency=USD', 'market=INTL', 'plan=pro', 'interval=year',
    'coupon=DEMO', 'code=DEMO', 'invite=demo', 'email=test%40example.invalid',
    'student=sample', 'parent=sample', 'childId=sample', 'beneficiary=sample',
    'order=sample', 'session_id=sample', 'wallet_scope=family', 'next=https%3A%2F%2Fexample.invalid',
  ].join('&');
  const query = '?payment=success&' + privateFields + '&locale=en#unexpected';
  assert.equal(destination('/kids/pricing' + query), '/pricing?line=kids&locale=en&payment=success');
  assert.deepEqual(unifiedPricingIntent('/pricing' + query), intent({ locale: 'en', payment: 'success' }));
});

test('invalid or duplicated locale and payment hints disappear without dropping independent valid hints', () => {
  for (const query of [
    'locale=xx&payment=paid',
    'locale=&payment=',
    'locale=en&locale=en&payment=success&payment=success',
    'locale=ar-EG&locale=en&payment=canceled&payment=success',
  ]) {
    assert.equal(destination('/technical/pricing?' + query + '#question-topup'),
      '/pricing?line=technical#question-topup');
    assert.deepEqual(unifiedPricingIntent('/pricing?line=technical&' + query + '#question-topup'),
      intent({ line: 'technical', topup: true }));
  }
  assert.equal(destination('/academic/pricing?locale=en&payment=canceled&payment=success'),
    '/pricing?line=academic&locale=en');
  assert.deepEqual(unifiedPricingIntent('/pricing?locale=en&locale=ar-Gulf&payment=canceled'),
    intent({ payment: 'canceled' }));
});

test('unified pricing accepts only one known line and keeps unrelated valid hints', () => {
  assert.deepEqual(unifiedPricingIntent('/pricing'), intent());
  assert.deepEqual(unifiedPricingIntent('/pricing/'), intent());
  for (const line of ['ai', ...ready]) {
    assert.deepEqual(unifiedPricingIntent('/pricing/?line=' + line), intent({ line }));
  }
  for (const query of ['line=', 'line=KIDS', 'line=unknown', 'line=kids&line=technical',
    'line=ai&line=ai', 'line=&line=academic']) {
    assert.deepEqual(unifiedPricingIntent('/pricing?' + query + '&locale=ar-MSA&payment=success'),
      intent({ locale: 'ar-MSA', payment: 'success' }));
  }
});

test('legacy Kids cancellation selects the family section without another redirect or a top-up', () => {
  for (const url of [
    '/pricing?payment=canceled#kids',
    '/pricing/?line=ai&payment=canceled#kids',
    '/pricing?line=technical&line=academic&payment=canceled#kids',
  ]) {
    assert.equal(destination(url), null);
    assert.deepEqual(unifiedPricingIntent(url), intent({ line: 'kids', payment: 'canceled' }));
  }
  assert.deepEqual(unifiedPricingIntent('/pricing?line=academic&locale=en#kids'),
    intent({ line: 'kids', locale: 'en' }));
});

test('a family top-up keeps its section while a generic canceled top-up carries no owner or wallet', () => {
  const family = destination('/kids/pricing?locale=ar-EG#question-topup');
  assert.equal(family, '/pricing?line=kids&locale=ar-EG#question-topup');
  assert.deepEqual(unifiedPricingIntent(family), intent({ line: 'kids', locale: 'ar-EG', topup: true }));
  assert.deepEqual(unifiedPricingIntent('/pricing?locale=ar-EG#question-topup'),
    intent({ locale: 'ar-EG', topup: true }));
  assert.deepEqual(unifiedPricingIntent('/pricing?payment=canceled#question-topup'),
    intent({ payment: 'canceled', topup: true }));
  assert.deepEqual(unifiedPricingIntent('/pricing?childId=sample&wallet_scope=family#question-topup'),
    intent({ topup: true }));
  assert.deepEqual(unifiedPricingIntent('/pricing?topup=true&line=kids'), intent({ line: 'kids' }));
});

test('success, family, authentication, lessons, invitations and manual order links stay outside both helpers', () => {
  for (const path of [
    '/kids/family', '/kids/family?payment=success', '/kids/family?locale=ar-Gulf',
    '/login?intent=kids&locale=ar-EG', '/account', '/account?payment=success&session_id=sample',
    '/academic?payment=success&locale=en', '/technical/curriculum?payment=success&locale=ar-EG',
    '/academic/learn/sample', '/technical/learn/sample', '/courses/kids/sample',
    '/payments', '/payments?order=00000000-0000-4000-8000-000000000001',
    '/admin/commerce?order=00000000-0000-4000-8000-000000000001',
    '/invitations/sample', '/coupons/sample', '/ai/pricing', '/kids', '/technical', '/academic',
  ]) {
    assert.equal(destination(path), null);
    assert.equal(unifiedPricingIntent(path), null);
  }
});

test('neither helper normalizes external or ambiguous paths into an allowed route', () => {
  for (const path of [
    '', '/', 'pricing', 'kids/pricing', 'https://example.invalid/pricing?line=kids',
    'https://example.invalid/kids/pricing', '//example.invalid/academic/pricing', '//pricing',
    '/kids//pricing', '/kids/pricing//', '/pricing//', '/pricing/extra', '/technical/pricing/extra',
    '/kids/../pricing', '/x/../kids/pricing', '/academic/./pricing', '/x/%2e%2e/pricing',
    '/kids%2Fpricing', '/kids\\pricing', '/KIDS/pricing', '/Pricing',
  ]) {
    assert.equal(destination(path), null);
    assert.equal(unifiedPricingIntent(path), null);
  }
});
