// Private preview only. Only the bundled document and approved repository logos are served.
import { chromium } from 'playwright';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { PREVIEW_BROWSER, CAPTURE_DIR } = process.env;
if (!PREVIEW_BROWSER || !CAPTURE_DIR) throw Error('Missing preview configuration');
const html = await readFile(new URL('./dist/index.html', import.meta.url));
await mkdir(CAPTURE_DIR, { recursive: true });

const origin = 'http://127.0.0.1:4181';
const brand = new Map();
const lockup = 'masaarat-logo-lockup.png';
const logos = ['ai', 'tech', 'kids', 'academic'].flatMap(line =>
  ['-512.webp', '-1024.webp', '.png'].map(ext => 'masaarat-' + line + ext));
for (const name of [lockup, ...logos]) {
  // No request-derived path. Each URL, including its origin and lack of query, is exact.
  brand.set(origin + '/brand/' + name, fileURLToPath(new URL('../public/brand/' + name, import.meta.url)));
}

const screens = ['core', 'kids', 'academic', 'technical', 'course', 'topup', 'redeem'];
const locales = ['ar-EG', 'ar-MSA', 'ar-Gulf', 'en'];
const captures = new Set();
let blocked = 0, failures = 0;
const check = (test, label) => { if (!test) throw Error(label); };
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const visible = (scope, text) => scope.getByText(text, { exact: true }).waitFor({ state: 'visible' });
const press = (target, options) =>
  target.page().viewportSize().width === 320 ? target.tap(options) : target.click(options);
const codeInput = 'input[maxlength="64"]';
const phoneInput = 'input[type="tel"]';

function copy(locale) {
  const en = locale === 'en';
  const msa = locale === 'ar-MSA';
  return {
    dir: en ? 'ltr' : 'rtl',
    lang: en ? 'en' : 'ar',
    monthly: en ? 'Review monthly plan' : msa ? 'مراجعة الباقة الشهرية' : 'راجع الباقة الشهرية',
    annual: en ? 'Review annual plan' : msa ? 'مراجعة الباقة السنوية' : 'راجع الباقة السنوية',
    code: en ? 'Coupon code' : msa ? 'رمز الكوبون' : 'كود الكوبون',
    allowance: en
      ? ['150 assistant questions each month', '300 assistant questions each month']
      : ['١٥٠ سؤالًا للمساعد كل شهر', '٣٠٠ سؤال للمساعد كل شهر'],
    kids: en ? 'Kids is an optional, separate plan.'
      : msa ? 'باقة كيدز اختيارية ومستقلة.' : 'كيدز باقة اختيارية منفصلة.',
    details: en ? 'View details' : 'عرض التفاصيل',
    title: en ? 'Price details' : 'تفاصيل السعر',
    close: en ? 'Back to packages' : 'العودة إلى الباقات',
    paused: en ? 'Paid purchases are temporarily paused.' : 'الشراء المدفوع متوقف مؤقتًا.',
    quote: en ? 'Review price' : locale === 'ar-EG' ? 'راجع السعر' : 'مراجعة السعر',
    amount: en ? 'Agreed amount' : 'المبلغ المتفق عليه',
    activate: en ? 'Activate for free' : msa ? 'تفعيل الباقة مجانًا' : 'فعّل الباقة مجانًا',
    accept: en ? 'Accept invitation' : 'قبول الدعوة',
    accepted: en ? 'Accepted' : 'مقبولة',
    awaiting: en ? 'Awaiting receipt' : 'بانتظار الإيصال',
    freeConfirmed: en ? 'Free order confirmed' : 'تم تأكيد الطلب مجانًا',
    invalid: {
      'ar-EG': 'الكوبون مش متاح للاختيار ده، أو انتهى، أو وصل لحد الاستخدام.',
      'ar-MSA': 'الكوبون غير متاح لهذا الاختيار، أو انتهت صلاحيته أو استخداماته.',
      'ar-Gulf': 'الكوبون مو متاح لهالاختيار، أو انتهى وقته أو استخداماته.',
      en: 'This coupon is unavailable for this selection, expired or fully used.',
    }[locale],
  };
}

// Inspect the final amount, never the original price, code hint, or summary.
async function amount(node, zero) {
  await node.waitFor();
  const digits = (await node.innerText()).replace(/[٠-٩]/g, n => '٠١٢٣٤٥٦٧٨٩'.indexOf(n));
  check(/\d/.test(digits) && !/[-−]/.test(digits) && /[1-9]/.test(digits) === !zero, 'amount');
}

