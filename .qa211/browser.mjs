import { chromium } from "playwright";
import {join} from "node:path";
const url=new URL("./offline.html",import.meta.url).href;
const browser=await chromium.launch({executablePath:process.env.PREVIEW_BROWSER,
  headless:true,chromiumSandbox:true,args:["--disable-background-networking"]});
let remote=0, csp=0, failure=0, checks=0, shots=0, journeys=0, phase="boot", page;
function expect(ok){if(!ok)throw Error(); checks++}
const el=s=>page.locator(s);
const id=name=>el('[data-id="'+name+'"]');
async function capture(width,stage){
  await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 &&
    !document.querySelector("input[type=file],a[download],[data-fault],iframe") &&
    !Array.from(document.links).some(a=>!a.getAttribute("href").startsWith("#")) &&
    Array.from(document.querySelectorAll('[role=dialog]')).every(d=>d.scrollWidth<=d.clientWidth+2)));
  if(await el('[data-screen="order"]').count()){
    expect(!await el("article [data-receipt]:visible, article>button:visible, article a:visible").count());
  }
  expect(!csp&&!failure&&!remote&&page.url()===url);
  await page.screenshot({path:join(process.env.CAPTURE_DIR,stage+"-"+width+".png"),
    animations:"disabled",fullPage:!(await el('[role=dialog]').count())});
  shots++;
}
async function status(screen,state,gate,source="none"){
  await el('#journey[data-screen="'+screen+'"][data-state="'+state+'"][data-gate="'+gate+'"][data-source="'+source+'"]').waitFor();
  expect(!await el("[data-fault]").count());
}
async function run(width,free){
  const gate=free?"open":"locked";
  const prefix=free?"free-":"normal-";
  const shot=stage=>capture(width,prefix+stage);
  phase="start";
  await status("choose","initial","locked");
  if(!free)await shot("01-choice");
  await id(free?"free":"regular").click();
  phase="restored";
  await status("price","initial",gate);
  const article=el("article:visible");
  const month=article.getByRole("button",{name:"ادفع شهريًا",exact:true});
  phase="pricing";
  await month.waitFor();
  expect(await article.count()===1 && await article.locator("button:visible").count()===1);
  expect(/169\s*EGP\s*\//.test(await article.innerText()));
  await shot("02-price");
  phase="choosemethod";
  await month.click();
  const dialog=page.getByRole("dialog");
  const method=dialog.getByRole("combobox");
  await method.locator('option[value="instapay"]:not([disabled])').waitFor({state:"attached"});
  await method.selectOption("instapay");
  expect(await method.inputValue()==="instapay");
  phase="quote";
  const submit=dialog.getByRole("button",{name:"كمّل دفع باقة الكبار بس",exact:true});
  await submit.waitFor();
  expect(await submit.isDisabled());
  await dialog.getByRole("button",{name:"راجع السعر",exact:true}).click();
  const amount=dialog.locator("fieldset strong");
  await amount.waitFor();
  expect((await amount.textContent()).trim()===new Intl.NumberFormat("ar",{style:"currency",currency:"EGP"}).format(169).trim());
  await submit.scrollIntoViewIfNeeded();
  await shot("03-quote");
  phase="request";
  await submit.click();
  await status("price","created",gate);
  const proof=dialog.locator("[data-receipt]");
  await proof.waitFor();
  expect((await dialog.innerText()).includes("تجربة فقط"));
  await proof.scrollIntoViewIfNeeded();
  await shot("04-proof");
  phase="upload";
  await proof.click();
  await status("price","pending",gate);
  await dialog.getByText("بانتظار المراجعة",{exact:true}).first().waitFor();
  const link=dialog.locator("[data-order]");
  await link.scrollIntoViewIfNeeded();
  await shot("05-pending");
  phase="review";
  await link.click();
  await status("order","pending",gate);
  const view=page.getByRole("button",{name:"عرض الإيصال",exact:true});
  await view.waitFor();
  expect(await view.count()===1 && await el("time[datetime]").count()===0);
  await shot("06-review");
  phase="proof";
  await view.click();
  const image=dialog.getByRole("img",{name:"إيصال التحويل"});
  await image.waitFor();
  expect(await image.evaluate(async img=>{await img.decode();return img.naturalWidth===760 && img.naturalHeight===420}));
  await shot("07-receipt");
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  phase="grant";
  await id("approve").click();
  await status("order",free?"scheduled":"open","open",free?"none":"paid");
  const dates=await el("#journey").evaluate(n=>({...n.dataset}));
  const begin=Date.parse(dates.start),end=Date.parse(dates.end);
  expect(end>begin && (free?dates.start===dates.freeEnd:!dates.freeEnd));
  const card=page.locator("article").filter({hasText:"الدفع مؤكد"}).filter({has:view});
  await card.locator("time[datetime]").nth(1).waitFor();
  const times=async()=>card.locator("time[datetime]").evaluateAll(ns=>ns.map(n=>n.dateTime));
  const boundaries=await times();
  expect(boundaries.length===2 && boundaries[0]===dates.start && boundaries[1]===dates.end);
  await shot("08-grant");
  if(!free){
    phase="expiry";
    await id("advance").click();
    await status("order","ended","locked");
    const changed=await times();
    expect(changed.length===2 && Date.parse(changed[1])<=Date.now() &&
      Math.abs(Date.parse(changed[1])-Date.parse(changed[0])-(end-begin))<=1);
    await shot("09-expired");
  }
  expect(await id("advance").count()===0);
  phase="reset";
  await Promise.all([page.waitForEvent("load"),page.getByRole("button",{name:"ابدأ من الأول"}).click()]);
  await status("choose","initial","locked");
  expect(await el("article").count()===0 && !remote && !failure && !csp);
  journeys++;
}
try{
 for(const width of [1280,320]){
  const context=await browser.newContext({serviceWorkers:"block",offline:true,viewport:{width,height:width===320?780:950}});
  const local=s=>s===url||s.startsWith("blob:")||s.startsWith("data:");
  await context.route("**/*",route=>{
    if(local(route.request().url()))return route.continue();
    remote++;return route.abort();
  });
  page=await context.newPage();
  page.setDefaultTimeout(16000);
  page.on("request",r=>{if(!local(r.url()))remote++});
  page.on("console",m=>{if(/Content Security Policy/i.test(m.text()))csp++});
  page.on("pageerror",()=>failure++);
  await page.goto(url,{waitUntil:"load",timeout:30000});
  for(const free of [false,true])await run(width,free);
  await context.close();
 }
 expect(journeys===4&&shots===32&&!remote&&!failure&&!csp);
 console.log("BROWSER_OK",checks,journeys,shots,remote);
}catch{
 const fault=await page?.locator("[data-fault]").first().getAttribute("data-fault",{timeout:500}).catch(()=>null);
 console.log("BROWSER_FAIL",phase,/^[a-z]+ (?:[A-Z0-9]{5}|NONE)$/.test(fault)?fault:"screen NONE",journeys,shots,csp,failure,remote);
 process.exitCode=1;
}finally{await browser.close()}
