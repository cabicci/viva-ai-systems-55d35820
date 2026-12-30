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

const screens = ['pricing', 'return', 'noaccess', 'active', 'expired', 'revoked', 'foreign', 'invalid', 'loading', 'error', 'list'];
const fixed = '2031-01-14T11:45:00.000Z';
const ui = new Map();
const locales = ['ar-EG', 'ar-MSA', 'ar-Gulf', 'en'];
const captures = new Set();
let blocked = 0, failures = 0;
const check = (test, label) => { if (!test) throw Error(label); };
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const visible = (scope, text) => scope.getByText(text, { exact: true }).waitFor({ state: 'visible' });
const press = (target, options) =>
  target.page().viewportSize().width === 320 ? target.tap(options) : target.click(options);
for (const locale of locales) {
  ui.set(locale, JSON.parse(await readFile(new URL('../src/locales/' + locale + '/ui.json', import.meta.url), 'utf8')));
}

function copy(locale) {
  const en = locale === 'en', msa = locale === 'ar-MSA';
  return {
    dir: en ? 'ltr' : 'rtl', lang: en ? 'en' : 'ar', strings: ui.get(locale),
    sample: en ? 'Private preview · Sample prices and orders only' : 'معاينة خاصة · الأسعار والطلبات تجريبية',
    monthly: en ? 'Review monthly plan' : msa ? 'مراجعة الباقة الشهرية' : 'راجع الباقة الشهرية',
    annual: en ? 'Review annual plan' : msa ? 'مراجعة الباقة السنوية' : 'راجع الباقة السنوية',
    title: en ? 'Price details' : 'تفاصيل السعر',
    paused: en ? 'Paid purchases are temporarily paused.' : 'الشراء المدفوع متوقف مؤقتًا.',
    quote: en ? 'Review price' : locale === 'ar-EG' ? 'راجع السعر' : 'مراجعة السعر',
    orders: en ? 'Orders' : 'الطلبات', refresh: en ? 'Refresh' : 'تحديث',
    receipt: en ? 'View receipt' : 'عرض الإيصال',
    pending: en ? 'Pending review' : 'بانتظار المراجعة',
    confirmed: en ? 'Payment confirmed' : 'الدفع مؤكد',
    invitation: en ? 'Paid invitation access waits for confirmed payment.' : 'صلاحية الدعوة المدفوعة تنتظر تأكيد الدفع.',
    waiting: {
      'ar-EG':'بيانات اشتراكك مش ظاهرة دلوقتي. اضغط تحديث، ولو فضلت المشكلة تواصل مع الدعم.',
      'ar-MSA':'لا تظهر بيانات اشتراكك حاليًا. اضغط على تحديث، وإذا استمرت المشكلة فتواصل مع الدعم.',
      'ar-Gulf':'بيانات اشتراكك ما تظهر الحين. اضغط تحديث، وإذا استمرت المشكلة تواصل مع الدعم.',
      en:'Your subscription details are unavailable right now. Select Refresh. If the problem continues, contact support.',
    }[locale],
    scheduled: { en:'Your subscription has not started yet.', 'ar-EG':'مدة اشتراكك لسه ما بدأتش.',
      'ar-MSA':'لم تبدأ مدة اشتراكك بعد.', 'ar-Gulf':'مدة اشتراكك ما بدأت للحين.' }[locale],
    active: en ? 'Active' : 'نشطة', expired: en ? 'Expired' : 'منتهية',
    revoked: en ? 'Revoked' : 'ملغاة', cancelled: en ? 'Cancelled' : 'الطلب ملغى',
    cairo: en ? 'Cairo time' : 'بتوقيت القاهرة',
    start: en ? 'Subscription starts' : 'بداية الاشتراك',
    end: en ? 'Subscription ends' : 'نهاية الاشتراك',
  };
}

