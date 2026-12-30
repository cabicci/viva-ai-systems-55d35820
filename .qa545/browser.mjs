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
// Lovable virtual assets aren't files on this runner. Only these exact
// decorative brand images may use a local inert placeholder.
const marks=new Set();
for (const shade of ['slate','white']){
  const filename='stripe-wordmark-'+shade+'.svg';
  const {url}=JSON.parse(await readFile(new URL('../src/assets/billing/'+filename+'.asset.json',import.meta.url),'utf8'));
  if (!url.startsWith('/__l5e/') || !url.endsWith('/'+filename) || new URL(url,origin).origin!==origin) throw Error('asset');
  marks.add(origin+url);
}
if(marks.size!==2)throw Error('marks');
const lockup = 'masaarat-logo-lockup.png';
const logos = ['ai', 'tech', 'kids', 'academic'].flatMap(line =>
  ['-512.webp', '-1024.webp', '.png'].map(ext => 'masaarat-' + line + ext));
for (const name of [lockup, ...logos]) {
  // No request-derived path. Each URL, including its origin and lack of query, is exact.
  brand.set(origin + '/brand/' + name, fileURLToPath(new URL('../public/brand/' + name, import.meta.url)));
}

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
  const en=locale==='en';
  return {dir:en?'ltr':'rtl',lang:en?'en':'ar',monthly:ui.get(locale)['pricing.cta.payMonthly'],
    quote:en?'Review price':locale==='ar-EG'?'راجع السعر':'مراجعة السعر'};
}
const samples = [
  {prefix:"",parts:["0000","1111","2222"]},
  {prefix:"رقم ",parts:["013","245","679"]},
  {prefix:"",parts:["+000","123","456"]},
  {prefix:"",parts:["ZZ00","1234","5678"]},
  {prefix:"",parts:["٠١٢","٣٤٥","٦٧٨"]},
  {prefix:"بند ",parts:["12","34"],separator:" يوم ",independent:true},
  {prefix:"",parts:["ZZ00","1234","5678","9012","3456","7890","1234","5678"]},
  {prefix:"رقم ",parts:["ZZ00","1234","5678"]},
  {prefix:"رقم ",parts:["(013","245","679)"]},
];
const example=s=>s.prefix+s.parts.join(s.separator??" ");
async function exercise(browser,locale,width,row) {
  const method='bank';
  const sample=samples[row];
  const target=example(sample);
  const screen='pricing';

  const mobile = width === 320;
  const suffix = locale.toLowerCase() + '-' + width;
  const id='s'+row+'-'+suffix;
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
    const seenMarks=new Set();
    await page.clock.setFixedTime(new Date(fixed));
    page.setDefaultTimeout(8000);
    page.on('pageerror', () => { errors++; });
    page.on('popup', () => { errors++; });
    const url = origin + '/?' + new URLSearchParams({ screen, locale, row });
    await page.route('**/*', async route => {
      const request = route.request();
      if (!served && request.url() === url && request.method() === 'GET' &&
          request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        served = true;
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      }
      if (marks.has(request.url()) && request.method()==='GET' && request.resourceType()==='image'){
        seenMarks.add(request.url());
        return route.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="48" height="20"/>'});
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


    step('pricing');
    const pro=root.locator('main article').filter({has:page.getByRole('heading',{name:'Pro',exact:true,level:2})});
    await press(button(pro,t.monthly));
    step('selection');
    const dialog=page.getByRole('dialog'),field=dialog.locator('fieldset');
    const select=field.locator('select');
    await select.locator('option[value="'+method+'"]:not([disabled])').waitFor({state:'attached'});
    await select.selectOption(method);
    check(await select.inputValue()===method,'payment-method');
    step('quote');
    const submit=field.locator('button').last();
    check(await submit.isDisabled(),'request-early');
    await press(button(field,t.quote));
    const money=new Intl.NumberFormat(locale==='en'?'en-US':'ar',
      {style:'currency',currency:locale==='ar-EG'?'EGP':'USD'}).format(locale==='ar-EG'?123:4.56);
    const total=field.locator('strong');
    await total.waitFor();
    check((await total.textContent())===money,'amount');
    step('request');
    await press(submit);
    const expected=(locale==='en'?'Sample only':'مثال تجريبي فقط')+' '+locale+
      '\n'+target+'\n\n'+(locale==='en'?'Do not transfer':'ما تحوّلش فلوس');
    async function measure(scope,h,which) {
      step(which);
      const para=scope.locator('p.whitespace-pre-wrap');
      await para.waitFor();
      check(await para.textContent()===expected,'instruction-text');
      check(await scope.locator(h+' bdi').textContent()==='DEMO-ORDER-ONLY-0000000000000000','reference');
      check((await scope.locator(h+' + p').textContent()).includes(money),'price');
      const destination=scope.locator('bdi[dir="auto"]').filter({hasText:target});
      check(await destination.textContent()===target,'destination');
      await para.evaluate(p=>p.scrollIntoView({block:'center',inline:'start'}));

      for(const [node,kind,base] of [[para,'instructions',expected.indexOf('\n')+1],[destination,'destination',0]]){
        if(kind==="destination"){
          check(await node.evaluate(e=>{
            const parts=Array.from(e.querySelectorAll('span[dir="ltr"]'));
            return parts.length>0 && parts.every(el=>getComputedStyle(el).unicodeBidi==='isolate-override')
              && getComputedStyle(e).overflowWrap==='anywhere';
          }),'isolation');
        }
        const v=await node.evaluate(async(p,{base,sample,kind})=>{
          await document.fonts.ready;
          const fonts=await document.fonts.load("400 16px Tajawal","مثال 01");
          await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
          if(!fonts.length || fonts.some(f=>f.status!=="loaded")) throw Error("font");
          const box=p.closest('article,[role=dialog]');
          const rect=box.getBoundingClientRect(),style=getComputedStyle(p);
          if(kind==="instructions" && (style.whiteSpace!=="pre-wrap" || p.scrollHeight>p.clientHeight+1 ||
             (box.getAttribute('role')==="dialog" && style.overflowWrap!=='anywhere')))throw Error("format");
          const rng=document.createRange();
          rng.selectNodeContents(p);
          const content=Array.from(rng.getClientRects()).filter(r=>r.width>0);
          const overflow=[box,p,document.documentElement].some(e=>e.clientWidth>0 && e.scrollWidth>e.clientWidth+1)
            || content.some(r=>r.left<rect.left-1||r.right>rect.right+1||r.left< -1||r.right>innerWidth+1);
          const walker=document.createTreeWalker(p,NodeFilter.SHOW_TEXT),chars=[];
          for(let n=walker.nextNode();n;n=walker.nextNode()){
            for(let i=0;i<n.length;i++)chars.push([n,i]);
          }
          const pos=i=>{
            const [node,k]=chars[i];
            rng.setStart(node,k);rng.setEnd(node,k+1);
            const parts=Array.from(rng.getClientRects()).filter(r=>r.width>0);
            if(parts.length!==1)throw Error('missing-glyph');
            return {x:parts[0].left+parts[0].width/2,y:parts[0].top+parts[0].height/2};
          };
          let offset=base+sample.prefix.length;
          const groups=sample.parts.map(part=>{
            if(p.textContent.slice(offset,offset+part.length)!==part)throw Error("offset");
            const positions=Array.from(part,(_,i)=>pos(offset+i));
            offset+=part.length+(sample.separator??" ").length;
            return positions;
          });
          const same=(a,b)=>Math.abs(a.y-b.y)<3;
          const forward=(a,b,rtl=false)=>same(a,b)?(rtl?a.x>b.x:a.x<b.x):a.y<b.y;
          const inner=groups.every(g=>g.slice(1).every((x,i)=>forward(g[i],x)));
          const outer=groups.slice(1).every((g,i)=>forward(groups[i].at(-1),g[0],sample.independent));
          const split=groups.filter(g=>!same(g[0],g.at(-1))).length;
          const rows=[];
          for(const g of groups)for(const ch of g)if(!rows.some(row=>same(row,ch)))rows.push(ch);
          return [Number(inner),Number(outer),rows.length,split,Number(overflow)];
        },{base,sample,kind});
        console.log('MEASURE',id,which,kind,...v);
        check(!v[4],'overflow');
        if(kind==='destination')check(v[0] && v[1] && v[3]===0,'destination-layout');
        if(row===0 && kind==='instructions'){
          check(v[2]===1 && v[0]===1 && v[1]===Number(locale==='en'),'measurement-control');
        }
      }
      const name=id+'-'+which+'.png';
      await page.screenshot({path:join(CAPTURE_DIR,name),animations:'disabled'});
      captures.add(name);
    }
    await measure(dialog,'h3','dialog');
    step('follow');
    const link=dialog.locator('a[data-view="order"]');
    await link.scrollIntoViewIfNeeded();
    await press(link);
    await dialog.waitFor({state:'hidden'});
    await measure(root.locator('article').filter({has:page.locator('h2 bdi')}),'h2','account');
    if(row===4 && width===320 && (locale==='ar-EG'||locale==='en')){
      step('admin');
      await page.evaluate(value=>window.dispatchEvent(new CustomEvent('fixture-preview',{detail:value})),target);
      const preview=page.locator('[data-admin] bdi[dir="auto"]');
      await preview.waitFor();
      check((await preview.textContent())===target,'admin-text');
      check(await preview.locator('span').evaluate(e=>getComputedStyle(e).unicodeBidi==='isolate-override'),'admin-isolated');
      await preview.scrollIntoViewIfNeeded();
      const name=id+'-admin.png';
      await page.screenshot({path:join(CAPTURE_DIR,name),animations:'disabled'});
      captures.add(name);
    }
    const actions=await page.evaluate(()=>window.__qaActions);
    check(['quote','create_order','order'].every(k=>actions.filter(a=>a===k).length===1)&&
      actions.every(a=>['methods','quote','create_order','order','my_list','access_notice'].includes(a)),'unexpected-action');
    check(page.url()===url&&errors===0,'page-error');
    console.log('PREVIEW_OK',id,seenMarks.size);
  } catch (error) {
    failures++;
    const tag=error?.message;
    console.error('PREVIEW_FAILED',id,phase,/^[a-z-]{1,45}$/.test(tag)?tag:'browser');
  } finally {
    await context.close();
  }
}
const browser = await chromium.launch({
  executablePath:PREVIEW_BROWSER,headless:true,chromiumSandbox:true,args:['--disable-background-networking']
});
try {
  for(const locale of locales)for(const width of [320,1280]){
    for(let row=0;row<samples.length;row++)await exercise(browser,locale,width,row);
  }
}finally{await browser.close()}
console.log('PREVIEW_DONE',captures.size,blocked);
if(failures||blocked||captures.size!==146)process.exitCode=1;
