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
const scenario=process.argv[2];assert(["all","resume"].includes(scenario));
if(scenario==="all"){
writeFileSync("scripts/ci/all211.ts",'export {makeConnectedMonth} from "../../src/lib/commerce/connected-month";export {seedAgreement,reserveRenewal} from "../../src/lib/commerce/renewal-store";export {claimRenewalDispatch} from "../../src/lib/commerce/dispatch";',{flag:"wx"});
await build({configFile:false,envFile:false,publicDir:false,mode:"production",build:{
  ssr:resolve("scripts/ci/all211.ts"),target:"node22",outDir:driver,emptyOutDir:false,
  rollupOptions:{output:{entryFileNames:"server.mjs",format:"es",inlineDynamicImports:true}}
}});
}
const {makeConnectedMonth,seedAgreement,reserveRenewal,claimRenewalDispatch}=await import(pathToFileURL(resolve(driver,"server.mjs")).href);
assert.equal(typeof makeConnectedMonth,"function");
const folder=resolve(home,"frames");
if(scenario==="all")mkdirSync(folder);
const begin=Date.parse("2027-01-31T00:30:00+02:00");
const end=Date.parse("2027-02-28T00:30:00+02:00");
const init=async db=>{
  for(const file of ["schema","settlement","read","renewal","interlock","dispatch","invitation"])
    await db.unsafe(readFileSync("tests/fixtures/journey-"+file+".sql","utf8"));
  await db.unsafe("insert into lab.terms(product_id,plan,market,term,revision,currency,amount) values ('pro','pro','EG','month',7,'EGP',10000); insert into lab.plan_lessons values ('pro','intro');");
};
const browser=await chromium.launch({chromiumSandbox:true,executablePath:"/opt/google/chrome/chrome",headless:true,args:["--enable-automation"]});
let index=0;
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
  const kind=["TimeoutError","AssertionError"].includes(error?.name)?error.name:"other";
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
  if(scenario==="all"){
  for(const en of [false,true]) for(const width of [320,1280]){
    const locale=en?"en":"ar-EG", first=++index===1;
    const db=postgres("postgres://postgres@127.0.0.1:55432/connected_"+index,{max:1,connect_timeout:5,connection:{timezone:"UTC",statement_timeout:9000}});
    const ctx=await browser.newContext({viewport:{width,height:850},locale:en?"en-GB":"ar-EG",timezoneId:"UTC",serviceWorkers:"block",isMobile:width<600,hasTouch:width<600});
    try {
      await init(db);
      let now=begin, mismatch=false;
      const svc=await makeConnectedMonth(db,()=>now,{accountId:"student-211",adult:true},"start");
      const page=await ctx.newPage();
      page.setDefaultTimeout(20000);
      const unexpected=[],audit=[];
      page.on("request",r=>{if(r.url()!==url&&!r.url().startsWith("data:"))unexpected.push("request")});
      page.on("pageerror",()=>unexpected.push("pageerror"));
      ctx.on("page",()=>unexpected.push("window"));
      const state=async expected=>{
        const [r]=await db.unsafe("SELECT "+["quotes","orders","attempts","events","allocations","grants"].map(k=>"(SELECT count(*)::int FROM lab."+k+") AS "+k).join(","));
        assert.deepEqual(Object.values(r),expected);
      };
      const proof=async()=> {
        await state([1,1,1,1,1,1]);
        const [r]=await db.unsafe("SELECT o.student,o.amount,o.currency,o.term,e.outcome,g.starts_at,g.ends_at FROM lab.orders o JOIN lab.attempts a USING(order_id) JOIN lab.events e ON e.attempt_id=a.attempt_id JOIN lab.allocations b ON b.event_id=e.event_id AND b.order_id=o.order_id AND b.capture=a.capture AND b.amount=o.amount JOIN lab.grants g ON g.order_id=o.order_id WHERE o.buyer=o.student AND o.plan='pro' AND o.market='EG'");
        assert(r);assert.equal(r.student,"student-211");assert.equal(r.amount,10000);assert.equal(r.currency,"EGP");
        assert.equal(r.term,"month");assert.equal(r.outcome,"granted");
        assert.equal(r.starts_at.getTime(),begin);assert.equal(r.ends_at.getTime(),end);
        return (await db.unsafe("select to_jsonb(g)::text as snapshot from lab.grants g"))[0].snapshot;
      };
      let queue=Promise.resolve(),shownReview=null;
      for(const action of ["view","choose","accept","continue","lesson","confirm","repeat"]){
        const name="month"+action[0].toUpperCase()+action.slice(1);
        await page.exposeBinding(name,(source,...args)=>{
          if(source.page!==page||source.context!==ctx||source.frame!==page.mainFrame()||source.frame.url()!==url||(action==="accept"?args.length!==1||typeof args[0]!=="string":args.length!==0)) throw Error("BLOCKED");
          const run=queue.then(async()=>{
            if(action==="accept")assert.equal(args[0],shownReview);
            let out=await trace(action,()=>action==="confirm"||action==="repeat"?svc.simulation(action):svc.student(action,...args));
            if(action==="continue" && out.stage==="open") out=await trace("signal",()=>svc.simulation("signal"));
            if(action==="view" && now===end && !mismatch){
              assert.equal(out.stage,"ended");assert.equal(out.accessUntilMs,null);assert.equal(out.review,null);
              assert.equal(out.canReplay,false);assert(!("lesson"in out));assert(!("pricing"in out));
              return out;
            }
            assert(out&&typeof out==="object");
            assert.deepEqual(Object.keys(out).sort(),["stage","asOfMs","accessUntilMs","canReplay","canReset","needsConsent","invitePending","isReplacement","basis","originalMinor","discountMinor","pricing","invitation","review","renewal","notice","priorUntilMs","amountMinor","currency","plan","market","interval","startsAtMs","endsAtMs","repeated",...(action==="lesson"?["lesson"]:[])].sort());
            assert.equal(out.originalMinor,10000);assert.equal(out.discountMinor,0);assert.equal(out.pricing,"regular");assert.equal(out.invitation,false);
            if(out.stage==="choose"){assert.equal(typeof out.review,"string");shownReview=out.review}
            assert.equal(out.amountMinor,10000);assert.equal(out.currency,"EGP");assert.equal(out.plan,"pro");
            assert.equal(out.market,"EG");assert.equal(out.interval,"month");
            if(out.stage==="wait"){
              assert.equal(out.startsAtMs,null);assert.equal(out.endsAtMs,null);
            } else {
              assert.equal(out.startsAtMs,begin);assert.equal(out.endsAtMs,end);
            }
            assert.equal(out.repeated,action==="repeat"||audit.includes("repeat"));
            if(action==="lesson") assert(out.lesson&&out.stage==="active");
            audit.push(action);
            return mismatch?{...out,amountMinor:10001}:out;
          });
          queue=run.then(()=>{},()=>{});
          return run.catch(()=>{throw Error("UNAVAILABLE")});
        });
      }
      const button=name=>page.getByRole("button",{name,exact:true});
      const label=(ar,english)=>en?english:ar;
      const stage=async s=>{
        console.log("CHECK211 "+locale+" "+width+" "+s);
        await page.locator('[data-testid="month-card"][data-stage="'+s+'"]').waitFor();
        assert.equal(await page.locator('[role="alert"]').count(),0);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
      };
      const shot=async name=>{
        const fit=await page.evaluate(async()=>{
          const faces=await document.fonts.load("400 16px Tajawal",document.documentElement.lang==="en"?"Confirm":"تأكيد");
          await document.fonts.ready;
          return faces.length>0&&faces.every(f=>f.status==="loaded")&&Array.from(document.querySelectorAll("button")).filter(b=>b.offsetWidth).every(b=>b.scrollWidth<=b.clientWidth+2);
        });
        assert(fit,"font or button fit");
        await page.screenshot({fullPage:true,animations:"disabled",path:resolve(folder,locale+"-"+width+"-"+name+".png")});
      };
      const forbidden=async fn=>assert.equal(await page.evaluate(async key=>{try{
        if(key==="extra")await window.monthAccept(1);else await window.monthLesson();return false;
      }catch{return true}},fn),true);
      const openName=label("افتح الدرس التجريبي","Open the sample lesson");
      const checkClosed=async()=>{
        assert.equal(await button(openName).count(),0);
        assert.equal(await page.getByTestId("example-content").count(),0);
        assert(!(await page.content()).includes(titles[en?1:0]));
      };
      await page.goto(url);await stage("choose");
      if(en){await button("English").click();await page.locator('html[lang="en"] [data-stage="choose"]').waitFor()}
      assert.equal(await page.locator("html").getAttribute("dir"),en?"ltr":"rtl");
      await page.getByText(label("100 جنيه لشهر واحد","EGP 100 for one month"),{exact:true}).waitFor();
      await state([1,0,0,0,0,0]);await checkClosed();
      await button(label("اختار الشهر","Choose one month")).click();
      const dialog=page.getByRole("dialog");
      await dialog.waitFor();
      await dialog.getByText(label("هتدفع 100 جنيه مرة واحدة، لشهر واحد.","You will pay EGP 100 once, for one month."),{exact:true}).waitFor();
      if(first){
        await page.evaluate(async()=>{await window.monthChoose()});
        await forbidden("extra");await forbidden("early");
        await state([1,0,0,0,0,0]);
      }
      await button(label("موافق، ادفع 100 جنيه تجريبيًا","Agree and make a test payment of EGP 100")).click();
      await dialog.waitFor({state:"hidden"});await stage("open");
      if(first){
        await page.evaluate(async key=>{await window.monthAccept(key)},shownReview);
        await page.reload();await stage("open");
      }
      await checkClosed();await state([1,1,0,0,0,0]);
      await button(label("كمّل نفس عملية الدفع","Continue the same payment")).click();
      await stage("wait");
      if(first){
        await page.evaluate(async()=>{await window.monthContinue()});await forbidden("unconfirmed");
      }
      await checkClosed();await state([1,1,1,1,0,0]);await shot("wait");
      await button(label("مثّل اكتمال التحقق وفتح الدروس","Simulate verification completing and lessons opening")).click();
      await stage("active");
      const grant=await proof();
      if(first){await page.reload();await stage("active")}
      await button(label("ابعت نفس التأكيد تاني","Send the same confirmation again")).click();
      await page.getByText(label("وصل نفس التأكيد تاني. مدة الاشتراك زي ما هي، من غير أيام زيادة.","The same confirmation arrived again. The period is unchanged, with no extra days."),{exact:true}).waitFor();
      await stage("active");
      assert.equal(await proof(),grant);
      await button(openName).click();
      const content=page.getByTestId("example-content");
      await content.waitFor();
      assert((await content.innerText()).includes(titles[en?1:0]));
      await shot("open");
      assert(["view","choose","accept","continue","confirm","repeat","lesson"].every(k=>audit.includes(k)));
      if(first){
        await button(openName).click();await content.waitFor({state:"detached"});
        mismatch=true;await page.reload();await page.getByRole("alert").waitFor();
        assert(!/100 جنيه|EGP 100|الدفع اتأكد/.test(await page.locator("body").innerText()));
        assert.equal(await page.getByTestId("month-card").count(),0);
        mismatch=false;await page.reload();await stage("active");
        now=end;await button(openName).click();await stage("ended");
        await checkClosed();assert.equal(await proof(),grant);
      }
      assert.deepEqual(unexpected,[]);
      console.log("CONNECTED211 "+locale+" "+width+" order=1 receipt=1 grant=1 example=1 extraNetwork=0");
    } finally {await ctx.close();await db.end({timeout:2})}
  }
  assert.equal(index,4);
  const sample=async jit=>{
    const db=postgres("postgres://postgres@127.0.0.1:55432/connected_2",{max:1,connect_timeout:5,connection:{timezone:"UTC",statement_timeout:9000,jit}});
    try {
      const [setting]=await db.unsafe("SHOW jit");assert.equal(setting.jit,jit);
      const svc=await makeConnectedMonth(db,()=>begin,{accountId:"student-211",adult:true},"resume");
      const first=await svc.student("view");assert.equal(first.stage,"active");
      const before=performance.now();
      const result=await svc.student("view");
      const duration=Math.round(performance.now()-before);
      assert.deepEqual(result,first);
      return {duration,result};
    } finally {await db.end({timeout:2})}
  };
  const a=await sample("on"),b=await sample("off"),c=await sample("off"),d=await sample("on");
  for(const r of [b,c,d])assert.deepEqual(a.result,r.result);
  console.log("PERF1313 view jit=on ms="+a.duration+" jit=off ms="+b.duration+" reverse off="+c.duration+" on="+d.duration+" equal=true");
  console.log("CONNECTED211 guards extra-argument premature-access reload repeated-actions replay price-mismatch expiry passed");
  }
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
  if(fakeTime)await page.clock.install();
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

