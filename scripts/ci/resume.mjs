import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { writeFileSync, readFileSync } from "node:fs";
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
const phase=process.argv[2];
const plan={choose:"missing",accepted:"pending_estimate",started:"continue",waiting:"wait",paid:"paid",other:"missing",readError:"blocked",ambiguous:"review"};
assert(Object.hasOwn(plan,phase));
if(phase==="choose"){
writeFileSync("scripts/ci/entry211.ts",'export {makeConnectedMonth} from "../../src/lib/commerce/connected-month";export {recoverMonth} from "../../src/lib/commerce/resume-month";',{flag:"wx"});
await build({configFile:false,envFile:false,publicDir:false,mode:"production",build:{
  ssr:resolve("scripts/ci/entry211.ts"),target:"node22",outDir:driver,emptyOutDir:false,
  rollupOptions:{output:{entryFileNames:"server.mjs",format:"es",inlineDynamicImports:true}}
}});
}
const {makeConnectedMonth,recoverMonth}=await import(pathToFileURL(resolve(driver,"server.mjs")).href);
assert.equal(typeof makeConnectedMonth,"function");
assert.equal(typeof recoverMonth,"function");
const begin=Date.parse("2027-01-31T00:30:00+02:00");
const end=Date.parse("2027-02-28T00:30:00+02:00");
const init=async db=>{
  for(const file of ["schema","settlement","read","renewal","interlock","dispatch","invitation"])
    await db.unsafe(readFileSync("tests/fixtures/journey-"+file+".sql","utf8"));
  await db.unsafe("insert into lab.terms(product_id,plan,market,term,revision,currency,amount) values ('pro','pro','EG','month',7,'EGP',10000); insert into lab.plan_lessons values ('pro','intro');");
};
const browser=await chromium.launch({chromiumSandbox:true,executablePath:"/opt/google/chrome/chrome",headless:true,args:["--enable-automation"]});