async function controls(scope, t, free = false) {
  const field = scope.locator('fieldset');
  await scope.locator('fieldset:enabled').waitFor();
  await visible(scope, t.paused);
  await button(field, t.quote).waitFor();
  check(await field.locator('select, [role="combobox"], input[type="checkbox"], a[href]').count() === 0, 'rail');
  check(await field.locator('button').count() === (free ? 2 : 1), 'actions');
  check(await button(field, t.activate).count() === Number(free), 'activation');
}

async function verifyCodeLabel(scope, t) {
  // The same text also heads the redemption page. Require the input's own label.
  const field = scope.locator('fieldset');
  const labeled = field.getByLabel(t.code, { exact: true }).and(field.locator(codeInput));
  await labeled.waitFor();
  const label = field.locator('label').filter({ has: scope.page().locator(codeInput) });
  check(await label.isVisible() && (await label.innerText()).trim() === t.code, 'coupon-label');
}

async function verifyPlanButtons(main, t) {
  const month = button(main, t.monthly);
  const year = button(main, t.annual);
  check(await month.count() === 2 && await year.count() === 2, 'plan-buttons');
  // Measure the rendered text of each button, including nested spans and wrapped lines.
  const inside = await month.or(year).evaluateAll(async buttons => {
    await document.fonts.ready;
    return buttons.length === 4 && buttons.every(button => {
      const box = button.getBoundingClientRect();
      const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let count = 0;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.data.trim()) continue;
        range.selectNodeContents(node);
        for (const part of range.getClientRects()) {
          if (!part.width || !part.height) continue;
          if (part.left < box.left - 1 || part.right > box.right + 1 ||
              part.top < box.top - 1 || part.bottom > box.bottom + 1) return false;
          count++;
        }
      }
      return count > 0 && box.left >= -1 && box.right <= window.innerWidth + 1;
    });
  });
  check(inside, 'button-text-overflow');
}

async function pricing({ root, page, screen, shot, t, step }) {
  const oneTime = screen === 'course' || screen === 'topup';
  let trigger;
  step('selection');
  if (oneTime) {
    const section = root.locator('#question-topup');
    if (screen === 'course') await section.locator('select').nth(1).selectOption('synthetic');
    const article = section.locator('article').nth(screen === 'course' ? 0 : 1);
    trigger = button(article, t.details);
  } else if (screen === 'core' || screen === 'kids') {
    trigger = button(root.locator('main'), t.monthly).first();
  } else {
    trigger = button(root.locator('main article').first(), t.details);
  }
  await trigger.waitFor();
  await press(trigger, { trial: true });
  await shot('select');
  if (screen === 'core' || screen === 'kids') await verifyPlanButtons(root.locator('main'), t);
  if (screen === 'course') {
    const benefits = await root.locator('#question-topup article').first().innerText();
    check(!/at any time|anytime|في أي وقت/i.test(benefits), 'purchase-promise');
  }
  step('open');
  await press(trigger);
  const modal = page.getByRole('dialog');
  await modal.getByRole('heading', { name: new RegExp('^' + t.title + ' — .+') }).waitFor();
  check(await modal.getAttribute('dir') === t.dir, 'dialog-direction');
  await controls(modal, t);
  check(await modal.locator(codeInput).count() === Number(!oneTime), 'code-field');
  if (!oneTime) await verifyCodeLabel(modal, t);
  if (screen === 'core') {
    await visible(modal, t.allowance[0]);
    await visible(modal, t.kids);
  }
  step('positive');
  await press(button(modal, t.quote));
  const final = oneTime
    ? modal.locator('fieldset p').filter({ hasText: t.amount })
    : modal.locator('fieldset strong');
  await amount(final, false);
  await controls(modal, t);
  check(await modal.locator(phoneInput).count() === 0, 'unexpected-phone');
  await shot('price', modal);
  step('back');
  await press(button(modal, t.close));
  await modal.waitFor({ state: 'hidden' });
  await trigger.waitFor();
  check(await trigger.isEnabled(), 'return');
  if (screen === 'core') {
    // Check the other plan's summary without issuing a second quote.
    step('pro-plus');
    await press(button(root.locator('main'), t.monthly).nth(1));
    await controls(modal, t);
    await verifyCodeLabel(modal, t);
    await visible(modal, t.allowance[1]);
    await visible(modal, t.kids);
    await press(button(modal, t.close));
    await modal.waitFor({ state: 'hidden' });
  }
  return [oneTime ? 'one_time_quote' : 'quote'];
}

