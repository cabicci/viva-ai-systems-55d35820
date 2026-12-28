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
const scenario=process.argv[2];assert.equal(scenario,"invitation-check");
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
async function verify(db,code){
  const free=code!=="LESS", paid=free?0:1;
  assert.deepEqual(await counts(db),[1,paid,paid,paid,1,1,1]);
  const [row]=await db`SELECT o.original_minor,o.amount,o.paid_at,o.completed_at,g.starts_at,g.ends_at,q.code,
       (SELECT SUM(a.amount)::int FROM lab.allocations a WHERE a.order_id=o.order_id) AS collected
       FROM lab.orders o JOIN lab.coupon_quotes q USING(quote_id) JOIN lab.grants g USING(order_id)
       WHERE o.student='student-211' AND o.buyer=o.student AND o.plan='pro'`;
  assert.equal(row.code,code);assert.equal(row.amount,free?0:8000);assert.equal(row.original_minor,10000);
  assert.equal(row.paid_at===null,free);assert.equal(row.collected,free?null:8000);
  assert.equal(row.completed_at.getTime(),begin);assert.equal(row.starts_at.getTime(),begin);assert.equal(row.ends_at.getTime(),end);
}

  async function isolated(id,work){
    beginCase(id);console.log("GUARD1309",id,"start");
    const db=postgres("postgres://postgres@127.0.0.1:55432/connected_"+id,{max:5,connect_timeout:5,connection:{timezone:"UTC",statement_timeout:9000}});
    try{await seed(db);phase="assert";await work(db);console.log("GUARD1309",id,"verified");completed.push(id)}
    catch(error){await failed(id,error)}finally{await clean();await db.end({timeout:2})}
  }
  const clock=()=>begin;
  const blocked=async work=>{
    const denied=await work();assert.equal(denied.stage,"blocked_offer");assert.equal(denied.review,null);assert.equal(denied.canReplay,false);
  };
  await isolated(18,async db=>{
    let now=begin;
    const svc=await makeConnectedMonth(db,()=>now,account,"start");
    await svc.student("view");
    const old=await svc.student("choose");
    const replacement=await svc.student("choose","LESS");
    assert.notEqual(old.review,replacement.review);
    await blocked(()=>svc.student("accept",old.review));
    await unused(db);
    const fresh=await makeConnectedMonth(db,()=>now,account,"start");
    await fresh.student("view");
    const current=await fresh.student("choose","LESS");
    await blocked(()=>fresh.student("accept",replacement.review));
    await unused(db);
    const timed=await makeConnectedMonth(db,()=>now,account,"start");
    await timed.student("view");
    const before=await timed.student("choose","LESS");
    now+=181000;
    const update=await timed.student("accept",before.review);
    assert.equal(update.stage,"choose");assert.equal(update.notice,"updated");assert.notEqual(update.review,before.review);
    assert.equal(update.amountMinor,8000);
    await unused(db);
    const shown=await timed.student("choose");
    assert.equal(shown.review,update.review);assert.equal(shown.amountMinor,8000);
    await db.unsafe("UPDATE lab.coupons SET enabled=false WHERE code='LESS'");
    const lost=await timed.student("accept",shown.review);assert.equal(lost.stage,"choose");
    assert.equal(lost.notice,"coupon_unavailable");assert.equal(lost.amountMinor,10000);assert.notEqual(lost.review,shown.review);
    await blocked(()=>timed.student("accept",lost.review));await unused(db);
    assert.equal(current.amountMinor,8000);
  });
  await isolated(19,async db=>{
    const a=await makeConnectedMonth(db,clock,account,"start",token);
    const b=await makeConnectedMonth(db,clock,account,"start",token);
    const [x,y]=await Promise.all([a.student("view"),b.student("view")]);
    assert.notEqual(x.review,y.review);await unused(db);
    const both=await Promise.allSettled([a.student("accept",x.review),b.student("accept",y.review)]);
    assert(both.every(item=>item.status==="fulfilled"&&item.value.stage==="active"));
    await verify(db,"PRIVATE_MONTH");
    const restored=await makeConnectedMonth(db,clock,account,"start",token);
    assert.equal((await restored.student("view")).stage,"active");
    assert.equal((await restored.student("lesson")).stage,"active");
    await verify(db,"PRIVATE_MONTH");
  });
  for(const id of [21,22])await isolated(id,async db=>{
    const svc=await makeConnectedMonth(db,clock,account,"start");
    await svc.student("view"); const q=await svc.student("choose");
    assert.equal((await svc.student("accept",q.review)).stage,"open");
    await svc.student("continue");await svc.simulation("signal");await svc.simulation("confirm");
    const [o]=await db.unsafe("SELECT order_id FROM lab.orders WHERE completed_at IS NOT NULL");
    await db`INSERT INTO lab.renewal_offers(product_id,plan,market,term,revision,currency,amount,
        quote_id,buyer,student,expires_at_ms,original_minor,issued_at_ms,terms_version)
      SELECT product_id,plan,market,term,revision,currency,amount,'consent-original-agreement',
        'student-211','student-211',${end+86400000}::bigint,amount,${begin}::bigint,'renewal-v1'
      FROM lab.terms WHERE product_id='pro' AND market='EG' AND term='month'`;
    assert.equal(await seedAgreement(db,account.accountId,o.order_id,()=>begin+1,"consent-original-agreement"),true);
    const p=await newPage(db,"ar-EG",320,true,()=>begin+1000,"start");
    await p.ready("choose");
    const renewal=p.page.getByTestId("renewal");
    assert((await renewal.innerText()).includes("100 جنيه"));
    assert((await renewal.innerText()).includes("31 مارس"));
    const stop=p.button("وقف التجديد التلقائي");
    await stop.waitFor();
    if(id===21){
      const old=p.getReview();await stop.click();await renewal.waitFor({state:"detached"});
      await p.stage("choose");assert.notEqual(p.getReview(),old);
    }
    await p.button("فعّل الشهر مجانًا").click();await p.stage("active");
    assert.deepEqual(await counts(db),[2,1,1,1,2,1,1]);
    const [r]=await db.unsafe("SELECT enabled FROM lab.renewal_agreements");assert.equal(r.enabled,id===22);
    assert.equal(await renewal.count(),id===22?1:0);
    const [g]=await db.unsafe("SELECT max(ends_at) AS last FROM lab.grants");
    assert.equal(g.last.getTime(),Date.parse("2027-03-31T00:30:00+02:00"));
    await p.button("افتح الدرس التجريبي").click();
    await p.page.getByTestId("example-content").waitFor();await p.close();
  });
  async function paid(db,now){
    const x=await makeConnectedMonth(db,now,account,"start");
    await x.student("view");const q=await x.student("choose");
    assert.equal((await x.student("accept",q.review)).stage,"open");
    await x.student("continue");await x.simulation("signal");
    const r=await x.simulation("confirm");
    assert.equal(r.stage,"active");assert.equal(r.canReplay,true);
    return x;
  }
  await isolated(23,async db=>{
    let n=begin;const now=()=>n;
    const x=await paid(db,now);n=end-10*86400000;
    const first=await x.student("choose");
    assert.equal(first.basis,"after_balance");assert.equal(first.startsAtMs,end);
    const discounted=await x.student("choose","LESS");
    for(const val of ["unknown","PRIVATE_MONTH",token]){
      const x1=await x.student("choose",val);
      assert.equal(x1.notice,"coupon_unavailable");assert.equal(x1.amountMinor,8000);
      assert.equal(x1.accessUntilMs,end);assert.notEqual(x1.review,discounted.review);
      assert.equal((await x.student("accept",discounted.review)).stage,"blocked_offer");
      assert((await x.student("lesson")).lesson);
    }
    assert.deepEqual(await counts(db),[1,1,1,1,1,0,0]);
  });
  await isolated(24,async db=>{
    let n=begin;const now=()=>n;
    const x=await makeConnectedMonth(db,now,account,"start");
    await x.student("view");await x.student("choose","LESS");const a=await x.student("choose");
    assert.equal((await x.student("accept",a.review)).stage,"open");
    n+=60001;
    const y=await makeConnectedMonth(db,now,account,"resume");
    const prev=await y.student("view");assert.equal(prev.stage,"replace");assert.equal(prev.replacementReason,"expired_order");
    await db.unsafe("UPDATE lab.coupons SET enabled=false WHERE code='LESS'");
    const card=await y.student("choose");
    assert.equal(card.stage,"choose");assert.equal(card.notice,"coupon_unavailable");
    assert.equal(card.isReplacement,true);assert.equal(card.amountMinor,10000);
    assert.equal((await y.student("accept",card.review)).stage,"blocked_offer");
    assert.deepEqual(await counts(db),[1,0,0,0,0,1,0]);
    const agreed=await y.student("choose");
    assert.equal((await y.student("accept",agreed.review)).stage,"open");
    assert.deepEqual(await counts(db),[2,0,0,0,0,1,1]);
  });
  await isolated(28,async db=>{
    let n=begin;const now=()=>n;
    const x=await makeConnectedMonth(db,now,account,"start",token);
    const a=await x.student("view");
    await Promise.allSettled([x.student("accept",a.review),x.student("accept",a.review)]);
    const y=await makeConnectedMonth(db,now,account,"resume",token);
    const done=await y.student("view");assert.equal(done.stage,"active");assert.equal(done.canReplay,false);
    await verify(db,"PRIVATE_MONTH");n=end;
    const back=await makeConnectedMonth(db,now,account,"resume",token);
    const old=await back.student("view");assert.equal(old.stage,"used");assert.equal(old.canReset,true);
    const regular=await back.student("reset");assert.equal(regular.stage,"choose");assert.equal(regular.amountMinor,10000);
    await verify(db,"PRIVATE_MONTH");
  });
  await isolated(35,async db=>{
    const id=35;
    let n=begin;
    const now=()=>n;
    const x=await paid(db,now);
    const [o]=await db.unsafe("SELECT order_id FROM lab.orders WHERE completed_at IS NOT NULL");
    const anchor=o.order_id;
    await db.unsafe("INSERT INTO lab.renewal_offers(product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,expires_at_ms,original_minor,issued_at_ms,terms_version) SELECT product_id,plan,market,term,revision,currency,amount,'consent-real-id','student-211','student-211',$1,amount,$2,'renewal-v1' FROM lab.terms WHERE product_id='pro' AND market='EG' AND term='month'", [end+86400000,begin]);
    assert.equal(await seedAgreement(db,account.accountId,anchor,()=>begin+1,"consent-real-id"),true);
    if(id===35){
      n+=1000;
      await db.unsafe("UPDATE lab.terms SET revision=8");
      const early=await makeConnectedMonth(db,now,account,"start",token);
      const shown=await early.student("view");assert.equal(shown.stage,"choose");assert.equal(shown.needsConsent,true);
      assert.equal(shown.invitation,true);assert.equal(shown.renewal,null);
      assert.equal((await early.student("accept",shown.review)).stage,"active");
      assert.equal((await counts(db))[4],2);return;
    }
  });
  await isolated(40,async db=>{
    const x=await makeConnectedMonth(db,clock,account,"start");await x.student("view");
    const q=await x.student("choose");await x.student("accept",q.review);
    const p=await newPage(db,"ar-EG",320,true,clock,"start");
    await p.ready("open");assert((await p.page.getByTestId("month-card").innerText()).includes("طلب سابق"));
    assert.equal(await p.button("فعّل الشهر مجانًا").count(),0);
    assert.deepEqual(await counts(db),[1,0,0,0,0,0,0]);await p.close();
  });
  await isolated(58,async db=>{
    const x=await makeConnectedMonth(db,clock,account,"start",token);
    const q=await x.student("view");await x.student("accept",q.review);
    const used=await makeConnectedMonth(db,clock,account,"resume",token);
    assert.equal((await used.student("view")).stage,"active");
    assert.equal((await used.student("choose")).stage,"active");
    await verify(db,"PRIVATE_MONTH");
    const now=()=>end+1000;
    const y=await makeConnectedMonth(db,now,account,"resume",token);
    assert.equal((await y.student("view")).stage,"used");
    const regular=await y.student("reset");assert.equal(regular.amountMinor,10000);
    const check=await y.student("choose");
    assert.equal((await y.student("accept",check.review)).stage,"open");
    await y.student("continue");await y.simulation("signal");await y.simulation("confirm");
    const before=await counts(db);assert.equal(before[0],2);assert.equal(before[4],2);
    const p=await newPage(db,"ar-EG",320,true,now,"resume");
    await p.ready("active");await p.button("راجع عرض شهر إضافي").click();
    await p.stage("choose");
    const chosen=await p.getSvc().student("view");
    assert.equal(chosen.basis,"after_balance");assert.equal(chosen.amountMinor,10000);
    assert.equal(chosen.invitation,false);
    assert.equal(await p.page.getByRole("dialog").count(),0);
    assert.deepEqual(await counts(db),before);await p.close();
  });
  for(const id of [59,60])await isolated(id,async db=>{
    if(id===59)await db.unsafe("UPDATE lab.coupons SET ends_at_ms="+begin+" WHERE code='PRIVATE_MONTH'");
    else await db.unsafe("UPDATE lab.coupons SET enabled=false WHERE code='PRIVATE_MONTH'");
    const p=await newPage(db,"ar-EG",320,true,clock,"start");
    await p.ready("blocked_offer");
    assert.equal(await p.button("راجع الدعوة المجانية").count(),0);
    const saved=p.actions.slice();
    await p.button("ارجع للباقات").click();
    await p.page.getByTestId("plans").waitFor();
    assert.equal(await p.page.getByRole("dialog").count(),0);
    assert.equal(await p.page.getByTestId("net").count(),0);
    assert.deepEqual(p.actions,saved);await unused(db);await p.close();
  });
  await isolated(17,async db=>{
    const other={...account,accountId:"other-211"};
    const wrong=await makeConnectedMonth(db,clock,other,"start",token);
    const denied=await wrong.student("view");assert.equal(denied.stage,"blocked_offer");assert.equal(denied.canReset,false);assert.equal(denied.accessUntilMs,null);
    const manual=await makeConnectedMonth(db,clock,account,"start");
    const first=await manual.student("view");let was=first;
    let expected;
    for(const input of ["unknown","PRIVATE_MONTH",token]){
      const {review,...answer}=await manual.student("choose",input);
      assert.equal(answer.stage,"choose");assert.equal(answer.notice,"coupon_unavailable");
      assert.notEqual(review,was.review);assert.equal(answer.amountMinor,first.amountMinor);
      if(expected)assert.deepEqual(answer,expected);else expected=answer;
      await blocked(()=>manual.student("accept",was.review));was={review};
    }
    for(const [amount,revision] of [[12000,8],[8000,9]]){
      await db.unsafe("UPDATE lab.terms SET amount=$1,revision=$2",[amount,revision]);
      const fresh=await makeConnectedMonth(db,clock,account,"start",token);
      const q=await fresh.student("view");
      assert.equal(q.stage,"choose");assert.equal(q.invitation,true);
      assert.equal(q.pricing,"complimentary");assert.equal(q.amountMinor,0);
      assert.equal(q.originalMinor,amount);assert.equal(q.discountMinor,amount);
      assert.equal(q.notice,null);assert.equal(q.canReset,false);
      assert.equal(typeof q.review,"string");await unused(db);
    }
  });
  await isolated(20,async db=>{
    const p=await newPage(db,"ar-EG",320,true,clock,"start");
    await p.ready("choose");
    const before=p.getReview();
    assert.equal(typeof before,"string");
    await db.unsafe("UPDATE lab.terms SET amount=12000,revision=8");
    await p.button("فعّل الشهر مجانًا").click();
    const updated=p.page.getByText("تفاصيل العرض اتحدّثت، ودعوتك لسه مجانية بالكامل. راجع المدة وفعّل.",{exact:true});
    await updated.waitFor();await p.stage("choose");
    assert.equal(await updated.count(),1);await p.shot("reprice");
    assert.equal(typeof p.getReview(),"string");assert.notEqual(p.getReview(),before);
    assert.equal(p.actions.filter(a=>a==="accept").length,1);
    assert.equal(await p.page.getByTestId("net").innerText(),"0 جنيه لشهر واحد");
    const lines=p.page.getByTestId("discount").locator("p");
    assert.equal(await lines.nth(0).innerText(),"السعر الأصلي 120 جنيه");
    assert.equal(await lines.nth(1).innerText(),"الخصم 120 جنيه");
    assert.equal(await p.page.getByText("العرض مش متاح دلوقتي.",{exact:true}).count(),0);
    assert.equal(await p.button("اعرض السعر العادي").count(),0);
    assert.equal(await p.page.getByRole("dialog").count(),0);
    assert.equal(await p.button("افتح الدرس التجريبي").count(),0);
    await unused(db);
    await p.button("فعّل الشهر مجانًا").click();
    await p.stage("active");assert.equal(p.actions.filter(a=>a==="accept").length,2);
    assert.deepEqual(await counts(db),[1,0,0,0,1,1,1]);
    const [o]=await db.unsafe("SELECT original_minor,amount,paid_at,revision,lab.has_exemption(order_id) AS waived FROM lab.orders");
    assert.deepEqual([o.original_minor,o.amount,o.paid_at,o.revision,o.waived],[12000,0,null,8,true]);
    await p.close();
  });
  await isolated(64,async db=>{
    const x=await makeConnectedMonth(db,clock,account,"start",token);
    const old=await x.student("view");assert.equal(old.stage,"choose");
    await db.unsafe("UPDATE lab.terms SET revision=8");
    const q=await x.student("accept",old.review);
    assert.equal(q.stage,"choose");assert.equal(q.notice,"updated");
    assert.equal(typeof q.review,"string");assert.notEqual(q.review,old.review);
    assert.equal(q.invitation,true);assert.equal(q.canReset,false);
    assert.deepEqual([q.originalMinor,q.discountMinor,q.amountMinor],[10000,10000,0]);
    await unused(db);await blocked(()=>x.student("accept",old.review));await unused(db);
    assert.deepEqual(await x.student("view"),q);
    const [quotes]=await db.unsafe("SELECT count(*)::int AS total FROM lab.quotes");
    assert.equal(quotes.total,2);
    assert.equal((await x.student("accept",q.review)).stage,"active");
    await verify(db,"PRIVATE_MONTH");
    const [o]=await db.unsafe("SELECT revision FROM lab.orders");assert.equal(o.revision,8);
  });
  await isolated(65,async db=>{
    const x=await makeConnectedMonth(db,clock,account,"start",token);
    const old=await x.student("view");assert.equal(old.originalMinor,10000);
    await db.unsafe("UPDATE lab.terms SET amount=8000,revision=8");
    const q=await x.student("accept",old.review);
    assert.equal(q.stage,"choose");assert.equal(q.notice,"updated");
    assert.equal(q.invitation,true);assert.equal(q.canReset,false);
    assert.deepEqual([q.originalMinor,q.discountMinor,q.amountMinor],[8000,8000,0]);
    assert.equal(typeof q.review,"string");assert.notEqual(q.review,old.review);
    await blocked(()=>x.student("accept",old.review));await unused(db);
    const active=await x.student("accept",q.review);
    assert.equal(active.stage,"active");assert.equal(active.amountMinor,0);
    assert.deepEqual(await counts(db),[1,0,0,0,1,1,1]);
    const [o]=await db.unsafe("SELECT o.original_minor,b.discount_minor,o.amount,o.paid_at,lab.has_exemption(o.order_id) AS waived FROM lab.orders o JOIN lab.coupon_quotes b USING(quote_id)");
    assert.deepEqual([o.original_minor,o.discount_minor,o.amount,o.paid_at,o.waived],[8000,8000,0,null,true]);
  });
  await isolated(66,async db=>{
    const a=await newPage(db,"ar-EG",320,true,clock,"start");
    await a.ready("choose");
    await db.unsafe("UPDATE lab.terms SET amount=12000,revision=8");
    const b=await newPage(db,"ar-EG",1280,true,clock,"start");
    await b.ready("choose");await unused(db);
    assert.notEqual(a.getReview(),b.getReview());
    for(const [tab,price] of [[a,100],[b,120]]){
      assert.equal(await tab.page.getByTestId("discount").locator("s").innerText(),price+" جنيه");
      assert.equal(await tab.page.getByTestId("net").innerText(),"0 جنيه لشهر واحد");
    }
    await b.button("فعّل الشهر مجانًا").click();await b.stage("active");
    assert.deepEqual(await counts(db),[1,0,0,0,1,1,1]);
    await a.button("فعّل الشهر مجانًا").click();await a.stage("active");
    assert.equal(await a.page.getByTestId("discount").locator("s").innerText(),"120 جنيه");
    assert.deepEqual(await counts(db),[1,0,0,0,1,1,1]);
    const [o]=await db.unsafe("SELECT original_minor,amount,revision,lab.has_exemption(order_id) AS waived FROM lab.orders");
    assert.deepEqual([o.original_minor,o.amount,o.revision,o.waived],[12000,0,8,true]);
    await a.close();await b.close();
  });

  await isolated(67,async db=>{
    const x=await makeConnectedMonth(db,clock,account,"start",token);
    const q=await x.student("view");
    assert.equal(q.invitation,true);assert.equal(q.amountMinor,0);
    await unused(db);
    const active=await x.student("accept",q.review);
    assert.equal(active.stage,"active");assert.equal(active.accessUntilMs,end);
    const initial=await x.student("lesson");assert(initial.lesson);
    await verify(db,"PRIVATE_MONTH");
    const snapshot=async()=>{
      const [row]=await db`
        SELECT jsonb_build_array(o,q,b,r,x,g)::text AS proof, lab.has_exemption(o.order_id) AS exempt,
          lab.coupon_room(c,o.student,NULL) AS room,
          (SELECT count(*)::int FROM lab.renewal_agreements) AS agreements
        FROM lab.orders o JOIN lab.quotes q USING(quote_id)
        JOIN lab.coupon_quotes b USING(quote_id)
        JOIN lab.coupon_reservations r ON r.order_id=o.order_id AND r.quote_id=q.quote_id
        JOIN lab.coupon_outcomes x ON x.order_id=o.order_id
        JOIN lab.grants g ON g.order_id=o.order_id
        JOIN lab.coupons c ON c.code=b.code WHERE x.state='redeemed'
      `;
      assert(row?.exempt);assert.equal(row.room,false);assert.equal(row.agreements,0);
      return row.proof;
    };
    const before=await snapshot();
    await db`UPDATE lab.terms SET revision=revision+1,amount=12500 WHERE product_id='pro'`;
    const reopened=await makeConnectedMonth(db,clock,account,"resume",token);
    const back=await reopened.student("view");
    assert.equal(back.stage,"active");assert.equal(back.invitation,true);
    assert.equal(back.originalMinor,10000);assert.equal(back.discountMinor,10000);
    assert.equal(back.amountMinor,0);assert.equal(back.canReplay,false);assert.equal(back.invitePending,false);
    assert.equal(back.startsAtMs,begin);assert.equal(back.endsAtMs,end);assert.equal(back.accessUntilMs,end);
    assert.deepEqual((await reopened.student("lesson")).lesson,initial.lesson);
    await verify(db,"PRIVATE_MONTH");
    assert((await snapshot())===before,"an accepted invitation changed during recovery");
  });
  await isolated(68,async db=>{
    // ZERO was the original full price but has no personal invitation binding.
    await db`UPDATE lab.terms SET revision=revision+1,amount=12500 WHERE product_id='pro'`;
    const x=await makeConnectedMonth(db,clock,account,"start");
    await x.student("view");
    const partial=await x.student("choose","ZERO");
    assert.equal(partial.stage,"choose");assert.equal(partial.invitation,false);
    assert.equal(partial.originalMinor,12500);assert.equal(partial.discountMinor,10000);
    assert.equal(partial.amountMinor,2500);assert.equal(partial.pricing,"discounted");
    await db`UPDATE lab.terms SET revision=revision+1,amount=9000 WHERE product_id='pro'`;
    const denied=await x.student("choose","ZERO");
    assert.equal(denied.stage,"choose");assert.equal(denied.notice,"coupon_unavailable");
    assert.equal(denied.originalMinor,9000);assert.equal(denied.discountMinor,0);
    assert.equal(denied.amountMinor,9000);assert.equal(denied.pricing,"regular");
    const rows=await db`SELECT q.amount,b.discount_minor FROM lab.coupon_quotes b
      JOIN lab.quotes q USING(quote_id) WHERE b.code='ZERO'`;
    assert.equal(rows.length,1);assert.equal(rows[0].amount,2500);assert.equal(rows[0].discount_minor,10000);
    await unused(db);
  });
  await isolated(69,async db=>{
    const open=()=>postgres("postgres://postgres@127.0.0.1:55432/connected_69",
      {max:1,connect_timeout:5,connection:{timezone:"UTC",statement_timeout:9000}});
    const buyer=open(),editor=open(),jobs=[];
    const pid=async sql=>(await sql`SELECT pg_backend_pid() AS id`)[0].id;
    const track=work=>{
      const task=Promise.resolve(work);task.catch(()=>{});jobs.push(task);return task;
    };
    async function waiting(gate,worker,blocker){
      const limit=Date.now()+4500;
      for(;;){
        const [r]=await gate`SELECT ${blocker}::int=ANY(pg_blocking_pids(${worker}::int)) AS blocked`;
        if(r.blocked)return;
        assert(Date.now()<limit,"expected blocker not observed");
        await new Promise(resolve=>setTimeout(resolve,15));
      }
    }
    try{
      const x=await makeConnectedMonth(buyer,clock,account,"start",token);
      const first=await x.student("view");
      assert.equal(first.originalMinor,10000);assert.equal(first.amountMinor,0);
      const buyerPid=await pid(buyer),editorPid=await pid(editor);
      let firstAccept,secondAccept,increase;
      // An uncommitted catalog update holds the price row while acceptance waits.
      await editor.begin(async gate=>{
        await gate`UPDATE lab.terms SET revision=revision+1,amount=12500 WHERE product_id='pro'`;
        firstAccept=track(x.student("accept",first.review));
        await waiting(gate,buyerPid,editorPid);
      });
      const refreshed=await firstAccept;
      assert.equal(refreshed.stage,"choose");assert.equal(refreshed.notice,"updated");
      assert.equal(refreshed.invitation,true);assert.equal(refreshed.originalMinor,12500);
      assert.equal(refreshed.discountMinor,12500);assert.equal(refreshed.amountMinor,0);
      assert.equal(typeof refreshed.review,"string");assert(refreshed.review!==first.review);
      await unused(db);

      // Start a different service and review. Never submit the stale approval twice.
      const y=await makeConnectedMonth(buyer,clock,account,"start",token);
      const second=await y.student("view");
      assert.equal(second.stage,"choose");assert.equal(second.invitation,true);
      assert.equal(second.originalMinor,12500);assert.equal(second.amountMinor,0);
      assert(typeof second.review==="string"&&second.review!==refreshed.review&&second.review!==first.review);
      // Holding the coupon stalls approval after the price lock. The editor must wait on the buyer.
      await db.begin(async gate=>{
        const gatePid=await pid(gate);
        await gate`SELECT code FROM lab.coupons WHERE code='PRIVATE_MONTH' FOR UPDATE`;
        secondAccept=track(y.student("accept",second.review));
        await waiting(gate,buyerPid,gatePid);
        increase=track(editor`UPDATE lab.terms SET revision=revision+1,amount=15000 WHERE product_id='pro'`);
        await waiting(gate,editorPid,buyerPid);
      });
      const [granted]=await Promise.all([secondAccept,increase]);
      assert.equal(granted.stage,"active");assert.equal(granted.accessUntilMs,end);
      assert.equal(granted.originalMinor,12500);assert.equal(granted.discountMinor,12500);
      assert.equal(granted.invitation,true);assert.equal(granted.amountMinor,0);
      const [record]=await db`SELECT o.original_minor,o.amount,b.discount_minor,t.amount AS current_price,
          lab.has_exemption(o.order_id) AS exempt
        FROM lab.orders o JOIN lab.coupon_quotes b USING(quote_id)
        JOIN lab.terms t ON t.product_id=o.product_id AND t.market=o.market AND t.term=o.term
        WHERE b.code='PRIVATE_MONTH' AND o.paid_at IS NULL AND o.completed_at IS NOT NULL`;
      assert.equal(record.current_price,15000);assert.equal(record.original_minor,12500);
      assert.equal(record.discount_minor,12500);assert.equal(record.amount,0);assert.equal(record.exempt,true);
      assert.deepEqual(await counts(db),[1,0,0,0,1,1,1]);
    } finally {
      await Promise.allSettled(jobs);
      await Promise.all([buyer.end({timeout:2}),editor.end({timeout:2})]);
    }
  });
  await isolated(70,async db=>{
    const deadline=begin+60000;
    await db`UPDATE lab.coupons SET ends_at_ms=${deadline}::bigint WHERE code='PRIVATE_MONTH'`;
    const x=await makeConnectedMonth(db,clock,account,"start",token);
    const first=await x.student("view");assert.equal(first.amountMinor,0);
    await db`UPDATE lab.terms SET revision=revision+1,amount=12000 WHERE product_id='pro'`;
    const revised=await x.student("view");
    assert.equal(revised.stage,"choose");assert.equal(revised.invitation,true);
    assert.equal(revised.originalMinor,12000);assert.equal(revised.amountMinor,0);
    assert(typeof revised.review==="string"&&revised.review!==first.review);

    // Probe both edges in the fixture without winding back the service clock.
    const edges=await db`SELECT q.expires_at_ms=${deadline}::bigint AS clipped,
         lab.valid_coupon_quote(q.quote_id,${deadline-1}::bigint,NULL) AS before_end,
         lab.valid_coupon_quote(q.quote_id,${deadline}::bigint,NULL) AS at_end,
         lab.issue_coupon_quote(q.student,b.code,${deadline}::bigint,${deadline+180000}::bigint)
           IS NULL AS no_new_offer
      FROM lab.quotes q JOIN lab.coupon_quotes b USING(quote_id)
      WHERE q.original_minor=12000 AND b.code='PRIVATE_MONTH'`;
    assert.equal(edges.length,1);
    assert.deepEqual({...edges[0]},{clipped:true,before_end:true,at_end:false,no_new_offer:true});

    // Revoke the still-live invitation and change the displayed price again before acceptance.
    await db.begin(async tx=>{
      await tx`UPDATE lab.terms SET revision=revision+1,amount=9000 WHERE product_id='pro'`;
      await tx`UPDATE lab.coupons SET enabled=false WHERE code='PRIVATE_MONTH'`;
    });
    await blocked(()=>x.student("accept",revised.review));
    const reopened=await makeConnectedMonth(db,clock,account,"start",token);
    const denied=await reopened.student("view");
    assert.equal(denied.stage,"blocked_offer");assert.equal(denied.canReset,false);
    assert.equal(denied.accessUntilMs,null);assert.equal(denied.review,null);
    await assert.rejects(reopened.student("lesson"),{message:"MONTH_UNAVAILABLE"});
    const [offers]=await db`SELECT count(*)::int AS n FROM lab.quotes`;
    assert.equal(offers.n,2);await unused(db);
  });

  await isolated(71,async db=>{
    let n=begin;
    const now=()=>n;
    await paid(db,now);
    const [o]=await db.unsafe("SELECT order_id FROM lab.orders WHERE completed_at IS NOT NULL");
    const anchor=o.order_id;
    await db.unsafe("INSERT INTO lab.renewal_offers(product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,expires_at_ms,original_minor,issued_at_ms,terms_version) SELECT product_id,plan,market,term,revision,currency,amount,'consent-real-id','student-211','student-211',$1,amount,$2,'renewal-v1' FROM lab.terms WHERE product_id='pro' AND market='EG' AND term='month'", [end+86400000,begin]);
    assert.equal(await seedAgreement(db,account.accountId,anchor,()=>begin+1,"consent-real-id"),true);
    n=begin+1000;
    const through=Date.parse("2027-03-31T00:30:00+02:00");
    const history=async()=>{
      const [row]=await db.unsafe(`SELECT
        (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.anchor_order_id) FROM lab.renewal_agreements a) AS agreements,
        (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.anchor_order_id,c.consent_seq) FROM lab.renewal_consents c) AS consents,
        (SELECT count(*)::int FROM lab.renewal_reservations) AS reservations,
        (SELECT count(*)::int FROM lab.renewal_dispatches) AS dispatches`);
      return JSON.stringify(row);
    };
    const before=await history();
    const p=await newPage(db,"ar-EG",320,true,now,"start");
    await p.ready("choose");
    const service=p.getSvc(),old=p.getReview();
    const first=await service.student("view");
    assert.equal(first.review,old);assert.equal(first.renewal?.enabled,true);
    assert.equal(first.renewal.dueAtMs,through);assert.equal(first.needsConsent,false);
    assert.equal(first.accessUntilMs,end);
    await db.unsafe("UPDATE lab.terms SET amount=12000,revision=8");
    const activate=p.button("فعّل الشهر مجانًا");
    const warning=p.page.getByText("التجديد التلقائي محتاج موافقة جديدة منك.",{exact:true});
    await activate.click();await warning.waitFor();await p.stage("choose");
    assert.equal(await p.page.getByTestId("renewal").count(),0);
    const fresh=await service.student("view");
    assert.equal(fresh.review,p.getReview());assert.notEqual(fresh.review,old);
    assert.equal(fresh.notice,"updated");assert.equal(fresh.invitation,true);
    assert.equal(fresh.needsConsent,true);assert.equal(fresh.renewal,null);
    assert.deepEqual([fresh.originalMinor,fresh.discountMinor,fresh.amountMinor],[12000,12000,0]);
    assert.deepEqual([fresh.basis,fresh.startsAtMs,fresh.endsAtMs],["after_balance",end,through]);
    assert.deepEqual(await counts(db),[1,1,1,1,1,0,0]);assert(await history()===before);
    await activate.click();await p.stage("active");
    assert.equal(await warning.count(),1);assert.equal(await p.page.getByTestId("renewal").count(),0);
    assert.deepEqual(await counts(db),[2,1,1,1,2,1,1]);
    const [period]=await db.unsafe(`SELECT g.starts_at,g.ends_at,lab.has_exemption(o.order_id) AS waived
      FROM lab.orders o JOIN lab.grants g USING(order_id) WHERE o.previous_paid_id=$1`,[anchor]);
    assert.equal(period.waived,true);assert.equal(period.starts_at.getTime(),end);
    assert.equal(period.ends_at.getTime(),through);assert(await history()===before);
    await p.close();
    n=end;
    assert.equal((await reserveRenewal(db,account.accountId,anchor,now,end)).outcome,"not_due");
    const active=await service.student("lesson");
    assert(active.lesson);assert.equal(active.accessUntilMs,through);
    assert.equal(active.needsConsent,true);assert.equal(active.renewal,null);
    n=through;
    assert.equal((await reserveRenewal(db,account.accountId,anchor,now,through)).outcome,"review");
    assert(await history()===before);
    assert.deepEqual(await counts(db),[2,1,1,1,2,1,1]);
  });
  await isolated(72,async db=>{
    const midnight=Date.parse("2027-02-01T00:00:00+02:00");
    const until=Date.parse("2027-03-01T00:00:00+02:00");
    let n=midnight-1000;
    const x=await makeConnectedMonth(db,()=>n,account,"start",token);
    const old=await x.student("view");
    assert.equal(old.stage,"choose");assert.equal(old.notice,null);
    assert.equal(old.startsAtMs,n);assert.equal(old.endsAtMs,Date.parse("2027-02-28T23:59:59+02:00"));
    assert.deepEqual([old.originalMinor,old.discountMinor,old.amountMinor],[10000,10000,0]);
    n=midnight;
    await db.unsafe("UPDATE lab.terms SET amount=12000,revision=8");
    const fresh=await x.student("accept",old.review);
    assert.equal(fresh.stage,"choose");assert.equal(fresh.notice,"updated");
    assert.equal(fresh.invitation,true);assert.equal(fresh.canReset,false);
    assert.equal(typeof fresh.review,"string");assert.notEqual(fresh.review,old.review);
    assert.deepEqual([fresh.originalMinor,fresh.discountMinor,fresh.amountMinor],[12000,12000,0]);
    assert.deepEqual([fresh.basis,fresh.startsAtMs,fresh.endsAtMs],["from_availability",midnight,until]);
    assert.deepEqual(await x.student("view"),fresh);
    const [quotes]=await db.unsafe("SELECT count(*)::int AS total FROM lab.quotes");
    assert.equal(quotes.total,2);await unused(db);
    const granted=await x.student("accept",fresh.review);
    assert.equal(granted.stage,"active");assert.equal(granted.invitation,true);
    assert.equal(granted.amountMinor,0);assert.equal(granted.accessUntilMs,until);
    assert.deepEqual(await counts(db),[1,0,0,0,1,1,1]);
    const [record]=await db.unsafe(`SELECT o.original_minor,o.revision,o.completed_at,g.starts_at,g.ends_at,
      lab.has_exemption(o.order_id) AS waived FROM lab.orders o JOIN lab.grants g USING(order_id)`);
    assert.equal(record.waived,true);assert.equal(record.revision,8);assert.equal(record.original_minor,12000);
    assert.equal(record.completed_at.getTime(),midnight);assert.equal(record.starts_at.getTime(),midnight);
    assert.equal(record.ends_at.getTime(),until);
  });

  await isolated(73,async db=>{
    await paid(db,clock);
    const before=await counts(db);
    assert.deepEqual(before,[1,1,1,1,1,0,0]);
    const p=await newPage(db,"en",1280,true,()=>begin+1000,"start",true);
    await p.ready("choose");
    const first=p.getReview();
    const activate=p.button("Activate the free month");
    await activate.waitFor();
    await p.page.evaluate(()=>{
      const view=window.monthView,accept=window.monthAccept;
      window.accepts=0;
      window.monthAccept=(...a)=>{window.accepts++;return accept(...a)};
      window.monthView=async()=>{
        await new Promise(resolve=>{window.releaseRead=resolve});
        return view();
      };
    });
    await p.page.clock.runFor(61000);
    await p.page.waitForFunction(()=>!!window.releaseRead);
    await db.unsafe("UPDATE lab.terms SET revision=8,amount=12000");
    await activate.click();
    await p.page.waitForFunction(()=>!!document.querySelector('[aria-busy="true"]'));
    assert.equal(await p.page.evaluate(()=>window.accepts),0);
    await p.page.evaluate(()=>window.releaseRead());
    await p.page.getByText("The offer changed. Your invitation is still free. Review the dates and activate your month.",{exact:true}).waitFor();
    await p.stage("choose");
    assert.equal(await p.page.evaluate(()=>window.accepts),0);
    assert.equal(typeof p.getReview(),"string");assert.notEqual(p.getReview(),first);
    assert.deepEqual(await counts(db),before);
    assert.equal(await p.page.getByTestId("net").innerText(),"EGP 0 for one month");
    await p.shot("reprice");
    await activate.click();
    await p.stage("active");
    assert.equal(await p.page.evaluate(()=>window.accepts),1);
    assert.deepEqual(await counts(db),[2,1,1,1,2,1,1]);
    const [g]=await db.unsafe("SELECT starts_at,ends_at FROM lab.grants ORDER BY starts_at DESC LIMIT 1");
    assert.equal(g.starts_at.getTime(),end);
    assert.equal(g.ends_at.getTime(),Date.parse("2027-03-31T00:30:00+02:00"));
    await p.close();
  });
  await isolated(76,async db=>{
    const [scope]=await db`SELECT current_database()='connected_76' AS isolated`;
    assert.equal(scope.isolated,true);
    // Instrument only this fixture. The second price changes during the single reissue.
    await db.begin(async tx=>{
      await tx.unsafe(`
        CREATE SEQUENCE lab.issue_calls_76;
        ALTER FUNCTION lab.issue_coupon_quote(text,text,bigint,bigint) RENAME TO issue_original_76;
        CREATE FUNCTION lab.issue_coupon_quote(owner_id text,p_code text,at_ms bigint,expiry bigint)
        RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog AS $$
        BEGIN
          IF current_database()<>'connected_76' THEN RAISE EXCEPTION 'WRONG_FIXTURE'; END IF;
          IF nextval('lab.issue_calls_76')=2 THEN
            IF NOT EXISTS (SELECT 1 FROM lab.invitations WHERE student=owner_id AND code=p_code)
            THEN RAISE EXCEPTION 'WRONG_INVITATION'; END IF;
            UPDATE lab.terms SET amount=13500,revision=9
              WHERE product_id='pro' AND market='EG' AND term='month' AND amount=12000 AND revision=8;
            IF NOT FOUND THEN RAISE EXCEPTION 'WRONG_REISSUE_PRICE'; END IF;
            RETURN NULL;
          END IF;
          RETURN lab.issue_original_76(owner_id,p_code,at_ms,expiry);
        END;
        $$;
      `);
    });
    try{
      const issuance=async(calls,quotes,price)=>{
        const [r]=await db`SELECT last_value::int AS calls,
          (SELECT count(*)::int FROM lab.quotes) AS quotes,
          (SELECT count(*)::int FROM lab.coupon_quotes) AS discounts,
          (SELECT amount FROM lab.terms WHERE product_id='pro') AS price
          FROM lab.issue_calls_76`;
        assert.deepEqual([r.calls,r.quotes,r.discounts,r.price],[calls,quotes,quotes,price]);
      };
      const p=await newPage(db,"ar-EG",320,true,clock,"start");
      const presses=action=>p.actions.filter(a=>a===action).length;
      const activate=p.button("فعّل الشهر مجانًا");
      const recover=p.button("راجع الدعوة المجانية");
      await p.ready("choose");
      const first=p.getReview();assert.equal(typeof first,"string");
      await issuance(1,1,10000);await unused(db);
      await db`UPDATE lab.terms SET amount=12000,revision=8 WHERE product_id='pro'`;
      await activate.click();await p.stage("blocked_offer");
      await recover.waitFor();assert.equal(await recover.count(),1);
      assert.equal(await recover.isEnabled(),true);
      assert.equal(await activate.count(),0);assert.equal(await p.page.getByTestId("net").count(),0);
      assert.equal(await p.button("اعرض السعر العادي").count(),0);
      assert.equal(await p.page.getByRole("dialog").count(),0);
      assert.equal(presses("accept"),1);assert.equal(presses("choose"),0);
      await issuance(2,1,13500);await unused(db);
      const [link]=await db`SELECT c.enabled AND c.starts_at_ms<=${begin}::bigint
        AND ${begin}::bigint<c.ends_at_ms AND lab.coupon_room(c,i.student,NULL) AS available
        FROM lab.invitations i JOIN lab.coupons c USING(code)
        WHERE i.reference=${token} AND i.student=${account.accountId}`;
      assert.equal(link.available,true);

      await recover.click();await p.stage("choose");
      assert.equal(presses("choose"),1);assert.equal(presses("accept"),1);
      assert.equal(typeof p.getReview(),"string");assert(p.getReview()!==first);
      assert.equal(await p.page.getByTestId("net").innerText(),"0 جنيه لشهر واحد");
      const lines=p.page.getByTestId("discount").locator("p");
      assert.equal(await lines.nth(0).innerText(),"السعر الأصلي 135 جنيه");
      assert.equal(await lines.nth(1).innerText(),"الخصم 135 جنيه");
      assert.equal(await p.page.getByRole("dialog").count(),0);
      assert.equal(await p.button("افتح الدرس التجريبي").count(),0);
      await issuance(3,2,13500);await unused(db);
      await activate.click();await p.stage("active");
      assert.equal(presses("accept"),2);assert.equal(presses("choose"),1);
      await issuance(3,2,13500);
      assert.deepEqual(await counts(db),[1,0,0,0,1,1,1]);
      const [order]=await db`SELECT original_minor,amount,revision,paid_at,lab.has_exemption(order_id) AS waived
        FROM lab.orders WHERE student=${account.accountId} AND buyer=student`;
      assert.deepEqual([order.original_minor,order.amount,order.revision,order.paid_at,order.waived],
        [13500,0,9,null,true]);
      await p.close();
    }finally{
      await db.begin(async tx=>{
        await tx.unsafe(`
          DROP FUNCTION lab.issue_coupon_quote(text,text,bigint,bigint);
          ALTER FUNCTION lab.issue_original_76(text,text,bigint,bigint) RENAME TO issue_coupon_quote;
          DROP SEQUENCE lab.issue_calls_76;
        `);
      });
    }
  });

  await isolated(77,async db=>{
    let n=begin;const now=()=>n;
    await paid(db,now);
    const before=await counts(db);
    n=end-45000;
    const x=await makeConnectedMonth(db,now,account,"start",token);
    const old=await x.student("view");
    assert.equal(old.invitation,true);assert.equal(old.accessUntilMs,end);
    assert.equal(old.basis,"after_balance");assert.equal(old.startsAtMs,end);
    assert.equal(old.amountMinor,0);assert.equal(old.originalMinor,10000);
    await db.unsafe("UPDATE lab.terms SET revision=8,amount=12000");
    n=end+1000;
    const until=Date.parse("2027-03-28T00:30:01+02:00");
    const next=await x.student("accept",old.review);
    assert.equal(next.stage,"choose");assert.equal(next.notice,"updated");
    assert.equal(next.invitation,true);assert.equal(next.accessUntilMs,null);
    assert.equal(typeof next.review,"string");assert.notEqual(next.review,old.review);
    assert.deepEqual([next.originalMinor,next.discountMinor,next.amountMinor],[12000,12000,0]);
    assert.deepEqual([next.basis,next.startsAtMs,next.endsAtMs],["from_availability",n,until]);
    assert.deepEqual(await counts(db),before);
    const accepted=await x.student("accept",next.review);
    assert.equal(accepted.stage,"active");assert.equal(accepted.amountMinor,0);
    assert.equal(accepted.startsAtMs,n);assert.equal(accepted.accessUntilMs,until);
    assert.deepEqual(await counts(db),[2,1,1,1,2,1,1]);
    const grants=await db.unsafe("SELECT starts_at,ends_at FROM lab.grants ORDER BY starts_at");
    assert.deepEqual(grants.map(g=>[g.starts_at.getTime(),g.ends_at.getTime()]),[[begin,end],[n,until]]);
    assert((await x.student("lesson")).lesson);
  });
  const expected=[17, 18, 19, 20, 21, 22, 23, 24, 28, 35, 40, 58, 59, 60, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 76, 77];
  console.log("COUNT1327 invitation", "ran",ran.size,"completed",completed.length,"failed",bad.join(",")||"none");
  assert.deepEqual([...ran].sort((a,b)=>a-b),expected);
  assert.deepEqual(bad,[]);assert.deepEqual(completed.slice().sort((a,b)=>a-b),expected);
} finally {await browser.close()}
