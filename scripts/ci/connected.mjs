import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "vite";
import postgres from "postgres";
import assert from "node:assert/strict";
const home=process.env.HOME;
const saved=resolve(home,"Masaarat-Month.html");
const url=pathToFileURL(saved).href;
const html=readFileSync(saved,"utf8");
const titles=["راجع رد الأداة قبل ما تستخدمه","Check the tool's reply before you use it"];
const decodeEscapes=s=>s.replace(/\\u([a-fA-F0-9]{4})/g,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
for(const forbidden of [...titles,"Ask an AI tool to summarise","اطلب من أداة الذكاء","postgres://","lab.orders","makeConnectedMonth","makeSimulatedReceipt","lab.save_event","student-211"]) assert(!decodeEscapes(html).includes(forbidden),"fixture leaked");
const driver=resolve("scripts/ci/generated211");
const scenario=process.argv[2];assert.equal(scenario,"expiry-only");
{
writeFileSync("scripts/ci/all211.ts",'export {makeConnectedMonth} from "../../src/lib/commerce/connected-month";export {seedAgreement,reserveRenewal} from "../../src/lib/commerce/renewal-store";export {claimRenewalDispatch} from "../../src/lib/commerce/dispatch";',{flag:"wx"});
await build({configFile:false,envFile:false,publicDir:false,mode:"production",build:{
  ssr:resolve("scripts/ci/all211.ts"),target:"node22",outDir:driver,emptyOutDir:false,
  rollupOptions:{output:{entryFileNames:"server.mjs",format:"es",inlineDynamicImports:true}}
}});
}
const {makeConnectedMonth,seedAgreement,reserveRenewal,claimRenewalDispatch}=await import(pathToFileURL(resolve(driver,"server.mjs")).href);
assert.equal(typeof makeConnectedMonth,"function");
const folder=resolve(home,"frames");
mkdirSync(folder);
const begin=Date.parse("2027-01-31T00:30:00+02:00");
const end=Date.parse("2027-02-28T00:30:00+02:00");
const init=async db=>{
  for(const file of ["schema","settlement","read","renewal","interlock","dispatch","invitation"])
    await db.unsafe(readFileSync("tests/fixtures/journey-"+file+".sql","utf8"));
  await db.unsafe("insert into lab.terms(product_id,plan,market,term,revision,currency,amount) values ('pro','pro','EG','month',7,'EGP',10000); insert into lab.plan_lessons values ('pro','intro');");
};
const browser=await chromium.launch({chromiumSandbox:true,executablePath:"/opt/google/chrome/chrome",headless:true,args:["--enable-automation"]});
const bad=[],ran=new Set(),completed=[];
let diag=null,phase="setup",last="none",ok=false,ms=0;
const stages=new Set(["choose","open","active","wait","review","stop_required","blocked_offer","ended","used","replace"]);
function beginCase(i){
  assert(!ran.has(i));ran.add(i);phase="setup";last="none";ms=0;ok=false;diag=null;
}
async function trace(command,fn){
  const t=performance.now();last=command;ok=false;
  try{const out=await fn();ok=true;return out}
  finally{ms=Math.round(performance.now()-t);console.log("CMD1322",command,ok,ms)}
}
async function failed(i,error){
  bad.push(i);
  const dom=await diag?.evaluate(()=>({stage:document.querySelector("[data-stage]")?.getAttribute("data-stage"),
    alert:!!document.querySelector('[role="alert"]'),busy:!!document.querySelector('[aria-busy="true"]')})).catch(()=>null);
  const kind=["TimeoutError","AssertionError","TypeError","RangeError","Error","ReferenceError"].includes(error?.name)?error.name:"other";
  const line=String(error?.stack).match(/connected\.mjs:(\d+)/)?.[1]??"none";
  console.log("FAILED1322",i,phase,stages.has(dom?.stage)?dom.stage:"none",!!dom?.alert,!!dom?.busy,last,ok,ms,kind,line);
}
async function clean(){
  for(const context of browser.contexts())await context.close();
  diag=null;
}
try {
  const cdp=await browser.newBrowserCDPSession();
  const cmd=await cdp.send("Browser.getBrowserCommandLine");
  assert(!cmd.arguments.some(x=>x==="--no-sandbox"||x.startsWith("--disable-setuid-sandbox")));
// Surface, database proof and re-entry from a new service instance, with no real identity.
const account=Object.freeze({accountId:"student-211",adult:true});
const token="demo-invite-one";
const newPage=async (db,locale,width,invite,now,mode,fakeTime=false)=>{
  const en=locale==="en";
  const ctx=await browser.newContext({viewport:{width,height:850},locale:en?"en-GB":"ar-EG",timezoneId:"UTC",serviceWorkers:"block",isMobile:width===320,hasTouch:width===320});
  const entry=invite?url+"#invite="+token:url;
  const page=await ctx.newPage();
  const noisy=[],actions=[];
  page.on("request",r=>{if(![entry,url].includes(r.url()) && !r.url().startsWith("data:"))noisy.push("network")});
  page.on("pageerror",()=>noisy.push("pageerror"));ctx.on("page",()=>noisy.push("window"));
  page.setDefaultTimeout(20000);diag=page;
  let svc,review;
  const identity={...account};
  for (const action of ["view","choose","accept","reset","continue","lesson","confirm","repeat","stop"]){
    await page.exposeBinding("month"+action[0].toUpperCase()+action.slice(1),async (source,...args)=>{
      if(source.page!==page||source.context!==ctx||source.frame!==page.mainFrame()||source.frame.url()!==entry)throw Error("BLOCKED");
      if(!svc) {
        assert.equal(action,"view");
        const key=new URLSearchParams(new URL(source.frame.url()).hash.slice(1)).get("invite");
        svc=await makeConnectedMonth(db,now,identity,mode,...(key?[key]:[]));
      }
      try{
        if(action==="accept"||action==="stop"){assert.equal(args.length,1);assert.equal(typeof review,"string");assert.equal(args[0],review)}
        let out=await trace(action,()=>action==="confirm"||action==="repeat"?svc.simulation(action):svc.student(action,...args));
        if(action==="continue"){
          console.log("STAGE1322 start",stages.has(out.stage)?out.stage:"other");
          if(out.stage==="open")out=await trace("signal",()=>svc.simulation("signal"));
          console.log("STAGE1322 signal",stages.has(out.stage)?out.stage:"other");
        }
        assert(!/student-211|PRIVATE_MONTH|demo-invite-one|orderId|quoteId/.test(JSON.stringify(out)));
        if(out.stage==="choose"||out.stage==="stop_required")review=out.review;
        actions.push(action);
        return out;
      } catch {throw Error("UNAVAILABLE")}
    });
  }
  const button=name=>page.getByRole("button",{name,exact:true});
  const label=(x,y)=>en?y:x;
  async function stage(s){
    phase=stages.has(s)?s:"assert";
    const t=performance.now();
    await page.locator('[data-testid="month-card"][data-stage="'+s+'"]').waitFor();
    console.log("PAINT1322",phase,Math.round(performance.now()-t));
    assert.equal(await page.getByRole("alert").count(),0);
    await page.evaluate(()=>document.fonts.ready.then(()=>null));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1&&
      [...document.querySelectorAll("button")].filter(b=>b.offsetWidth).every(b=>b.scrollWidth<=b.clientWidth+2)));
  }
  async function shot(id){
    await page.screenshot({animations:"disabled",fullPage:true,path:resolve(folder,locale+"-"+width+"-"+id+".png")});
  }
  if(fakeTime)await page.clock.install({time:new Date(now())});
  await page.goto(entry);
  const ready=async s=>{
    await stage(s);
    if(en){await button("English").click();await page.locator('html[lang="en"] [data-stage="'+s+'"]').waitFor();await stage(s)}
    assert.equal(await page.locator("html").getAttribute("dir"),en?"ltr":"rtl");
  };
  return {page,button,label,stage,ready,shot,actions,switchOwner:()=>{identity.accountId="other-211";svc=undefined;review=undefined},getSvc:()=>svc,getReview:()=>review,close:async()=>{try{assert.deepEqual(noisy,[])}finally{await ctx.close()}}};
};
async function seed(db) {
  await init(db);
  for(const [name,amount] of [["LESS",2000],["ZERO",10000],["PRIVATE_MONTH",10000]]){
    await db`INSERT INTO lab.coupons(code,revision,plan,market,term,currency,discount_minor,capacity,
      eligible_students,starts_at_ms,ends_at_ms)
      VALUES (${name},1,'pro','EG','month','EGP',${amount},1,ARRAY['student-211'],${begin-5000}::bigint,${end+86400000}::bigint)`;
  }
  await db`INSERT INTO lab.invitations(reference,code,student) VALUES ('demo-invite-one','PRIVATE_MONTH','student-211')`;
}
const counts=async db=>{
  const [row]=await db.unsafe("SELECT "+["orders","attempts","events","allocations","grants","coupon_reservations","coupon_outcomes"].map(k=>"(SELECT count(*)::int FROM lab."+k+") AS "+k).join(","));
  return Object.values(row);
};
const unused=async db=>assert.deepEqual(await counts(db),[0,0,0,0,0,0,0]);
  async function isolated(id,work){
    beginCase(id);console.log("GUARD1309",id,"start");
    const db=postgres("postgres://postgres@127.0.0.1:55432/connected_"+id,{max:5,connect_timeout:5,connection:{timezone:"UTC",statement_timeout:9000}});
    try{await seed(db);phase="assert";await work(db);console.log("GUARD1309",id,"verified");completed.push(id)}
    catch(error){await failed(id,error)}finally{await clean();await db.end({timeout:2})}
  }
  async function paid(db,now){
    const x=await makeConnectedMonth(db,now,account,"start");
    await x.student("view");const q=await x.student("choose");
    assert.equal((await x.student("accept",q.review)).stage,"open");
    await x.student("continue");await x.simulation("signal");
    const r=await x.simulation("confirm");
    assert.equal(r.stage,"active");assert.equal(r.canReplay,true);
    return x;
  }
  await isolated(52,async db=>{
    let n=begin;const now=()=>n;
    await paid(db,now);
    const snapshot=async()=>Array.from(await db.unsafe("SELECT to_jsonb(g)::text AS state,starts_at,ends_at FROM lab.grants g"));
    const prior=await snapshot();
    assert.equal(prior.length,1);
    assert.equal(prior[0].starts_at.getTime(),begin);
    assert.equal(prior[0].ends_at.getTime(),end);
    const before=await counts(db);
    n=end-110000;
    const p=await newPage(db,"ar-EG",320,false,now,"resume",true);
    await p.ready("active");
    await p.button("افتح الدرس التجريبي").click();
    const content=p.page.getByTestId("example-content");await content.waitFor();
    await p.page.evaluate(()=>{
      const lesson=window.monthLesson;
      window.monthLesson=async()=>{
        const value=await lesson();
        requestAnimationFrame(()=>requestAnimationFrame(()=>{window.refreshPainted=true}));
        return value;
      };
      window.wasHidden=false;
      const el=document.querySelector('[data-testid="example-content"]');
      new MutationObserver(()=>{if(!el.isConnected)window.wasHidden=true}).observe(document.body,{subtree:true,childList:true});
    });
    n=end-50000;
    await p.page.clock.runFor(61000);
    await p.page.waitForFunction(()=>document.querySelector('[data-stage="active"]'));
    const limit=Date.now()+4500;
    while(p.actions.filter(a=>a==="lesson").length<2){assert(Date.now()<limit);await new Promise(done=>setTimeout(done,30))}
    await p.page.waitForFunction(()=>window.refreshPainted===true);
    assert(await content.isVisible());assert.equal(await p.page.evaluate(()=>window.wasHidden),false);
    assert.equal(p.actions.filter(a=>a==="lesson").length,2);
    await p.shot("before-end");
    const reads=p.actions.length;
    await p.page.evaluate(()=>{
      const view=window.monthView;
      window.monthView=async()=>{
        window.endedReadStarted=true;
        await new Promise(resolve=>{window.releaseEndRead=resolve});
        return view();
      };
    });
    await p.page.clock.runFor(40000);
    assert.equal(p.actions.length,reads);assert(await content.isVisible());
    assert.equal(await p.page.evaluate(()=>window.wasHidden||!!window.endedReadStarted),false);
    n=end;await p.page.clock.runFor(12000);
    await p.page.waitForFunction(()=>window.endedReadStarted===true);
    await content.waitFor({state:"detached"});
    assert.equal(p.actions.length,reads);
    assert.equal(await p.page.locator('[data-stage="ended"]').count(),0);
    await p.page.evaluate(()=>{window.releaseEndRead()});
    await p.stage("ended");
    assert.equal(p.actions.length,reads+1);
    assert.equal(p.actions.filter(a=>a==="lesson").length,2);
    assert.equal(p.actions.at(-1),"view");
    assert.equal(await p.button("افتح الدرس التجريبي").count(),0);
    assert.deepEqual(await counts(db),before);
    assert.deepEqual(await snapshot(),prior);
    await p.shot("ended");
    await p.close();
  });
  const expected=[52];
  console.log("COUNT1326 expiry-only", "ran",ran.size,"completed",completed.length,"failed",bad.join(",")||"none");
  assert.deepEqual([...ran],expected);
  assert.deepEqual(bad,[]);assert.deepEqual(completed,expected);
} finally {await browser.close()}