async function redeem({ root, shot, t, step }) {
  const code = root.locator(codeInput);
  const phone = root.locator(phoneInput);
  const activate = button(root, t.activate);
  const total = root.locator('fieldset strong');
  const review = () => press(button(root, t.quote));
  await controls(root, t);
  await verifyCodeLabel(root, t);
  step('complimentary');
  await code.fill('FREE');
  await review();
  await amount(total, true);
  await controls(root, t, true);
  check(await activate.isEnabled() && await phone.count() === 0, 'free-without-phone');
  await shot('free');

  step('remove');
  await code.fill('');
  await controls(root, t);
  check(await total.count() === 0, 'retained-total');
  await review();
  await amount(total, false);
  await controls(root, t);
  await shot('removed');

  step('invalid');
  await code.fill('INVALID');
  await review();
  await root.getByRole('alert').filter({ hasText: t.invalid }).waitFor();
  await controls(root, t);
  check(await total.count() === 0, 'invalid-total');
  await shot('invalid');

  step('phone');
  await code.fill('PHONE');
  await review();
  await amount(total, true);
  await controls(root, t, true);
  await phone.waitFor();
  check(await activate.isDisabled() && await phone.getAttribute('dir') === 'ltr', 'required-phone');
  check(await root.getByRole('alert').count() === 0, 'stale-error');
  await phone.fill('+12025550123');
  check(await activate.isEnabled(), 'phone-ready');
  await shot('phone');
  step('activate');
  await press(activate);
  await visible(root, 'REVIEW-FREE');
  await root.locator('p').filter({ hasText: t.freeConfirmed }).waitFor();
  check(!/الدفع مؤكد|Payment confirmed/i.test(await root.innerText()), 'paid-confirmation');
  await amount(root.locator('p').filter({ hasText: t.amount }), true);
  check(await root.locator('fieldset, input[type="file"]').count() === 0, 'free-receipt');
  await shot('active');
  return ['quote', 'quote', 'quote', 'quote', 'create_order'];
}

async function invitation({ root, t, shot, step }) {
  const main = root.locator('main');
  const accept = button(main, t.accept);
  step('invitation');
  await accept.waitFor();
  check(await accept.isEnabled() && await main.locator('input, select').count() === 0, 'invite-controls');
  await shot('before');
  step('accept');
  await press(accept);
  await visible(main, t.accepted);
  check(await accept.count() === 0 && await main.getByRole('alert').count() === 0, 'invite-result');
  await shot('accepted');
  return ['accept'];
}

async function order({ root, t, shot, step }) {
  step('prior-order');
  const card = root.locator('article').filter({ has: root.page().getByText('REVIEW-ORDER', { exact: true }) });
  await card.locator('p').filter({ hasText: t.awaiting }).waitFor();
  const receipt = card.locator('input[type="file"]');
  await receipt.waitFor();
  check(await receipt.isEnabled() && (await receipt.getAttribute('accept'))?.includes('image/png'), 'receipt-input');
  await shot('awaiting');
  return [];
}

const readOnly = new Set(['invitation', 'my_list', 'order', 'my_mail_preferences', 'access_notice']);

