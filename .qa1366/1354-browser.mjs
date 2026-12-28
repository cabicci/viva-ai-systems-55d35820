// Synthetic pricing only. No app server or account. This module runs inside a network namespace.
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";
import { readFile, lstat } from "node:fs/promises";

const root = fileURLToPath(new URL("../", import.meta.url));
const captureDir = process.env.MONTH1351_DIR || "";
const captures = new Set();
let stage = "setup";
let scene = "boot";
function check(value) {
  if (!value) throw new Error("check");
}

const boundaries = new Set(["@tanstack/react-router","@/lib/locale/use-locale-link-search"]);
async function assets() {
  stage = "css";
  const { build: viteBuild } = await import("vite");
  const { default: tailwindcss } = await import("@tailwindcss/vite");
  const outputs = await viteBuild({
    root, configFile: false, envDir: false, publicDir: false, logLevel: "silent",
    plugins: [tailwindcss()],
    build: {
      write: false, cssCodeSplit: true, assetsInlineLimit: Number.MAX_SAFE_INTEGER,
      rollupOptions: { input: path.join(root, "src/styles.css") },
    },
  });
  const css = [outputs].flat().flatMap((result) => result.output)
    .filter((asset) => asset.type === "asset" && asset.fileName.endsWith(".css"))
    .map((asset) => Buffer.from(asset.source).toString("utf8")).join("\n");
  stage = "compiled-css";
  check(css.length > 0 && !/@import\s|<\/style/i.test(css));
  stage = "bundle";
  const { build: bundle } = createRequire(createRequire(import.meta.url).resolve("vite"))("esbuild");
  stage = "esbuild";
  const result = await bundle({
    absWorkingDir: root, write: false, logLevel: "silent", bundle: true, metafile: true,
    platform: "browser", format: "iife", jsx: "automatic", target: "chrome120",
    tsconfig: path.join(root, "tsconfig.json"),
    stdin: { contents: entry, loader: "tsx", sourcefile: "qa1351.tsx", resolveDir: root },
    define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
    loader: { ".svg": "dataurl", ".png": "dataurl", ".webp": "dataurl", ".jpg": "dataurl",
      ".woff": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
    plugins: [{
      name: "qa1351-boundaries",
      setup(build) {
        build.onLoad({filter:/[\\/]BrandMark\.tsx$/},async ({path:filename})=>{
          const source=await readFile(filename,"utf8");
          const declaration='const LOCKUP_SRC = "/brand/masaarat-logo-lockup.png";';
          check(source.split(declaration).length===2);
          const data=await readFile(path.join(root,"public","brand","masaarat-logo-lockup.png"));
          check(data.length>8 && data.readUInt32BE(0)===0x89504e47);
          const code=source.replace(declaration,
            'const LOCKUP_SRC = "data:image/png;base64,'+data.toString("base64")+'";');
          return {contents:code,loader:"tsx",resolveDir:path.dirname(filename)};
        });
        build.onLoad({filter:/[\\/]site[\\/]LearningLines\.tsx$/},async ({path:filename})=>{
          const source=await readFile(filename,"utf8");
          const images={};
          for(const stem of ["ai","kids","tech","academic"])for(const suffix of [".png","-512.webp","-1024.webp"]){
            const key="/brand/masaarat-"+stem+suffix;
            const data=await readFile(path.join(root,"public",key));
            images[key]="data:image/"+(suffix===".png"?"png":"webp")+";base64,"+data.toString("base64");
          }
          const code=source.replace("src={LINE_LOGOS[line]}","src={embedded[LINE_LOGOS[line]]}")
            .replace('${logo}-512.webp','${embedded[logo+"-512.webp"]}').replace('${logo}-1024.webp','${embedded[logo+"-1024.webp"]}');
          check(code.split("embedded[").length===4);
          return {contents:"const embedded="+JSON.stringify(images)+";\n"+code,loader:"tsx",resolveDir:path.dirname(filename)};
        });
        build.onResolve({ filter: /.*/ }, ({ path: name }) => {
          if (boundaries.has(name)) return { path: "services", namespace: "qa1351" };
        });
        build.onLoad({ filter: /.*/, namespace: "qa1351" }, () => ({
          contents: mocks, resolveDir: root, loader: "tsx",
        }));
      },
    }],
  });
  const inputs = Object.keys(result.metafile.inputs).map((name) =>
    path.isAbsolute(name) ? path.relative(root, name) : name);
  stage = "modules";
  for (const module of ["CustomLearningPath","PricingSelection","RenewalBreakdown","TrackPlanPicker","ChosenOffer","CheckoutStep","PricingController","ResumeOrder","OrderResponse","PurchaseReceipt","AccessDates"]) {
    check(inputs.includes("src/components/commerce/"+module+".tsx"));
  }
  for (const name of ["src/components/site/LearningLines.tsx","src/lib/locale/locale-context.tsx","qa1351:services"]) check(inputs.includes(name));
  check(inputs.some((name)=>name.endsWith("/BrandMark.tsx")));
  check(!inputs.some((name) => /(?:^|\/)(?:supabase|@supabase|resend)\/|\.functions\.tsx?$/.test(name)));
  check(!inputs.some((name) => /\.server\.[jt]sx?$/.test(name)));
  check(result.outputFiles.length === 1);
  let fonts="";
  for(const [style,weight] of [["Regular",400],["Bold",700]]){
    const bytes=await readFile(path.join(root,"src/lib/lesson-visuals/v1/fonts/Tajawal-"+style+".woff2"));
    check(bytes.toString("ascii",0,4)==="wOF2");
    fonts+="@font-face{font-family:Tajawal;font-style:normal;font-weight:"+weight+";src:url(data:font/woff2;base64,"+bytes.toString("base64")+") format('woff2');}";
  }
  return { css:fonts+css, js: result.outputFiles[0].text };
}

const mocks = "export function Link(){throw Error('Unexpected navigation')} export function useLocaleLinkSearch(){throw Error('Unexpected search')}";
import {makeJourney} from "./1354-service.mjs";
let runIndex=0;
const journeys={late:new Set(),failed:new Set()};
const entry=await readFile(new URL("./1351-screen.tsx",import.meta.url),"utf8");
const origin="https://month.invalid/";
async function isolatedPage(context,assets,locale,issues) {
  const dir=locale==="en"?"ltr":"rtl";
  await context.route("**/*",async route=>{
    if(route.request().url()===origin && route.request().isNavigationRequest() && route.request().method()==="GET"){
      return route.fulfill({status:200,contentType:"text/html; charset=utf-8",
        body:'<!doctype html><html lang="'+locale+'" dir="'+dir+'"><head>'+
          '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
          '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:; connect-src \'none\'; form-action \'none\'; base-uri \'none\'">'+
          '<style>'+assets.css+'</style></head><body><div id="root"></div></body></html>'})
    }
    issues.push("request");await route.abort();
  });
  const page=await context.newPage();
  page.on("pageerror",()=>issues.push("page"));page.on("popup",()=>issues.push("popup"));page.on("websocket",()=>issues.push("socket"));
  page.setDefaultTimeout(6500);
  return page;
}
function chooseAgain(current,context,payload,call){
  const declined=current?.status==="busy" && current.canReselect===true &&
    Array.isArray(current.attempts) && current.attempts.length===0;
  check((current?.status==="expired" || declined) && current.context===context && !!context);
  check(typeof payload==="string" && !!payload && payload===current.orderReference);
  check(Array.isArray(current.attempts) && current.attempts.every(a=>
    typeof a?.failed==="boolean" && typeof a.permitId==="string" && a.permitId.length>0));
  return call("choose",payload);
}
let exampleTrack;
async function runScene(browser, assets, locale, width) {
  scene = ["pricing", locale, width].join("-");
  const mobile = width === 320;
  stage = "context";
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    hasTouch: mobile, isMobile: mobile, timezoneId: "Africa/Cairo",
    locale: ({ "ar-EG": "ar-EG", "ar-MSA": "ar-SA", "ar-Gulf": "ar-AE", en: "en-US" })[locale],
    serviceWorkers: "block",
    offline: true, acceptDownloads: false, reducedMotion: "reduce",
  });
  const issues = [];
  try {
    const index=runIndex++;
    const siblings=index%2===0;
    // Every locale sees both paths, with two of each on each viewport.
    const scenario=(index+Number(!mobile))%2===0?"late":"failed";
    stage="family";
    const flow=await makeJourney(index,locale);
    const offers=flow.offers;
    if(locale==="en" && !exampleTrack)exampleTrack=structuredClone(offers.tracks.find(t=>t.id==="a"));
    const names=offers.tracks.find(item=>item.id==="b").beneficiaries.map(x=>x.name);
    check(names.length===2 && names[0]!==names[1]);
    const expected=siblings?[...names]:[names[0],offers.tracks.find(t=>t.id==="a").name];
    let lastQuote, offer, result, confirmations=0, attempts=0, opens=0, waitLate;
    const held=new Promise(resolve=>{waitLate=resolve;});
    let retired, resumed=0, afterSwitch=false, heldCall=false, staleReturned=false;
    let statusEntered=0, statusChecked=0;
    let releaseStatus, heldStatus=false, staleStatus=false, holdStatus=false;
    const delayedStatus=new Promise(resolve=>{releaseStatus=resolve;});
    const started=[];
    let failed=0, allowStart=false, readExpected=null, reads=0, otherReads=0, reloads=0;
    function payment(reply, expectedState) {
      check(reply?.status===expectedState && reply.orderReference===offer.reference);
      check(reply.context===offers.familyContext && !("receipt" in reply));
      check(Array.isArray(reply.attempts) && reply.attempts.length===started.length);
      for(const [i,token] of started.entries()){
        const rows=reply.attempts.filter(row=>row.permitId===token);
        check(rows.length===1 && rows[0].failed===(i<failed));
      }
      if(expectedState==="pay"){
        check(reply.retry===(failed===1) && reply.dueTodayText===offer.dueTodayText);
        check(typeof reply.paymentToken==="string" && reply.paymentToken && !started.includes(reply.paymentToken));
      } else {
        check(!("paymentToken" in reply) && started.length===failed+1);
      }
      check(!("lessons" in reply) && !("items" in reply));
      return reply;
    }
    const page=await isolatedPage(context,assets,locale,issues);
    await page.exposeBinding("monthCall",async ({frame},op,payload)=>{
      try {
        check(frame===page.mainFrame() && frame.url()===origin);
        if(afterSwitch){
          // A different host session has no order. Never pass it to the old service.
          check(op==="status" && payload===undefined);
          otherReads++;
          return {status:"empty"};
        }
        if(op==="status"){
          if(holdStatus) statusEntered++;
          check(payload===undefined && readExpected!==null);
          const expectedState=readExpected;
          readExpected=null;
          const reply=await flow.call("status");
          check(reply.status===expectedState);
          reads++;
          if(expectedState==="empty"){
            check(!confirmations && started.length===0);
            return reply;
          }
          if(expectedState!=="active")payment(reply,expectedState);
          if(holdStatus){
            check(expectedState==="pending" && !heldStatus);
            statusChecked++; heldStatus=true;
            await delayedStatus;
            staleStatus=true;
            return reply;
          }
          result=reply;
          return reply;
        }
        if(op==="choose"){
          check(offer && payload===offer.reference);
          return await chooseAgain(await flow.call("status"),offers.familyContext,payload,flow.call);
        }
        if(op==="start"){
          check(allowStart && confirmations===1 && result?.status==="pay");
          check(payload===result.paymentToken && !started.includes(payload) && started.length===failed);
          allowStart=false;
          started.push(payload);
          result=payment(await flow.call(op,payload),"pending");
          return result;
        }
        if(op==="resume"){
          check(payload==="first" && ++resumed===1);
          const reply=await flow.call(op,payload);
          check(reply.allowed && reply.text==="child-only");
          return reply;
        }
        if(op==="dismiss"){
          check(offer && payload===offer.reference && !retired && !confirmations);
          retired=payload;
          const ack=await flow.call(op,payload);
          check(ack.status==="dismissed");
          return ack;
        }
        if(op==="quote"){
          const answer=await flow.call(op,payload);
          if(answer.status==="ready")lastQuote=answer;
          return answer;
        }
        if(op==="review"){
          check(lastQuote && lastQuote.requestId===payload.requestId);
          offer=await flow.call(op,payload);return offer;
        }
        if(op==="confirm"){
          check(retired && retired!==payload && offer && typeof payload==="string" && payload===offer.reference);
          check(++confirmations===1);
          result=payment(await flow.call(op,payload),"pay");
          return result;
        }
        check(op==="open" && result?.status==="active" && result.lessons.some(l=>l.id===payload));
        attempts++;
        const reply=await flow.call(op,payload);
        check(reply.allowed && ["adult-only","child-only"].includes(reply.text));
        opens++;
        if(attempts===3){heldCall=true;await held;staleReturned=true}
        return reply;
      }catch(err){issues.push("binding-"+op);throw Error("Fixture rejected")}
    });
    async function mount(reload=false) {
      stage=reload?"reload-pending":"isolated-document";
      check(readExpected===null);
      readExpected=reload?"pending":"empty";
      afterSwitch=false;
      const response=reload?await page.reload():await page.goto(origin);
      check(response?.ok() && page.url()===origin);
      if(reload)reloads++;
      await page.evaluate(({fixture,reload})=>{
        if(reload && performance.getEntriesByType("navigation")[0]?.type!=="reload")throw Error("reload");
        window.monthFixture=fixture;window.blocked=0;
        const call=window.monthCall;
        window.readReplies=0;window.statusReplies=0;window.otherReplies=0;
        window.monthCall=async(...params)=>{
          if(params[0]==="status" && window.tapWitness) window.tapWitness.entered++;
          const other=window.monthFixture.offers.familyContext==="next";
          const value=await call(...params);
          if(params[0]==="open")window.readReplies++;
          if(params[0]==="status"){
            if(other)window.otherReplies++;
            else window.statusReplies++;
          }
          return value;
        };
        // Catch transient restoration of the pay control or access while reloading.
        window.protectPending=reload;
        window.allowReceipt=false;
        window.leaks=0;
        new MutationObserver(()=>{
          if(!window.allowReceipt && document.querySelector('[data-testid="purchase-receipt"]'))window.leaks++;
          if(window.protectPending && document.querySelector(
            '[data-testid="payment-stage"][data-status="pay"],[data-testid="payment-total"],'+
            '[data-testid="access-result"],[data-testid="open-lesson"],[role="dialog"]'
          ))window.leaks++;
        }).observe(document.getElementById("root"),{childList:true,subtree:true,attributes:true});
        document.addEventListener("error",e=>{
          if(e.target instanceof HTMLImageElement)window.blocked++;
        },true);
        window.probes=0;
        document.addEventListener("securitypolicyviolation",e=>{
          if(e.blockedURI==="eval" && e.effectiveDirective==="script-src" && window.probes===0)window.probes++;
          else window.blocked++;
        });
        if(!window.isSecureContext || !window.crypto?.randomUUID || "simulate" in window)throw Error("origin");
      },{fixture:{locale,offers},reload});
      stage=reload?"reload-status":"mount";
      await page.addScriptTag({content:assets.js});
      await page.waitForFunction(()=>window.statusReplies===1);
      await page.getByTestId("order-loading").waitFor({state:"detached"});
      check(readExpected===null && !issues.length);
    }
    await mount();
    const act=async locator=>mobile?locator.tap():locator.click();
    const snap=async kind=>{
      stage="capture-"+kind;
      await page.evaluate(async()=>{
        await document.fonts.ready;
        await Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished.catch(()=>{})));
        window.scrollTo(0,0)
      });
      check(await page.evaluate(async()=>{
        let timer;
        const images=Array.from(document.images);
        try {
          return await Promise.race([
            Promise.all(images.map(img=>img.decode())).then(()=>
              images.every(img=>img.complete && img.naturalWidth>0 && img.naturalHeight>0) &&
              document.documentElement.scrollWidth<=innerWidth+1 && !window.blocked),
            new Promise(resolve=>{timer=setTimeout(()=>resolve(false),5000);})
          ]);
        } finally {
          clearTimeout(timer);
        }
      }));
      const file=[kind,locale,width].join("-")+".png";
      check(!captures.has(file));captures.add(file);
      await page.screenshot({path:path.join(captureDir,file),fullPage:kind!=="review",animations:"disabled"});
    };
    async function switchFamily(){
      afterSwitch=true;
      await page.evaluate(names=>{
        const current=window.monthFixture;
        window.monthFixture={...current,offers:{...current.offers,version:"next",familyContext:"next",tracks:[]}};
        window.dispatchEvent(new Event("month-context-change"));
        const inspect=()=>{
          const text=document.body.innerText;
          const old=document.querySelector(
            '[data-testid="payment-stage"],[data-testid="payment-total"],[data-testid="access-result"],'+
            '[data-testid="purchase-receipt"],[data-testid="open-lesson"],[data-testid="lesson-result"],[role="dialog"]'
          );
          if(old || names.some(n=>text.includes(n)) || /child-only|adult-only/.test(text))window.leaks++;
        };
        inspect();
        new MutationObserver(inspect).observe(document.getElementById("root"),{
          childList:true,subtree:true,attributes:true,characterData:true
        });
      },names);
      await page.waitForFunction(()=>window.otherReplies===1);
      await page.getByTestId("order-loading").waitFor({state:"detached"});
      check(await page.evaluate(()=>!window.leaks && !window.blocked));
    }
    const rendered=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    const checks=page.locator('main li > label input[type=checkbox][aria-labelledby]');
    const kids=page.locator("main fieldset input[type=checkbox]");
    stage="choose-month";
    await checks.first().waitFor({state:"visible"});
    check(await checks.count()===2);
    const ready=page.locator("aside button:enabled");
    stage="existing-access";
    await act(page.locator("main li > button[aria-labelledby]"));
    const resumedText=page.locator('[data-testid="lesson-result"][data-status="allowed"]');
    await resumedText.waitFor();
    check(resumed===1 && (await resumedText.innerText()).includes("child-only"));
    await act(checks.nth(1));
    stage="child";
    await act(kids.first());
    await ready.waitFor();
    stage="reconsider";
    await act(ready);
    const before=page.getByRole("dialog");
    const back=before.getByRole("button",{name:/ارجع لاختياراتك|العودة إلى اختياراتك|Back to your choices/}).filter({hasNot:page.locator("svg")});
    await back.first().waitFor({state:"visible"});
    check(offer.status==="review" && offer.items.length===1);
    await act(back.first());
    await before.waitFor({state:"detached"});
    check(retired===offer.reference);
    stage="change-person";
    await act(siblings?kids.nth(1):checks.first());
    await ready.waitFor();
    stage="price";
    check(!issues.length && lastQuote?.choice.period==="month" && lastQuote.choice.tracks.length===2);
    const pairs=lastQuote.choice.tracks.map(t=>t.id+":"+(t.beneficiaryId||""));
    check(new Set(pairs).size===2 && pairs.filter(p=>p.startsWith("b:")).length===(siblings?2:1));
    const aside=await page.locator("aside").innerText();
    check(aside.includes(lastQuote.dueNowText));
    const selected=await page.locator("aside > div:first-child > ul > li").allInnerTexts();
    check(selected.length===2 && expected.every(n=>selected.filter(s=>s.includes(n)).length===1));
    check(lastQuote.dueNowText.startsWith(siblings?"600 ":"400 "));
    await snap("selection");
    stage="review";
    await act(ready);
    const modal=page.getByRole("dialog");
    const confirm=modal.locator('button[aria-disabled="false"]');
    await confirm.waitFor({state:"visible"});
    const summary=await modal.innerText();
    check(offer?.status==="review" && lastQuote.dueNowText===offer.dueTodayText && summary.includes(offer.dueTodayText));
    check(expected.every(n=>summary.includes(n)) && offer.items.length===2 && new Set(offer.items.map(i=>i.id)).size===2);
    check(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await snap("review");
    const access=page.getByTestId("access-result");
    const paymentStage=page.getByTestId("payment-stage");
    const pay=page.locator('[data-testid="payment-stage"][data-status="pay"]');
    const pending=page.locator('[data-testid="payment-stage"][data-status="pending"]');
    const total=page.getByTestId("payment-total");
    const receipt=page.getByTestId("purchase-receipt");
    async function beforeAccess(){
      check(confirmations===1 && !opens && !issues.length && !await modal.count());
      check(!await access.count() && !await page.getByTestId("open-lesson").count() && !await receipt.count());
      check(!await page.getByTestId("lesson-result").count() && !await checks.count());
      check(await page.evaluate(()=>!window.leaks && !window.blocked));
    }
    async function waitPending(){
      await pending.locator("button:enabled").waitFor({state:"visible"});
      check(await paymentStage.count()===1 && await paymentStage.locator("button").count()===1);
      check(!await pay.count() && !await total.count() && result.status==="pending");
      check(started.length===failed+1 && !allowStart);
      await beforeAccess();
    }
    async function payOnce(){
      stage=failed?"retry-offer":"accepted-no-access";
      await pay.locator("button:enabled").waitFor({state:"visible"});
      check(await paymentStage.count()===1 && await paymentStage.locator("button").count()===1);
      check(result.status==="pay" && started.length===failed && !allowStart);
      check((await total.innerText()).includes(offer.dueTodayText));
      await beforeAccess();
      await snap(failed?"retry":"pay");
      stage=failed?"retry-payment":"first-payment";
      allowStart=true;
      await act(pay.locator("button"));
      await waitPending();
    }
    async function checkStatus(expectedState){
      check(readExpected===null && result.status==="pending");
      const previous=reads;
      readExpected=expectedState;
      const refresh=pending.locator("button");
      if(holdStatus){
        statusEntered=0;
        statusChecked=0;
        check(await refresh.evaluate(async button=>{
          button.scrollIntoView({behavior:"instant",block:"center",inline:"center"});
          const measure=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(button.getBoundingClientRect())));
          const prev=await measure(),box=await measure();
          const vp=window.visualViewport;
          const left=vp?.offsetLeft??0,top=vp?.offsetTop??0;
          if(!button.isConnected || button.disabled || button.getAttribute("aria-disabled")==="true" ||
             !["left","top","width","height"].every(k=>prev[k]===box[k]) ||
             box.width<=0 || box.height<=0 || box.left<left || box.top<top ||
             box.right>left+(vp?.width??innerWidth) || box.bottom>top+(vp?.height??innerHeight) ||
             !button.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)))return false;
          const witness=window.tapWitness={pointerup:0,pointercancel:0,click:0,detail:-1,entered:0};
          for(const name of ["pointerup","pointercancel","click"]){
            document.addEventListener(name,e=>{
              if(!e.composedPath().includes(button))return;
              witness[name]++;
              if(name==="click")witness.detail=e.detail;
            },true);
          }
          return true;
        }));
      }
      if(holdStatus){
        let w;
        try {
          await act(refresh);
          for(let tick=0;tick<160 && !heldStatus && !issues.length;tick++)await page.waitForTimeout(25);
        } finally {
          w=await page.evaluate(()=>window.tapWitness);
          console.log("STATUS_WITNESS",index,w.pointerup,w.pointercancel,w.click,w.detail,w.entered,
            statusEntered,statusChecked,reads-previous,Number(readExpected===null),
            Number(heldStatus),Number(staleStatus),issues.length);
        }
        check(heldStatus && !staleStatus);
        check(w.pointerup===1 && w.pointercancel===0 && w.click===1 && w.entered===1 &&
          statusEntered===1 && statusChecked===1);
      } else {
        await act(refresh);
        await (expectedState==="pay"?pay:access).waitFor({state:"visible"});
      }
      check(reads===previous+1 && readExpected===null);
    }
    stage="confirm";
    await act(confirm);
    await modal.waitFor({state:"detached"});
    await payOnce();
    // The first reload keeps the original host session and pending attempt.
    await mount(true);
    await waitPending();
    check(reads===2 && started.length===1);
    await snap("pending");
    stage="switch-while-pending";
    holdStatus=true;
    await checkStatus("pending");
    await switchFamily();
    releaseStatus();
    await page.waitForFunction(()=>window.statusReplies===2);
    await rendered();
    check(staleStatus && otherReads===1 && !await paymentStage.count());
    await beforeAccess();
    holdStatus=false;
    // Reopen the original host session. No new acceptance or start is permitted.
    await mount(true);
    await waitPending();
    check(reads===4 && started.length===1);
    stage="notice-"+scenario;
    check(await flow.simulate(scenario)===(scenario==="failed"?"pay":"active"));
    await waitPending();
    check(await page.evaluate(()=>{
      window.protectPending=false;
      return !window.leaks;
    }));
    if(scenario==="failed"){
      failed++;
      stage="read-failure";
      await checkStatus("pay");
      await payOnce();
      check(started.length===2 && started[0]!==started[1]);
      stage="notice-paid";
      check(await flow.simulate("paid")==="active");
      await waitPending();
    }
    stage="read-activation";
    await page.evaluate(()=>{window.allowReceipt=true;});
    await checkStatus("active");
    check(!await paymentStage.count() && !await total.count());
    check(confirmations===1 && result?.status==="active" && result.items.length===2 && result.lessons.length===2);
    stage="receipt";
    await receipt.waitFor({state:"visible"});
    check(result.orderReference===offer.reference && result.context===offers.familyContext);
    const reference=result.receipt?.publicReference;
    const receiptText=await receipt.innerText();
    check(/^MS-[0-9]{6}$/.test(reference) && receiptText.includes(reference));
    check(result.receipt.confirmed===true && result.receipt.kind==="paid");
    const paidOn=new Intl.DateTimeFormat(locale==="en"?"en-GB":"ar-EG",{
      timeZone:"Africa/Cairo",day:"numeric",month:"long",year:"numeric"
    }).format(new Date("2027-01-10T12:00:00+02:00"));
    check(result.receipt.totalText===offer.dueTodayText && receiptText.includes(offer.dueTodayText));
    check(result.receipt.dateText===paidOn && receiptText.includes(paidOn));
    // Match the accepted line order. Neither the payer nor a sibling is assumed to come first.
    const receiptRows=receipt.locator("ul > li");
    const recorded=result.receipt.items;
    check(recorded.length===offer.items.length && await receiptRows.count()===recorded.length);
    for(const [i,item] of recorded.entries()){
      const accepted=offer.items[i];
      check(item.id===accepted.id && item.name===accepted.name &&
        item.beneficiaryName===accepted.beneficiaryName);
      const track=offers.tracks.find(t=>t.name===accepted.name);
      check(track && item.line===track.line && item.id===result.items[i].id);
      const labels=await receiptRows.nth(i).locator("p > bdi").allInnerTexts();
      check(labels.length===(accepted.beneficiaryName?2:1));
      check(labels[0].trim()===accepted.name);
      if(accepted.beneficiaryName)check(labels[1].trim()===accepted.beneficiaryName);
    }
    stage="access";
    const dates=await access.innerText();
    check(expected.every(n=>dates.includes(n)) && result.items.every(i=>i.status==="temporary" && dates.includes(i.startText) && dates.includes(i.endText)));
    check(new Set(result.items.map(i=>i.id)).size===2 && new Set(result.items.map(i=>i.endText)).size===2);
    await snap("access");
    stage="read";
    const buttons=page.getByTestId("open-lesson");
    check(await buttons.count()===2);
    for(const item of result.lessons){
      const before=opens;
      await act(page.getByRole("button",{name:item.label,exact:true}));
      for(let tick=0;tick<120 && before===opens;tick++)await page.waitForTimeout(25);
      check(opens===before+1);
      const body=page.locator('[data-testid="lesson-result"][data-status="allowed"]');
      await body.waitFor();
      check((await body.innerText()).includes(item.id==="self"?"adult-only":"child-only"));
    }
    stage="switch-context";
    await act(buttons.first());
    for(let tick=0;tick<120 && !heldCall;tick++)await page.waitForTimeout(25);
    check(heldCall);
    await switchFamily();
    waitLate();
    await page.waitForFunction(()=>window.readReplies===3);
    await rendered();
    check(staleReturned && !(await access.count()) && !(await page.getByTestId("lesson-result").count()));
    check(otherReads===2 && !await receipt.count() && await page.evaluate(()=>!window.leaks));
    const after=await page.locator("body").innerText();
    check(!names.some(n=>after.includes(n)) && !/child-only|adult-only/.test(after) && !after.includes(reference));
    stage="verify";
    await flow.verify();
    check(!issues.length && await page.evaluate(()=>!window.blocked));
    check(reloads===2 && reads===5+failed && started.length===1+failed && !allowStart);
    check(failed===Number(scenario==="failed") && !journeys[scenario].has(locale));
    journeys[scenario].add(locale);
    console.log("PAYMENT_VERIFIED",index,scenario,started.length,reloads,reads,staleStatus);
    console.log("DISMISS_RESUME_VERIFIED",index,resumed,Boolean(retired),staleReturned);
    console.log("MONTH_VERIFIED",index,locale,width,siblings?"siblings":"parent-child",confirmations,opens);
  } finally {
    await context.close();
  }
  console.log("PASS1351-BROWSER " + scene);
}
// A separate static host exercises the expired-order control, not settlement.
// The real service transition is checked separately by verifyExpiredChoice().
async function verifyExpiredButton(browser,assets,settled=false){
  scene="expired-choice-button";
  stage="expired-order";
  check(exampleTrack?.line==="ai" && !exampleTrack.hasAccess);
  const context=await browser.newContext({
    viewport:{width:1280,height:900},timezoneId:"Africa/Cairo",locale:"en-US",
    serviceWorkers:"block",offline:true,acceptDownloads:false,reducedMotion:"reduce",
  });
  const issues=[];
  try {
    const page=await isolatedPage(context,assets,"en",issues);
    const fixture={locale:"en",offers:{
      version:"expired-button",familyContext:"expired-family",tracksUpdating:false,
      tracks:[exampleTrack],courses:[],assistantOptions:[],assistantWallets:[],
    }};
    const expired={status:"expired",orderReference:"expired-review",
      context:fixture.offers.familyContext,attempts:settled?[{permitId:"reviewed",failed:false}]:[]};
    let reads=0,choices=0,armed=false;
    await page.exposeBinding("monthCall",async ({frame},op,payload)=>{
      try {
        check(frame===page.mainFrame() && frame.url()===origin);
        if(op==="status"){
          check(++reads===1 && payload===undefined);
          return expired;
        }
        check(op==="choose" && armed && reads===1);
        return await chooseAgain(expired,fixture.offers.familyContext,payload,(action,reference)=>{
          check(action==="choose" && reference===expired.orderReference && ++choices===1);
          armed=false;
          return {status:"empty"};
        });
      }catch{
        issues.push("expired-binding");
        throw Error("Fixture rejected");
      }
    });
    await page.goto(origin);
    await page.evaluate(fixture=>{window.monthFixture=fixture;},fixture);
    await page.addScriptTag({content:assets.js});
    const panel=page.locator('[data-testid="payment-stage"][data-status="expired"]');
    const button=panel.locator("button:enabled");
    const picker=page.locator('main li > label input[type=checkbox][aria-labelledby]');
    const forbidden=page.locator(
      '[data-testid="payment-total"],[data-testid="access-result"],[data-testid="open-lesson"],'+
      '[data-testid="purchase-receipt"],[role="dialog"]'
    );
    await button.waitFor({state:"visible"});
    check(reads===1 && choices===0 && !await picker.count() && !await forbidden.count());
    stage="expired-choose";
    armed=true;
    await button.click();
    await picker.waitFor({state:"visible"});
    check(await picker.isEnabled());
    check(!await page.getByTestId("payment-stage").count() && !await forbidden.count());
    check(choices===1 && !armed && reads===1 && !issues.length);
  } finally {
    await context.close();
  }
  console.log(settled?"SETTLED_CHOICE_BUTTON_OK":"EXPIRED_CHOICE_BUTTON_OK");
}
// This screen uses an actual declined draft from the service. No response
// is synthesized here; the test can abandon only that one rejected quote.
async function verifyBusyChoice(browser,assets,{call,reference,offers,locale}) {
  scene="declined-family-choice";
  stage="restore-declined";
  const context=await browser.newContext({
    viewport:{width:320,height:900},locale:"ar-EG",timezoneId:"Africa/Cairo",
    hasTouch:true,isMobile:true,serviceWorkers:"block",offline:true,
    acceptDownloads:false,reducedMotion:"reduce",
  });
  const issues=[];
  try {
    const page=await isolatedPage(context,assets,locale,issues);
    let result,reads=0,choices=0,armed=false;
    await page.exposeBinding("monthCall",async ({frame},op,payload)=>{
      try {
        check(frame===page.mainFrame() && frame.url()===origin);
        if(op==="status"){
          check(++reads===1 && payload===undefined);
          const restored=await call("status");
          check(restored.status==="busy" && restored.canReselect===true &&
            restored.orderReference===reference && restored.attempts.length===0);
          return restored;
        }
        if(op==="quote" && result?.status==="empty")return await call("quote",payload);
        check(op==="choose" && payload===reference && armed && reads===1 && ++choices===1);
        armed=false;
        result=await chooseAgain(await call("status"),offers.familyContext,payload,call);
        return result;
      }catch{
        issues.push("busy-binding");
        throw Error("Fixture rejected");
      }
    });
    await page.goto(origin);
    await page.evaluate(fixture=>{window.monthFixture=fixture;},{locale,offers});
    await page.addScriptTag({content:assets.js});
    const section=page.locator('[data-testid="payment-stage"][data-status="busy"]');
    const back=section.getByTestId("reselect-plan");
    await back.waitFor({state:"visible"});
    check(await back.isEnabled() && !await page.getByTestId("payment-total").count());
    check(await section.locator("button").count()===1 && reads===1 && !choices);
    stage="reselect-unblocked-plan";
    armed=true;
    await back.tap();
    await page.locator('main li > label input[type=checkbox][aria-labelledby]').first().waitFor({state:"visible"});
    check(result?.status==="empty" && !await page.getByTestId("payment-stage").count());
    check(!armed && choices===1 && reads===1 && !issues.length);
    console.log("BUSY_CHOICE_BUTTON_OK");
    return result;
  } finally {
    await context.close();
  }
}
async function verifyRefundedChoice(browser,assets,{call,reference,offers,locale,expected}) {
  scene="refunded-choice";
  stage="restore-refunded";
  const context=await browser.newContext({
    viewport:{width:320,height:900},locale:"ar-EG",timezoneId:"Africa/Cairo",
    hasTouch:true,isMobile:true,serviceWorkers:"block",offline:true,
    acceptDownloads:false,reducedMotion:"reduce",
  });
  const issues=[];
  try {
    const page=await isolatedPage(context,assets,locale,issues);
    let result,reads=0,choices=0,armed=false;
    await page.exposeBinding("monthCall",async ({frame},op,payload)=>{
      try {
        check(frame===page.mainFrame() && frame.url()===origin);
        if(op==="status"){
          check(++reads===1 && payload===undefined);
          const restored=await call("status");
          check(restored.status==="refunded" && restored.publicReference===expected &&
            restored.orderReference===reference && restored.attempts.length===1);
          return restored;
        }
        if(op==="quote" && result?.status==="empty")return await call("quote",payload);
        check(op==="choose" && payload===reference && armed && reads===1 && ++choices===1);
        armed=false;
        result=await call("choose",payload);
        return result;
      }catch{
        issues.push("refunded-binding");
        throw Error("Fixture rejected");
      }
    });
    await page.goto(origin);
    await page.evaluate(fixture=>{window.monthFixture=fixture;},{locale,offers});
    await page.addScriptTag({content:assets.js});
    const section=page.locator('[data-testid="payment-stage"][data-status="refunded"]');
    const back=section.getByTestId("reselect-plan");
    await back.waitFor({state:"visible"});
    check(await back.isEnabled() && !await page.getByTestId("payment-total").count());
    check(await section.locator("button").count()===1 && reads===1 && !choices);
    check((await section.innerText()).includes(expected));
    check((await section.innerText()).includes("اتردّ"));
    check(await page.locator('main button').count()===1);
    stage="reselect-refunded";
    armed=true;
    await back.tap();
    await page.locator('main li > label input[type=checkbox][aria-labelledby]').first().waitFor({state:"visible"});
    check(result?.status==="empty" && !await page.getByTestId("payment-stage").count());
    check(!armed && choices===1 && reads===1 && !issues.length);
    console.log("REFUNDED_CHOICE_BUTTON_OK");
    return result;
  } finally {
    await context.close();
  }
}
function diagnose(err) {
  const stack = String(err?.stack ?? "");
  const lines = [...stack.matchAll(/1354-browser\.mjs:(\d+):/g)].slice(0, 3).map((m) => m[1]);
  const kind = ["strict mode violation", "Timeout", "Target closed", "No usable sandbox",
    "Failed to launch", "Permission denied", "Cannot find", "Could not resolve", "syntax error"]
    .find((value) => stack.includes(value)) ?? "condition";
  console.error("DIAG1351 " + scene + " " + stage + " " + kind + " " + lines.join("/"));
}
async function main() {
  check(process.env.GITHUB_ACTIONS === "true" && path.isAbsolute(process.env.MONTH1351_BROWSER || ""));
  check(path.isAbsolute(captureDir) && captureDir !== path.parse(captureDir).root);
  const target = await lstat(captureDir);
  check(target.isDirectory() && !target.isSymbolicLink());
  const built = await assets();
  stage = "chrome";
  const { chromium } = await import("playwright");
  stage = "launch";
  const browser = await chromium.launch({
    chromiumSandbox: true, headless: true, executablePath: process.env.MONTH1351_BROWSER,
  });
  const passed = new Set();
  try {
    for (const width of [320, 1280]) {
      for (const locale of ["ar-EG", "ar-MSA", "ar-Gulf", "en"]) {
        try {
          await runScene(browser, built, locale, width);
          passed.add(scene);
        } catch (err) {
          diagnose(err);
          console.error("FAIL1351-BROWSER " + scene + " " + stage);
        }
      }
    }
    if(passed.size===8 && captures.size===44){
      await verifyExpiredButton(browser,built);
      await verifyExpiredButton(browser,built,true);
      stage="expired-choice";
      const service=await import("./1354-service.mjs");
      await service.verifyExpiredChoice();
      console.log("EXPIRED_CHOICE_OK");
      stage="old-review-new-lesson";
      await service.verifyReviewAfterReplacement();
      stage="declined-draft";
      await service.verifyDeclinedDrafts(x=>verifyBusyChoice(browser,built,x));
      stage="returned-after-activation";
      await service.verifyReturnedChoice(x=>verifyRefundedChoice(browser,built,x));
    }
  } finally {
    stage = "close";
    await browser.close();
  }
  if (passed.size !== 8 || captures.size !== 44 || journeys.late.size !== 4 || journeys.failed.size !== 4) {
    process.exitCode = 1;
    return;
  }
  console.log("MONTH1351-BROWSER-OK");
}

main().catch((err) => {
  diagnose(err);
  console.error("FAIL1351-BROWSER " + stage);
  process.exitCode = 1;
});