const normalize = s => s.replace(/[\s\u200e\u200f\u061c]/g, '');
const money = (t, amount, currency) => normalize(new Intl.NumberFormat(t.lang === 'en' ? 'en-US' : 'ar',
  { style:'currency', currency }).format(amount));
const counts = page => page.evaluate(() => ['my_list','order'].map(
  key => window.__qaActions.filter(a => a === key).length));
async function bothReadAgain(page, before) {
  await page.waitForFunction(previous => ['my_list','order'].every(
    (key,i) => window.__qaActions.filter(a => a === key).length > previous[i]), before);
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


async function pricing({root,page,t,shot,step,locale}) {
  const main = root.locator('main');
  await main.getByRole('heading', {name:t.strings['pricing.hero.title'], level:1, exact:true}).waitFor();
  const pro = main.locator('article').filter({has:page.getByRole('heading',{name:'Pro',level:2,exact:true})});
  const trigger = button(pro,t.monthly);
  await trigger.waitFor();
  step('sample-price');
  await verifyPlanButtons(main,t);
  const terms = normalize(await pro.innerText());
  check(terms.includes('123EGP/'+t.strings['pricing.price.month']) &&
    terms.includes('4.56USD/'+t.strings['pricing.price.month']), 'plan-amounts');
  await shot('plans');
  step('open');
  await press(trigger);
  const modal = page.getByRole('dialog');
  await modal.getByRole('heading',{name:t.title+' — Pro',exact:true}).waitFor();
  await visible(modal,t.paused);
  check(await modal.getAttribute('dir') === t.dir, 'modal-dir');
  const field = modal.locator('fieldset');
  await button(field,t.quote).waitFor();
  await press(button(field,t.quote));
  const total = field.locator('strong');
  await total.waitFor();
  check(normalize(await total.innerText()) === (locale==='ar-EG' ? money(t,123,'EGP') : money(t,4.56,'USD')),
    'sample-total');
  check(await field.locator('button').count()===1 &&
    !await field.locator('select, [role="combobox"], a[href], input[type="checkbox"]').count(), 'paid-rail');
  await shot('quote',modal);
  return ['quote'];
}

const dates = {
  scheduled: ['2031-01-19T22:15:30.000Z','2031-02-19T22:15:30.000Z'],
  active: ['2030-12-31T22:15:30.000Z','2031-01-31T22:15:30.000Z'],
  expired: ['2030-11-30T22:15:30.000Z','2030-12-31T22:15:30.000Z'],
};
async function confirmed(card,t,kind) {
  await card.locator('p').filter({hasText:t.confirmed}).first().waitFor();
  await button(card,t.receipt).waitFor();
  const text = await card.innerText();
  check(normalize(text).includes(money(t,123,'EGP')) && !text.includes(t.pending), 'confirmed-price');
  check(await card.locator('input[type=file]').count()===0, 'after-upload');
  const times = card.locator('time[datetime]');
  if (kind === 'noaccess' || kind === 'revoked') {
    await visible(card,kind==='noaccess'?t.waiting:t.revoked);
    check(!(await card.innerText()).includes(t.invitation), 'invitation-on-order');
    check(!await times.count() && !text.includes(t.active), 'no-active-access');
    return;
  }
  await visible(card,t[kind]);
  check((await card.innerText()).includes(t.cairo) && await times.count()===2, 'cairo-range');
  for (const [i,iso] of dates[kind].entries()) {
    const node = times.nth(i);
    check(await node.getAttribute('datetime')===iso, 'date-boundary');
    const matches=await node.evaluate((time, {iso,lang,label})=>{
      const format={timeZone:'Africa/Cairo'}, date=new Date(iso);
      const language=lang==='en'?'en':'ar-EG';
      return time.parentElement.textContent.includes(label) &&
        time.textContent.includes(date.toLocaleDateString(language,format)) &&
        time.textContent.includes(date.toLocaleTimeString(language,format));
    },{iso,lang:t.lang,label:i?t.end:t.start});
    check(matches,'cairo-date-time');
  }
}

async function account({root,t,screen,page,shot,step}) {
  const main=root.locator('main');
  await main.getByRole('heading',{level:1,name:t.orders,exact:true}).waitFor();
  const refresh=button(main,t.refresh);
  await refresh.waitFor();
  const card=main.locator('article').filter({has:page.getByText('DEMO-539',{exact:true})});
  const state=key=>t.strings['payments.state.'+key];
  const noDetails = async () => {
    check(!await main.locator('article, input[type=file], time').count() &&
      !/DEMO-|123\.00|١٢٣/.test(await main.innerText()), 'order-privacy');
  };
  step(screen);
  if (screen==='foreign'||screen==='invalid'||screen==='loading') {
    await visible(main,state(screen==='loading'?'loading':'requestedMissing'));
    await noDetails();
    const tally=await counts(page);
    check(tally.every(n=>screen==='invalid'?n===0:n>0),'read-scope');
    await shot('state');
    return [];
  }
  if (screen==='error') {
    const alert=main.getByRole('alert');
    await visible(alert,state('requestedError'));
    await noDetails();
    await shot('failed');
    const before=await counts(page);
    step('retry');
    await press(button(alert,state('retry')));
    await bothReadAgain(page,before);
    await alert.waitFor({state:'hidden'});
    await confirmed(card,t,'active');
    await shot('recovered');
    return [];
  }
  if (screen==='return') {
    await card.locator('p').filter({hasText:t.pending}).waitFor();
    await button(card,t.receipt).waitFor();
    check(!await card.locator('time').count() && !((await card.innerText()).includes(t.confirmed)) &&
      normalize(await card.innerText()).includes(money(t,123,'EGP')), 'pending');
    await shot('before');
    const before=await counts(page);
    const original=await card.elementHandle();
    step('hidden');
    await page.evaluate(()=>{
      Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange',{bubbles:true}));
      window.dispatchEvent(new Event('qa539:approval'));
    });
    check((await counts(page)).every((n,i)=>n===before[i]) &&
      (await card.innerText()).includes(t.pending), 'hidden-read');
    step('foreground');
    await page.evaluate(()=>{
      delete document.visibilityState;
      delete document.hidden;
      if(document.visibilityState!=='visible') throw Error('visibility');
      document.dispatchEvent(new Event('visibilitychange',{bubbles:true}));
    });
    await bothReadAgain(page,before);
    await confirmed(card,t,'scheduled');
    check(await original.evaluate(node=>node.isConnected), 'remount');
    await shot('after');
    return [];
  }
  await confirmed(card,t,screen==='list'?'active':screen);
  if(screen==='list') {
    const cancelled=main.locator('article').filter({has:page.getByText('DEMO-540',{exact:true})});
    await cancelled.locator('p').filter({hasText:t.cancelled}).waitFor();
    check(!await cancelled.locator('time,input[type=file]').count() &&
      await main.locator('time').count()===4, 'list-rights');
  }
  if(screen==='noaccess') {
    step('manual-refresh');
    const before=await counts(page);
    await press(refresh);
    await bothReadAgain(page,before);
    await confirmed(card,t,'noaccess');
  }
  await shot('state');
  return [];
}
const readOnly = new Set(['my_list', 'order', 'my_mail_preferences', 'access_notice']);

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
    await page.clock.setFixedTime(new Date(fixed));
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
      if (screen !== 'pricing') {
        const main = root.locator('main');
        const words = await main.innerText();
        const renewalCopy = locale === 'en'
          ? ['Renew with a new payment', 'Manual renewal needs another confirmed payment']
          : ['تجديد بدفعة جديدة', 'التجديد اليدوي يحتاج دفعة مؤكدة جديدة'];
        check(!renewalCopy.some(text => normalize(words).includes(normalize(text))), 'renewal-paused');
        check(await main.evaluate((main, {screen,state}) => {
          const ctx = document.createElement('canvas').getContext('2d', {willReadFrequently:true});
          const paint = (node, color) => {
            const layers=[];
            for (let n=node; n; n=n.parentElement) layers.push(getComputedStyle(n).backgroundColor);
            ctx.fillStyle='white';
            ctx.fillRect(0,0,1,1);
            for (const layer of layers.reverse()) {
              ctx.fillStyle=layer;
              ctx.fillRect(0,0,1,1);
            }
            if (color) {
              ctx.fillStyle=color;
              ctx.fillRect(0,0,1,1);
            }
            const channels=Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3)
              .map(n=>n/255).map(n=>n<=0.04045?n/12.92:((n+0.055)/1.055)**2.4);
            return channels[0]*0.2126+channels[1]*0.7152+channels[2]*0.0722;
          };
          const ratio = (node,color) => {
            const bg=paint(node), fg=paint(node,color);
            return (Math.max(bg,fg)+0.05)/(Math.min(bg,fg)+0.05);
          };
          const links=Array.from(main.querySelectorAll('a'));
          if(links.length < (screen==='noaccess'?3:screen==='list'?1:2)) return false;
          for(const a of links) {
            const css=getComputedStyle(a);
            if(!a.getBoundingClientRect().width || !css.textDecorationLine.includes('underline') ||
              ratio(a,css.color)<4.5) return false;
          }
          if(screen==='error' && state==='failed'){
            const alert=main.querySelector('[role=alert]');
            const message=alert?.querySelector('p');
            if(!message || ratio(message,getComputedStyle(message).color)<4.5) return false;
            const marker=message.querySelector('span.bg-destructive[aria-hidden="true"]');
            if(!marker || !marker.getBoundingClientRect().width ||
              ratio(message,getComputedStyle(marker).backgroundColor)<3) return false;
          }
          return true;
        },{screen,state}), 'read-contrast');
      }
      const images = await page.locator('img[src^="/brand/"]:visible').evaluateAll(async nodes =>
        Promise.all(nodes.map(async image => {
          try { await image.decode(); } catch { return null; }
          return image.complete && image.naturalWidth > 0 && image.naturalHeight > 0 ? image.currentSrc : null;
        })));
      check(images.every(src => brand.has(src)), 'broken-logo');
      check(images.includes(origin + '/brand/' + lockup), 'missing-logo');
      check(await page.evaluate(({fixed,dir,sample})=>{
        const tag=document.querySelector('[data-sample]');
        if(!tag || tag.textContent.trim()!==sample || tag.getBoundingClientRect().height<10 ||
          new Date().toISOString()!==fixed) return false;
        const node=document.querySelector('[role=dialog] h2') || document.querySelector('main h1');
        if(!node || !node.getBoundingClientRect().height || getComputedStyle(node).direction!==dir)
          return false;
        // Compare rendered palette colors rather than raw CSS token spellings.
        const context=document.createElement('canvas').getContext('2d');
        const rgb=value=>{
          context.clearRect(0,0,1,1);
          context.fillStyle=value;
          context.fillRect(0,0,1,1);
          return [...context.getImageData(0,0,1,1).data];
        };
        const style=getComputedStyle(tag);
        const fg=rgb(style.backgroundColor),bg=rgb(style.color),title=rgb(getComputedStyle(node).color);
        const distinct=(a,b)=>a[3]===255 && b[3]===255 &&
          Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1])+Math.abs(a[2]-b[2])>180;
        return distinct(fg,bg) && distinct(title,bg);
      },{fixed,dir:t.dir,sample:t.sample}),'theme-clock');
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
    const inspect = screen === 'pricing' ? pricing : account;
    const expected = await inspect({ page, root, t, screen, step, shot, locale });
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
      if (count === 14 && failures + blocked === prior) console.log('PREVIEW_OK', locale, width, count);
      else failures++;
    }
  }
} finally {
  await browser.close();
}
console.log('PREVIEW_DONE', captures.size, blocked);
if (failures || blocked || captures.size !== 112) process.exitCode = 1;
