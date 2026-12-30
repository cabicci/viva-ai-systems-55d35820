import { chromium } from "playwright";
import {join} from "node:path";
const url=new URL("./offline.html",import.meta.url).href;
const browser=await chromium.launch({executablePath:process.env.PREVIEW_BROWSER,
  headless:true,chromiumSandbox:true,args:["--disable-background-networking"]});
let remote=0, csp=0, failure=0, checks=0, shots=0, journeys=0, phase="boot", page;
function expect(ok){if(!ok)throw Error(); checks++}
const el=s=>page.locator(s);
const id=name=>el('[data-id="'+name+'"]');
let faults=0;
async function capture(width,stage){
  const prior=phase;
  phase=prior+"layout";
  await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))});
  const {metrics,issues,reference}=await page.evaluate(()=>{
    const dialogs=Array.from(document.querySelectorAll('[role=dialog]'));
    const d=dialogs.find(n=>n.scrollWidth>n.clientWidth+2)??dialogs[0];
    const tags=["DIV","P","H3","BDI","LABEL","BUTTON","SELECT","SPAN","FIELDSET","IMG","ARTICLE","H2","A"];
    const nodes=Array.from((d??document.body).querySelectorAll("*"));
    const widest=nodes.reduce((a,b)=>b.scrollWidth>a.scrollWidth?b:a,d??document.body);
    const metrics=[innerWidth,innerHeight,document.documentElement.scrollWidth,d?.clientWidth??0,
      d?.scrollWidth??0,tags.indexOf(widest.tagName)+1,widest.scrollWidth];
    const issues=[];
    if(document.documentElement.scrollWidth>innerWidth+1)issues.push(1);
    if(dialogs.some(box=>box.scrollWidth>box.clientWidth+2))issues.push(2);
    if(document.querySelector("input[type=file],a[download],[data-fault],iframe"))issues.push(3);
    if(Array.from(document.links).some(a=>!a.getAttribute("href").startsWith("#")))issues.push(4);
    const b=d?.querySelector("h3 bdi");
    let reference;
    if(b){
      const p=b.parentElement.getBoundingClientRect(),lines=Array.from(b.getClientRects());
      const probe=document.createElement("canvas").getContext("2d");
      const style=getComputedStyle(b);
      probe.font=style.fontWeight+" "+style.fontSize+" "+style.fontFamily;
      reference=[innerWidth,Math.round(p.width),Math.round(probe.measureText(b.textContent).width),lines.length];
      if(!b.classList.contains("break-all")||!lines.length||!lines.every(r=>r.left>=p.left-1 && r.right<=p.right+1))issues.push(5);
    }
    return {metrics,issues,reference};
  });
  if(reference)console.log("REFERENCE",...reference);
  if((stage.endsWith("04-proof")||stage.endsWith("05-pending"))&&!reference)issues.push(6);
  if(await el('[data-screen="order"]').count() &&
    await el("article [data-receipt]:visible, article>button:visible, article a:visible").count())issues.push(7);
  if(csp||failure||remote||page.url()!==url)issues.push(8);
  for(const issue of issues){faults++;console.log("LAYOUT",shots+1,issue,...metrics)}
  if(!issues.length) checks++;
  phase=prior+"capture";
  await page.screenshot({path:join(process.env.CAPTURE_DIR,stage+"-"+width+".png"),
    animations:"disabled",fullPage:!(await el('[role=dialog]').count())});
  shots++;
  phase=prior;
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
  phase="submit";
  await submit.click();
  phase="created";
  await status("price","created",gate);
  const proof=dialog.locator("[data-receipt]");
  phase="instructions";
  await proof.waitFor();
  expect((await dialog.innerText()).includes("تجربة فقط"));
  phase="direction";
  async function verifyNumber(scope){
  const number=scope.locator('bdi span[dir="ltr"]').filter({hasText:"٠٠٠ ١٢٣ ٤٥٦"});
  expect(await number.count()===1);
  await number.scrollIntoViewIfNeeded();
  await number.evaluate(n=>n.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"}));
  expect(await number.evaluate(n=>{
    const s=getComputedStyle(n), box=n.closest("p,article").getBoundingClientRect();
    if(s.direction!=="ltr" || s.unicodeBidi!=="isolate-override" ||
      n.textContent!=="٠٠٠ ١٢٣ ٤٥٦" || n.firstChild?.nodeType!==3)return false;
    let prev;
    for(let i=0;i<n.textContent.length;i++){
      if(n.textContent[i]===" ")continue;
      const range=document.createRange();
      range.setStart(n.firstChild,i);range.setEnd(n.firstChild,i+1);
      const r=range.getBoundingClientRect();
      if(r.width<=0||r.left<box.left-1||r.right>box.right+1||r.top<0||r.bottom>innerHeight||!n.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)))return false;
      if(prev && (r.top<prev.top-1 || (Math.abs(r.top-prev.top)<1 && r.left<=prev.left)))return false;
      prev=r;
    }
    return !!prev;
  }));
  }
  await verifyNumber(dialog);
  phase="proofscroll";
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
  await verifyNumber(page.locator("article"));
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
 phase="complete";
 expect(faults===0&&journeys===4&&shots===32&&!remote&&!failure&&!csp);
 console.log("BROWSER_OK",checks,journeys,shots,remote);
}catch{
 const fault=await page?.locator("[data-fault]").first().getAttribute("data-fault",{timeout:500}).catch(()=>null);
 console.log("BROWSER_FAIL",phase,/^[a-z]+ (?:[A-Z0-9]{5}|NONE)$/.test(fault)?fault:"screen NONE",journeys,shots,csp,failure,remote);
 process.exitCode=1;
}finally{await browser.close()}