async function exercise(browser, locale, width, screen) {
  const mobile = width === 320;
  const suffix = locale.toLowerCase() + '-' + width;
  const id = screen + '-' + suffix;
  const t = copy(locale);
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 960 },
    deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile,
    locale: t.lang === 'en' ? 'en-US' : locale === 'ar-Gulf' ? 'ar-AE' : 'ar-EG',
    timezoneId: 'Africa/Cairo', reducedMotion: 'reduce',
    serviceWorkers: 'block', offline: true,
  });
  let phase = 'load', served = false, errors = 0;
  const step = value => { phase = value; };
  const deny = kind => {
    blocked++;
    console.error('PREVIEW_BLOCKED', id, phase, kind);
  };
  const refuse = route => {
    if (/^(data|blob):/.test(route.request().url())) return route.continue();
    deny(route.request().resourceType());
    return route.abort('blockedbyclient');
  };
  try {
    // The context fallback covers other pages and workers. No URL is logged.
    await context.route('**/*', refuse);
    await context.routeWebSocket('**/*', async ws => {
      deny('websocket');
      await ws.close();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', () => { errors++; });
    page.on('popup', () => { errors++; });
    const url = origin + '/?' + new URLSearchParams({ screen, locale });
    await page.route('**/*', async route => {
      const request = route.request();
      if (!served && request.url() === url && request.method() === 'GET' &&
          request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        served = true;
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      }
      const image = brand.get(request.url());
      if (image && request.method() === 'GET' && request.resourceType() === 'image') {
        try {
          return await route.fulfill({
            path: image, contentType: image.endsWith('.webp') ? 'image/webp' : 'image/png',
          });
        } catch {
          deny('brand-image');
          return route.abort('failed').catch(() => {});
        }
      }
      return refuse(route);
    });
    await page.goto(url, { waitUntil: 'load' });
    const root = page.locator('[data-screen="' + screen + '"][data-locale="' + locale + '"]');
    await root.waitFor();
    check(served && await page.evaluate(({ width, dir, lang }) =>
      window.innerWidth === width && document.documentElement.dir === dir &&
      document.documentElement.lang === lang, { width, dir: t.dir, lang: t.lang }), 'locale-viewport');

    const shot = async (state, modal) => {
      const name = screen + '-' + state + '-' + suffix + '.png';
      check(/^[a-z0-9-]+\.png$/.test(name) && !captures.has(name), 'capture-name');
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      });
      const images = await page.locator('img[src^="/brand/"]:visible').evaluateAll(async nodes =>
        Promise.all(nodes.map(async image => {
          try { await image.decode(); } catch { return null; }
          return image.complete && image.naturalWidth > 0 && image.naturalHeight > 0 ? image.currentSrc : null;
        })));
      check(images.every(src => brand.has(src)), 'broken-logo');
      if (['core', 'kids', 'academic', 'technical', 'invite'].includes(screen) || await root.locator('header[data-account-view]').count()) {
        check(images.includes(origin + '/brand/' + lockup), 'missing-logo');
      }
      const line = { kids: 'kids', academic: 'academic', technical: 'tech' }[screen];
      if (line) check(images.some(src => src.startsWith(origin + '/brand/masaarat-' + line)), 'line-logo');
      await page.screenshot({
        path: join(CAPTURE_DIR, name), fullPage: !modal,
        type: 'png', animations: 'disabled', caret: 'hide',
      });
      captures.add(name);
      const fits = await (modal || root).evaluate((node, isDialog) => {
        const rect = node.getBoundingClientRect();
        return rect.left >= -1 && rect.right <= window.innerWidth + 1 &&
          node.scrollWidth <= node.clientWidth + 1 &&
          (isDialog ? rect.top >= -1 && rect.bottom <= window.innerHeight + 1
            : document.documentElement.scrollWidth <= window.innerWidth + 1);
      }, !!modal);
      if (!fits) {
        failures++;
        console.error('PREVIEW_FAILED', name, 'overflow');
      }
    };
    const inspect = { redeem, invite: invitation, order }[screen] ?? pricing;
    const expected = await inspect({ page, root, t, screen, step, shot });
    step('audit');
    const calls = await page.evaluate(() => window.__qaActions);
    check(Array.isArray(calls) && !calls.includes('blocked'), 'fixture');
    const transactions = calls.filter(action => !readOnly.has(action));
    check(JSON.stringify(transactions) === JSON.stringify(expected), 'unexpected-action');
    check(page.url() === url && errors === 0, 'page-error');
  } catch (error) {
    failures++;
    const tag = error?.message;
    console.error('PREVIEW_FAILED', id, phase, /^[a-z-]{1,45}$/.test(tag) ? tag : 'browser');
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch({
  executablePath: PREVIEW_BROWSER, headless: true, chromiumSandbox: true,
  args: ['--disable-background-networking'],
});
try {
  for (const locale of locales) {
    for (const width of [320, 1280]) {
      const before = captures.size, prior = failures + blocked;
      for (const screen of screens) await exercise(browser, locale, width, screen);
      const count = captures.size - before;
      if (count === 17 && failures + blocked === prior) console.log('PREVIEW_OK', locale, width, count);
      else failures++;
    }
  }
} finally {
  await browser.close();
}
console.log('PREVIEW_DONE', captures.size, blocked);
if (failures || blocked || captures.size !== 136) process.exitCode = 1;