const passedFile=resolve(home,"offers-ok.json");
const resumeIds=scenario==="resume"?JSON.parse(readFileSync(passedFile,"utf8")):[];
assert(Array.isArray(resumeIds)&&new Set(resumeIds).size===resumeIds.length&&resumeIds.every(n=>Number.isInteger(n)&&n>=5&&n<=16));
for(const code of ["LESS","ZERO","PRIVATE_MONTH"])for(const locale of ["ar-EG","en"])for(const width of [320,1280]){
  const i=5+4*["LESS","ZERO","PRIVATE_MONTH"].indexOf(code)+(locale==="en"?2:0)+(width===1280?1:0);
  const invite=code==="PRIVATE_MONTH",free=code!=="LESS",second=scenario==="resume";
  if(second && !resumeIds.includes(i))continue;
  beginCase(i);console.log("CASE1309",i,scenario);
  const db=postgres("postgres://postgres@127.0.0.1:55432/connected_"+i,{max:4,connect_timeout:5,connection:{timezone:"UTC",statement_timeout:9000}});
  try{
    if(!second)await seed(db);
    const p=await newPage(db,locale,width,invite,()=>begin,second?"resume":"start");
    const {page,button,label,ready,stage,shot}=p;
    const lesson=button(label("افتح الدرس التجريبي","Open the sample lesson"));
    const dialog=page.getByRole("dialog");
    const expected=free?label("0 جنيه لشهر واحد","EGP 0 for one month"):label("80 جنيه لشهر واحد","EGP 80 for one month");
    async function checkPrice(){
      await page.getByTestId("net").and(page.getByText(expected,{exact:true})).waitFor();
      assert.equal(await page.getByTestId("net").innerText(),expected);
      const lines=page.getByTestId("month-card").getByTestId("discount").locator("p");
      assert.equal(await lines.count(),2);
      assert.equal(await lines.nth(0).innerText(),label("السعر الأصلي 100 جنيه","Regular price EGP 100"));
      assert.equal(await lines.nth(1).innerText(),free?label("الخصم 100 جنيه","Discount EGP 100"):label("الخصم 20 جنيه","Discount EGP 20"));
    }
    if(!second){
      await ready("choose");await unused(db);
      if(!invite){
        await page.getByRole("textbox").fill(code);
        await button(label("طبّق","Apply")).click();
      }else assert.equal(await page.getByRole("textbox").count(),0);
      await checkPrice();await stage("choose");await unused(db);
      assert.equal(await lesson.count(),0);
      const seen=p.getReview();
      assert.equal(typeof seen,"string");
      await shot(free?(invite?"invite":"waiver"):"discount");
      if(free){
        assert.equal(await dialog.count(),0);
        assert(!/وسيلة الدفع|ادفع|payment method|make a test payment/i.test(await page.locator("body").innerText()));
        await button(label("فعّل الشهر مجانًا","Activate the free month")).click();
      }else{
        await button(label("اختار الشهر","Choose one month")).click();
        await dialog.waitFor();
        await dialog.getByText(label("هتدفع 80 جنيه مرة واحدة، لشهر واحد.","You will pay EGP 80 once, for one month."),{exact:true}).waitFor();
        await shot("approve");
        await button(label("موافق، ادفع 80 جنيه تجريبيًا","Agree and make a test payment of EGP 80")).click();
        await stage("open");assert.equal(await lesson.count(),0);
        await button(label("كمّل نفس عملية الدفع","Continue the same payment")).click();
        await stage("wait");assert.equal(await lesson.count(),0);
        await button(label("مثّل اكتمال التحقق وفتح الدروس","Simulate verification completing and lessons opening")).click();
      }
      await stage("active");await verify(db,code);
    }else await ready("active");
    await checkPrice();await verify(db,code);
    if(free)assert(!/الدفع اتأكد|ابعت نفس التأكيد|مثّل اكتمال|Payment confirmed|Send the same|Simulate verification/i.test(await page.locator("body").innerText()));
    await lesson.click();await page.getByTestId("example-content").waitFor();
    assert((await page.getByTestId("example-content").innerText()).includes(titles[locale==="en"?1:0]));
    await verify(db,code);
    await p.close();
    console.log("OFFER1309",i,scenario,locale,width,free?"waived":"paid80","lesson=1 extraNetwork=0");
    completed.push(i);
  }catch(error){await failed(i,error)}finally{await clean();await db.end({timeout:2})}
}
if(scenario==="all"){
  writeFileSync(passedFile,JSON.stringify(completed),{flag:"wx"});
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
    await db.unsafe("UPDATE lab.terms SET amount=12000,revision=8");
    const stale=await makeConnectedMonth(db,clock,account,"start",token);
    const expired=await stale.student("view");assert.equal(expired.stage,"blocked_offer");assert.equal(expired.canReset,false);
    await unused(db);
  });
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
  await isolated(20,async db=>{
    const p=await newPage(db,"ar-EG",320,true,clock,"start");
    await p.ready("choose");
    await db.unsafe("UPDATE lab.terms SET amount=12000,revision=8");
    await p.button("فعّل الشهر مجانًا").click();
    await p.stage("blocked_offer");
    await p.page.getByText("العرض مش متاح دلوقتي.",{exact:true}).waitFor();
    assert.equal(await p.button("اعرض السعر العادي").count(),0);
    assert.equal(await p.page.getByRole("dialog").count(),0);
    assert.equal(await p.page.getByTestId("net").count(),0);
    await unused(db);await p.close();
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
  for(const id of [25,26])await isolated(id,async db=>{
    const boundary=Date.parse("2027-02-01T00:00:00+02:00");
    let n=boundary-63000;
    const x=await makeConnectedMonth(db,()=>n,account,"start");
    const q=await x.student("view");n+=1;
    const offered=await x.student("choose");assert.equal(q.review,offered.review);
    n=boundary-2000;
    assert.equal((await x.student("choose")).review,q.review);
    if(id===25){
      n=boundary;
      const refreshed=await x.student("accept",q.review);assert.equal(refreshed.stage,"choose");
      assert.equal(refreshed.notice,"updated");assert.notEqual(refreshed.review,q.review);await unused(db);
    }else{
      assert.equal((await x.student("accept",q.review)).stage,"open");await x.student("continue");
      n=boundary+1000;await x.simulation("signal");const result=await x.simulation("confirm");
      assert.equal(result.stage,"active");assert.equal(result.startsAtMs,n);
      assert.equal(result.endsAtMs,Date.parse("2027-03-01T00:00:01+02:00"));
      assert.equal((await x.simulation("repeat")).endsAtMs,result.endsAtMs);
      assert.deepEqual(await counts(db),[1,1,1,1,1,0,0]);
    }
  });
  await isolated(27,async db=>{
    let n=begin;const now=()=>n;
    const x=await paid(db,now);n+=10000;
    const extra=await x.student("choose");const picked=await x.student("choose");
    assert.equal(extra.review,picked.review);await x.student("accept",picked.review);await x.student("continue");
    n=end-1;

    // The last millisecond may elapse before paint, so assert it at the service boundary.
    const one=await x.student("lesson");assert.equal(one.accessUntilMs,end);assert(one.lesson);
    n=end;await assert.rejects(x.student("lesson"));
    assert.deepEqual(await counts(db),[2,2,1,1,1,0,0]);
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
  for(const id of [29,30,31,32,33,34,35,36,50,53,54,55,56])await isolated(id,async db=>{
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
    n=end;
    assert.equal((await reserveRenewal(db,account.accountId,anchor,now,end)).outcome,"reserved");
    if(id===36){
      await db.unsafe("UPDATE lab.terms SET revision=8");
      const action=await x.student("view");assert.equal(action.stage,"stop_required");
      const stopped=await x.student("stop",action.review);assert.equal(stopped.stage,"ended");
      assert.equal(await claimRenewalDispatch(db,account.accountId,anchor,now,end),null);
      assert.equal((await counts(db))[1],1);return;
    }
    const key=await claimRenewalDispatch(db,account.accountId,anchor,now,end);assert.equal(typeof key,"string");
    const [link]=await db.unsafe("select a.attempt_id,a.capture from lab.orders o join lab.attempts a using(order_id) where o.anchor_order_id is not null");
    const iso=time=>new Date(time).toISOString().replace(".000Z","Z");
    const event=async (eventId,status,amount=10000)=>{
      const body={attemptId:link.attempt_id,capture:link.capture,status,currency:"EGP",amount,occurredAt:iso(end)};
      return (await db.unsafe("select lab.save_event($1,$2::jsonb,$3::timestamptz,true,'fake','merchant1','isolated') as result",[eventId,db.json(body),iso(n)]))[0].result;
    };
    const apply=async eventId=>(await db.unsafe("select lab.apply_event($1,$2::timestamptz) as result",[eventId,iso(n)]))[0].result;
    if(id===29){
      const sent=await x.student("view");assert.equal(sent.stage,"review");assert.equal(sent.canReset,false);
      assert.equal(sent.accessUntilMs,null);assert.equal(sent.review,null);return;
    }
    if(id===30||id===55||id===56){
      assert.equal(await event("confirmed","paid"),"saved");assert.equal(await apply("confirmed"),"granted");
      const done=await x.student("view");assert.equal(done.stage,"active");assert.equal(done.canReplay,false);
      assert((await x.student("lesson")).lesson);n+=1000;
      if(id===55||id===56){
        // Same allocated receipt ID. Neither a wrong amount nor a closure is a matching decline.
        const conflict=id===55?event("confirmed","failed",9999):event("confirmed","closed_unpaid");
        assert.equal(await conflict,"conflict");
        const denied=await x.student("view");
        assert.equal(denied.stage,"review");assert.equal(denied.accessUntilMs,null);
        assert.equal(denied.canReplay,false);assert.equal(denied.canReset,false);
        await assert.rejects(x.student("lesson"),{message:"MONTH_UNAVAILABLE"});
        assert.deepEqual(await counts(db),[2,2,2,2,2,0,0]);
        return;
      }
      assert.equal(await event("confirmed","failed"),"conflict");
      const after=await x.student("lesson");assert.equal(after.stage,"review");assert(after.lesson);
      assert.equal(after.canReset,false);assert.equal(after.accessUntilMs,done.accessUntilMs);return;
    }
    assert.equal(await event("closed","closed_unpaid"),"saved");assert.equal(await apply("closed"),"closed");
    n+=1000;
    const need=await x.student("view");assert.equal(need.stage,"stop_required");assert.equal(typeof need.review,"string");
    const after=await x.student("stop",need.review);
    assert.equal(after.stage,"replace");assert.equal(after.replacementReason,"closed_renewal");
    const card=await x.student("choose");assert.equal(card.isReplacement,true);assert.equal(card.amountMinor,10000);
    const free=id===32;
    const offer=await x.student("choose",free?"ZERO":"LESS");assert.equal(offer.isReplacement,true);
    assert.equal(offer.amountMinor,free?0:8000);
    if(!free)assert.equal((await x.student("choose")).review,offer.review);
    const accepted=await x.student("accept",offer.review);assert.equal(accepted.stage,free?"active":"open");
    if(free){assert.equal((await counts(db))[4],2);return}
    if(id===33){
      assert.equal(await event("late","paid"),"saved");await apply("late");
      assert.equal((await x.student("view")).stage,"review");
      assert.equal((await counts(db))[1],2);return;
    }
    await x.student("continue");
    const disputed=id===34||id===50||id===53||id===54;
    if(disputed){
      n+=1000;
      assert.equal(await event("late","paid"),"saved");
      assert.equal(await apply("late"),"review");
    }
    await x.simulation("signal");
    if(id===53||id===54){
      // Add just one independent pending signal to the otherwise settleable path in case 34.
      // Use the actual payment body from the successor (53) or its original paid month (54).
      const extra=await db.unsafe(`
        SELECT lab.save_event('independent-paid',e.body,$1::timestamptz,true,
                              a.provider,a.merchant,a.environment) AS result
        FROM lab.orders o JOIN lab.attempts a USING(order_id)
        JOIN lab.events e ON e.attempt_id=a.attempt_id AND e.event_id='receipt-'||o.order_id
        WHERE o.anchor_order_id IS NULL AND e.body->>'status'='paid'
          AND (($2::boolean AND o.previous_paid_id=$3 AND o.amount=8000 AND e.outcome='pending')
            OR (NOT $2::boolean AND o.order_id=$3 AND o.amount=10000 AND e.outcome='granted'))
      `,[iso(n),id===53,anchor]);
      assert.equal(extra.length,1);assert.equal(extra[0].result,"saved");
      const held=await x.student("view");
      assert.equal(held.stage,"review");assert.equal(held.accessUntilMs,null);
      await assert.rejects(x.simulation("confirm"),{message:"MONTH_UNAVAILABLE"});
      const [signals]=await db.unsafe("SELECT count(*)::int AS pending FROM lab.events WHERE outcome='pending'");
      assert.equal(signals.pending,2);
      assert.deepEqual(await counts(db),[3,3,5,1,1,1,0]);
      return;
    }
    const resumed=id===50?await makeConnectedMonth(db,now,account,"resume"):x;
    await resumed.simulation("confirm");
    const lesson=await resumed.student("lesson");assert(lesson.lesson);
    assert.equal(lesson.stage,disputed?"review":"active");
    assert.equal((await counts(db))[4],2);
    if(disputed){
      const snapshots=async()=>[
        (await db.unsafe("SELECT count(*)::int AS n FROM lab.quotes"))[0].n,
        ...(await counts(db)),
      ];
      const before=await snapshots();
      // The re-opened connector in 50 has not viewed this page yet.
      for(const state of [lesson,await resumed.student("view"),await resumed.student("choose")]){
        assert.equal(state.stage,"review");assert.equal(state.review,null);
        assert.equal(state.canReset,false);assert.equal(state.canReplay,false);
        assert.equal(state.accessUntilMs,lesson.accessUntilMs);
      }
      assert.deepEqual(await snapshots(),before);
    }
  });
  await isolated(37,async db=>{
    let n=begin;const now=()=>n;
    const x=await paid(db,now);n+=10000;
    await x.student("choose");const approved=await x.student("choose");
    await x.student("accept",approved.review);await x.student("continue");n+=61000;
    const p=await newPage(db,"ar-EG",320,false,now,"resume");
    await p.ready("review");await p.button("افتح الدرس التجريبي").click();
    const content=p.page.getByTestId("example-content");await content.waitFor();
    await p.shot("prior-access");
    assert.equal(await p.page.getByTestId("net").count(),0);
    await p.page.evaluate(()=>window.dispatchEvent(new Event("pagehide")));
    await content.waitFor({state:"detached"});
    await p.page.evaluate(()=>window.dispatchEvent(new Event("pageshow")));
    await content.waitFor();assert.equal(p.actions.at(-1),"lesson");
    await p.page.evaluate(()=>window.dispatchEvent(new Event("pagehide")));
    await content.waitFor({state:"detached"});n=end;
    await p.page.evaluate(()=>window.dispatchEvent(new Event("pageshow")));
    await p.stage("review");
    assert.equal(await content.count(),0);await p.close();
    assert.deepEqual(await counts(db),[2,2,1,1,1,0,0]);
  });
  await isolated(38,async db=>{
    let n=begin;const now=()=>n;
    await paid(db,now);n=end;
    const p=await newPage(db,"ar-EG",320,false,now,"resume");
    await p.ready("ended");await p.shot("expired");
    assert.equal(await p.button("افتح الدرس التجريبي").count(),0);
    await p.button("اعرض السعر العادي").click();await p.stage("choose");
    assert.equal(await p.page.getByRole("dialog").count(),0);
    assert.deepEqual(await counts(db),[1,1,1,1,1,0,0]);await p.close();
  });
  await isolated(39,async db=>{
    let n=Date.parse("2027-03-01T00:00:00+02:00");const now=()=>n;
    const x=await makeConnectedMonth(db,now,account,"start");
    await x.student("view");const q=await x.student("choose");
    await x.student("accept",q.review);await x.student("continue");await x.simulation("signal");
    const done=await x.simulation("confirm");assert.equal(done.endsAtMs-done.startsAtMs,31*86400000);
    const p=await newPage(db,"ar-EG",320,false,now,"resume");await p.ready("active");
    await p.button("افتح الدرس التجريبي").click();await p.page.getByTestId("example-content").waitFor();
    await p.page.waitForTimeout(1050);assert(await p.page.getByTestId("example-content").isVisible());
    await p.close();
  });
  await isolated(40,async db=>{
    const x=await makeConnectedMonth(db,clock,account,"start");await x.student("view");
    const q=await x.student("choose");await x.student("accept",q.review);
    const p=await newPage(db,"ar-EG",320,true,clock,"start");
    await p.ready("open");assert((await p.page.getByTestId("month-card").innerText()).includes("طلب سابق"));
    assert.equal(await p.button("فعّل الشهر مجانًا").count(),0);
    assert.deepEqual(await counts(db),[1,0,0,0,0,0,0]);await p.close();
  });
  for(const id of [41,42])await isolated(id,async db=>{
    const url="postgres://postgres@127.0.0.1:55432/connected_"+id;
    const open=()=>postgres(url,{max:1,connect_timeout:5,connection:{timezone:"UTC",statement_timeout:9000}});
    const left=open(),right=open();
    try {
      let at=begin;
      const first=await makeConnectedMonth(left,()=>at,account,"start");
      await first.student("view");const original=await first.student("choose");
      assert.equal((await first.student("accept",original.review)).stage,"open");
      at=begin+59000;
      const second=await makeConnectedMonth(right,()=>begin+61000,account,"resume");
      assert.equal((await second.student("view")).stage,"replace");
      const check=await second.student("choose");assert.equal(check.isReplacement,true);
      const approved=await second.student("choose");assert.equal(approved.review,check.review);
      const pid=async x=>(await x.unsafe("select pg_backend_pid() as pid"))[0].pid;
      const pair=[[left,()=>first.student("continue")],[right,()=>second.student("accept",approved.review)]];
      if(id===42)pair.reverse();
      const pending=[];
      await db.begin(async gate=>{
        await gate.unsafe("select pg_advisory_xact_lock(hashtext('student-211'),hashtext('pro'))");
        for(const [connection,go] of pair){
          const key=await pid(connection);
          const work=go();work.catch(()=>{});pending.push(work);
          const limit=Date.now()+4500;
          for(;;){
            const [r]=await gate.unsafe("select exists(select 1 from pg_locks where pid=$1 and locktype='advisory' and not granted) as waiting",[key]);
            if(r.waiting)break;
            assert(Date.now()<limit,"competing transaction did not reach slot lock");
            await new Promise(resolve=>setTimeout(resolve,15));
          }
        }
        // A waiting start keeps its captured time. Reads after replacement must see the winner.
        if(id===42)at=begin+61000;
      });
      const outcomes=await Promise.all(pending);
    assert(outcomes.every(r=>["open","review"].includes(r.stage)));
    assert(outcomes.every(r=>r.accessUntilMs===null && !r.canReplay && !r.canReset));
      const [r]=await db.unsafe("select (select count(*)::int from lab.attempts) as attempts, (select count(*)::int from lab.orders where replaced_by is not null) as replaced");
      assert.equal(r.attempts+r.replaced,1);assert.equal(r.attempts,id===41?1:0);
      assert.deepEqual(await counts(db),[id===41?1:2,id===41?1:0,0,0,0,0,0]);
    } finally {await Promise.all([left.end({timeout:2}),right.end({timeout:2})])}
  });
  await isolated(43,async db=>{
    await paid(db,clock);
    const p=await newPage(db,"ar-EG",320,false,clock,"resume");await p.ready("active");
    await p.page.evaluate(()=>{
      const open=window.monthLesson;
      window.monthLesson=async()=>{
        const prior=await open();
        return new Promise(resolve=>{window.finishPreviousLesson=()=>resolve(prior)});
      };
    });
    await p.button("افتح الدرس التجريبي").click();
    await p.page.waitForFunction(()=>!!window.finishPreviousLesson);
    p.switchOwner();
    await p.page.evaluate(()=>{
      window.dispatchEvent(new Event("month-session-change"));
    });
    await p.page.getByRole("alert").waitFor();
    await p.page.evaluate(async()=>{
      window.finishPreviousLesson();
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    assert.equal(await p.page.getByTestId("example-content").count(),0);
    assert.equal(await p.page.getByTestId("net").count(),0);
    assert.equal(await p.page.getByTestId("month-card").count(),0);await p.close();
  });
  await isolated(44,async db=>{
    const p=await newPage(db,"ar-EG",320,false,clock,"start");await p.ready("choose");
    await p.button("اختار الشهر").click();
    const dialog=p.page.getByRole("dialog");await dialog.waitFor();
    await db.unsafe("UPDATE lab.terms SET amount=12000,revision=8");
    await p.button("موافق، ادفع 100 جنيه تجريبيًا").click();
    await dialog.waitFor({state:"detached"});
    await p.stage("blocked_offer");await unused(db);await p.close();
  });
  await isolated(45,async db=>{
    const x=await makeConnectedMonth(db,clock,account,"start");
    const y=await makeConnectedMonth(db,clock,account,"start");
    await Promise.all([x.student("view"),y.student("view")]);
    const cards=await Promise.all([x.student("choose"),y.student("choose")]);
    const results=await Promise.all([x.student("accept",cards[0].review),y.student("accept",cards[1].review)]);
    assert(results.every(r=>r.stage==="open"));assert.deepEqual(await counts(db),[1,0,0,0,0,0,0]);
    const started=await Promise.all([x.student("continue"),y.student("continue")]);
    assert(started.every(r=>r.stage==="open"));assert.deepEqual(await counts(db),[1,1,0,0,0,0,0]);
  });
  for(const id of [46,47,48])await isolated(id,async db=>{
    const x=await paid(db,clock);
    const [link]=await db.unsafe("SELECT e.event_id,e.body FROM lab.events e join lab.allocations a using(event_id)");
    const body={...link.body,status:"failed",...(id===47?{amount:9999}:{})};
    if(id===48)body.status="closed_unpaid";
    const [r]=await db.unsafe("select lab.save_event($1,$2::jsonb,$3::timestamptz,true,'fake','merchant1','isolated') as result",[link.event_id,db.json(body),new Date(begin).toISOString()]);
    assert.equal(r.result,"conflict");
    const v=await x.student("view");assert.equal(v.stage,"review");assert(!v.canReset&&!v.canReplay);
    if(id===46){assert.equal(v.accessUntilMs,end);assert((await x.student("lesson")).lesson)}
    else {assert.equal(v.accessUntilMs,null);await assert.rejects(x.student("lesson"))}
  });
  await isolated(49,async db=>{
    const p=await newPage(db,"ar-EG",320,false,clock,"start");
    await p.ready("choose");
    await p.button("اختار الشهر").click();await p.page.getByRole("dialog").waitFor();
    await p.page.evaluate(()=>{
      const accept=window.monthAccept;
      window.monthAccept=async t=>{await accept(t);throw Error("REPLY_LOST")};
    });
    await p.button("موافق، ادفع 100 جنيه تجريبيًا").click();
    await p.page.getByRole("alert").waitFor();
    await p.button("راجع حالة الاشتراك").click();await p.stage("open");
    assert.equal(p.actions.filter(n=>n==="accept").length,1);
    assert.deepEqual(await counts(db),[1,0,0,0,0,0,0]);await p.close();
  });
  await isolated(51,async db=>{
    const p=await newPage(db,"ar-EG",320,false,clock,"start",true);
    await p.ready("choose");
    await p.button("اختار الشهر").click();
    const d=p.page.getByRole("dialog");await d.waitFor();
    const seen=p.actions.length;
    const waitRefresh=async count=>{
      const limit=Date.now()+4500;
      while(p.actions.length<count){assert(Date.now()<limit);await new Promise(done=>setTimeout(done,30))}
      await p.page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))));
    };
    await p.page.clock.runFor(61000);
    await p.page.waitForFunction(()=>document.querySelector("[data-stage=choose]"));
    await waitRefresh(seen+1);assert(await d.isVisible());
    await db.unsafe("UPDATE lab.terms SET revision=8, amount=12000");
    await p.page.clock.runFor(61000);await d.waitFor({state:"hidden"});
    await p.stage("blocked_offer");await unused(db);
    await p.close();
  });
  await isolated(52,async db=>{
    let n=begin;const now=()=>n;
    await paid(db,now);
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
    await p.page.clock.runFor(61000);
    await p.page.waitForFunction(()=>document.querySelector('[data-stage="active"]'));
    const limit=Date.now()+4500;
    while(p.actions.filter(a=>a==="lesson").length<2){assert(Date.now()<limit);await new Promise(done=>setTimeout(done,30))}
    await p.page.waitForFunction(()=>window.refreshPainted===true);
    assert(await content.isVisible());assert.equal(await p.page.evaluate(()=>window.wasHidden),false);
    assert.equal(p.actions.filter(a=>a==="lesson").length,2);
    n=end;await p.page.clock.fastForward(32*86400000);
    await content.waitFor({state:"detached"});await p.stage("ended");await p.close();
  });
  await isolated(57,async db=>{
    await paid(db,clock);
    const p=await newPage(db,"ar-EG",320,false,clock,"resume",true);
    await p.ready("active");
    await p.button("افتح الدرس التجريبي").click();
    const content=p.page.getByTestId("example-content");await content.waitFor();
    await p.page.evaluate(()=>{
      const read=window.monthLesson;
      window.monthLesson=async()=>{
        await new Promise(resolve=>{window.resumeLesson=resolve});
        return read();
      };
    });
    await p.page.clock.fastForward(10000);
    await content.waitFor({state:"detached"});
    await p.page.waitForFunction(()=>!!window.resumeLesson);
    await p.page.evaluate(()=>window.resumeLesson());
    await content.waitFor();
    assert.equal(p.actions.filter(a=>a==="lesson").length,2);
    await p.close();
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
    const saved=p.actions.slice();
    await p.button("ارجع للباقات").click();
    await p.page.getByTestId("plans").waitFor();
    assert.equal(await p.page.getByRole("dialog").count(),0);
    assert.equal(await p.page.getByTestId("net").count(),0);
    assert.deepEqual(p.actions,saved);await unused(db);await p.close();
  });
  for(const id of [61,62])await isolated(id,async db=>{
    const p=await newPage(db,"ar-EG",320,false,clock,"start",true);
    await p.ready("choose");await p.button("اختار الشهر").click();
    await p.page.getByRole("dialog").waitFor();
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
    if(id===62)await db.unsafe("UPDATE lab.terms SET revision=8,amount=12000");
    await p.button("موافق، ادفع 100 جنيه تجريبيًا").click();
    await p.page.waitForFunction(()=>!!document.querySelector('[aria-busy="true"]'));
    assert.equal(await p.page.evaluate(()=>window.accepts),0);
    await p.page.evaluate(()=>window.releaseRead());
    await p.stage(id===61?"open":"blocked_offer");
    assert.equal(await p.page.evaluate(()=>window.accepts),id===61?1:0);
    assert.deepEqual(await counts(db),[id===61?1:0,0,0,0,0,0,0]);await p.close();
  });
  await isolated(63,async db=>{
    await paid(db,clock);
    const p=await newPage(db,"ar-EG",320,false,clock,"resume",true);
    await p.ready("active");const button=p.button("افتح الدرس التجريبي");
    await button.click();const content=p.page.getByTestId("example-content");await content.waitFor();
    await p.page.evaluate(()=>{
      const read=window.monthLesson;
      window.monthLesson=async()=>{
        const data=await read();
        await new Promise(resolve=>{window.finishRead=resolve});
        return data;
      };
    });
    await p.page.clock.runFor(61000);
    await p.page.waitForFunction(()=>!!window.finishRead);
    await button.click();await content.waitFor({state:"detached"});
    await p.page.evaluate(async()=>{window.finishRead();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))});
    assert.equal(await content.count(),0);assert.equal(p.actions.filter(a=>a==="lesson").length,2);
    await p.close();
  });
}
const expected=scenario==="all"?Array.from({length:59},(_,i)=>i+5):resumeIds;
console.log("COUNT1322",scenario,"expected",expected.length,"ran",ran.size,"completed",completed.length,"failed",bad.join(",")||"none");
assert.deepEqual([...ran].sort((a,b)=>a-b),expected);
assert.equal(bad.length,0);assert.equal(completed.length,expected.length);
} finally {await browser.close()}