try {
  const cdp=await browser.newBrowserCDPSession();
  const cmd=await cdp.send("Browser.getBrowserCommandLine");
  assert(!cmd.arguments.some(x=>x==="--no-sandbox"||x.startsWith("--disable-setuid-sandbox")));

    const width=320, locale="ar-EG",en=false;
    const db=postgres("postgres://postgres@127.0.0.1:55432/journey_test",{max:1,connect_timeout:5,connection:{timezone:"UTC",statement_timeout:9000}});
    const ctx=await browser.newContext({viewport:{width,height:850},locale,timezoneId:"UTC",serviceWorkers:"block",isMobile:true,hasTouch:true});
    try {
      if(phase==="choose") await init(db);
      if(phase==="accepted"){
        const edited=await db.unsafe("update lab.terms set amount=12000,revision=8 where plan='pro' and amount=10000 returning amount");
        assert.equal(edited.length,1);
      }
      if(phase==="ambiguous"){
        await db.unsafe("insert into lab.quotes(product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,expires_at_ms,original_minor,issued_at_ms) select product_id,plan,market,term,revision,currency,amount,'second-offer',buyer,student,expires_at_ms,original_minor,issued_at_ms from lab.quotes;");
        await db.unsafe("insert into lab.orders(product_id,plan,market,term,revision,currency,amount,quote_id,buyer,student,expires_at_ms,original_minor,issued_at_ms,accepted_at_ms,retry_until_ms,previous_paid_id) select product_id,plan,market,term,revision,currency,amount,'second-offer',buyer,student,expires_at_ms,original_minor,issued_at_ms,accepted_at_ms,retry_until_ms,order_id from lab.orders where paid_at is not null");
      }
      const allRows=async()=>{
        const tables=await db.unsafe("select tablename from pg_tables where schemaname='lab' order by tablename");
        assert(tables.length>=9);
        const out={};
        for(const {tablename:t} of tables){
          assert(/^[a-z_]+$/.test(t));
          out[t]=(await db.unsafe("select to_jsonb(t)::text as item from lab."+t+" t order by 1")).map(r=>r.item);
        }
        return out;
      };
      const original=await allRows();
      if(phase==="ambiguous")assert.equal(original.orders.length,2);
      const session=Object.freeze({accountId:phase==="other"?"other-211":"student-211",adult:true});
      const clock=()=>begin;
      let faultCount=0;
      const unavailable=()=>{faultCount++;throw Error("SIMULATED_READ_FAILURE")};
      const connection=phase==="readError"?new Proxy(db,{get:unavailable,apply:unavailable}):db;
      const result=await recoverMonth(connection,session,clock);
      assert.equal(result.kind==="found"?result.phase:result.kind,plan[phase]);
      if(result.kind==="found"){
        const savedOrder=JSON.parse(original.orders[0]);
        assert.equal(savedOrder.order_id,result.orderId);
        assert.equal(savedOrder.quote_id,result.quoteId);
        assert.equal(result.amountMinor,10000);
      } else assert.deepEqual(Object.keys(result),["kind"]);
      assert.deepEqual(await allRows(),original);
      const blocked=["other","readError"].includes(phase);
      let svc;
      try {svc=await makeConnectedMonth(connection,clock,session,phase==="choose"?"start":"resume")}
      catch(e){if(!blocked)throw e}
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
            if(!svc)throw Error("NO_ORDER");
            if(action==="accept") assert.equal(args[0],shownReview);
            let out=await (action==="confirm"||action==="repeat"?svc.simulation(action):svc.student(action,...args));
            if(action==="continue" && out.stage==="open") out=await svc.simulation("signal");
            assert(out&&typeof out==="object");
            if(phase==="ambiguous"){
              assert.deepEqual(Object.keys(out).sort(),["stage","review","priorUntilMs","asOfMs","accessUntilMs","canReplay","canReset","needsConsent","invitePending","replacementReason",...(action==="lesson"?["lesson"]:[])].sort());
              assert(["view","lesson"].includes(action));
              assert.equal(out.stage,"blocked_offer");
              assert.equal(out.canReset,false);assert.equal(out.canReplay,false);assert.equal(out.accessUntilMs,end);
              assert.equal(out.priorUntilMs,end);assert.equal(out.review,null);
              audit.push(action);return out;
            }
            assert.deepEqual(Object.keys(out).sort(),["stage","asOfMs","accessUntilMs","canReplay","canReset","needsConsent","invitePending","isReplacement","basis","originalMinor","discountMinor","pricing","invitation","review","renewal","notice","priorUntilMs","amountMinor","currency","plan","market","interval","startsAtMs","endsAtMs","repeated",...(action==="lesson"?["lesson"]:[])].sort());
            assert.equal(out.originalMinor,10000);assert.equal(out.discountMinor,0);assert.equal(out.pricing,"regular");assert.equal(out.invitation,false);
            if(out.stage==="choose"){assert.equal(typeof out.review,"string");shownReview=out.review}
            assert.equal(out.amountMinor,10000);assert.equal(out.currency,"EGP");assert.equal(out.plan,"pro");
            assert.equal(out.market,"EG");assert.equal(out.interval,"month");
            if(out.startsAtMs===null){
              assert.equal(out.endsAtMs,null);
              assert(["open","wait"].includes(out.stage));
            }else{assert.equal(out.startsAtMs,begin);assert.equal(out.endsAtMs,end)}
            assert.equal(out.repeated,action==="repeat"||audit.includes("repeat"));
            if(action==="lesson") assert(out.lesson&&out.stage==="active");
            audit.push(action);
            return out;
          });
          queue=run.then(()=>{},()=>{});
          return run.catch(()=>{throw Error("UNAVAILABLE")});
        });
      }
      const button=name=>page.getByRole("button",{name,exact:true});
      const label=(ar,english)=>en?english:ar;
      const stage=async s=>{
        
        await page.locator('[data-testid="month-card"][data-stage="'+s+'"]').waitFor();
        assert.equal(await page.locator('[role="alert"]').count(),0);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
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

      await page.goto(url);
      if(blocked){
        await page.getByRole("alert").waitFor();
        assert.equal(await page.getByTestId("month-card").count(),0);
        assert(!/100 جنيه|120 جنيه|الدفع اتأكد/.test(await page.locator("body").innerText()));
        assert.equal(audit.length,0);
        if(phase==="readError")assert(faultCount>=2);
        await checkClosed();
        await forbidden("wrong");
        await checkClosed();
        assert.deepEqual(await allRows(),original);
      }else if(phase==="ambiguous"){
        await stage("blocked_offer");
        await page.getByText("العرض مش متاح دلوقتي.",{exact:true}).waitFor();
        assert.equal(await page.getByTestId("net").count(),0);
        assert.equal(await button("اعرض السعر العادي").count(),0);
        await button(openName).click();await page.getByTestId("example-content").waitFor();
        assert.deepEqual(audit,["view","lesson"]);assert.deepEqual(await allRows(),original);
      }else{
        const expected={choose:"choose",accepted:"open",started:"open",waiting:"wait",paid:"active"}[phase];
        await stage(expected);
        await page.getByText("100 جنيه لشهر واحد",{exact:true}).waitFor();
        assert.deepEqual(audit,["view"]);
        if(phase!=="choose")assert.deepEqual(await allRows(),original);
        if(phase!=="paid"){await checkClosed();await forbidden("early");if(phase!=="choose")assert.deepEqual(await allRows(),original)}
        if(phase==="choose"){
          await button("اختار الشهر").click();
          await page.getByRole("dialog").waitFor();
          await button("موافق، ادفع 100 جنيه تجريبيًا").click();
          await stage("open");await state([1,1,0,0,0,0]);
        }
        if(phase==="accepted"){
          await state([1,1,0,0,0,0]);assert.equal((await svc.student("continue")).stage,"open");
          await state([1,1,1,0,0,0]);
        }
        if(phase==="started"){
          await state([1,1,1,0,0,0]);await button("كمّل نفس عملية الدفع").click();
          await stage("wait");await state([1,1,1,1,0,0]);
        }
        if(phase==="waiting"){
          assert.equal(await button("كمّل نفس عملية الدفع").count(),0);
          await state([1,1,1,1,0,0]);
          await button("مثّل اكتمال التحقق وفتح الدروس").click();
          await stage("active");await proof();
        }
        if(phase==="paid"){
          await proof();await button(openName).click();
          const card=page.getByTestId("example-content");await card.waitFor();
          assert((await card.innerText()).includes(titles[0]));
          assert.deepEqual(await allRows(),original);
        }
      }
      assert.deepEqual(unexpected,[]);
      console.log("RECOVER211 "+phase+" "+plan[phase]+" verified pid="+process.pid+" external=0");
    }finally{await ctx.close();await db.end({timeout:2})}
}finally{await browser.close()}
