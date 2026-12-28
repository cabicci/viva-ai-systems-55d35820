// Synthetic pricing only. No app server or account. This module runs inside a network namespace.
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";
import { writeFile, readFile, lstat } from "node:fs/promises";

const root = fileURLToPath(new URL("../", import.meta.url));
const captureDir = process.env.MONTH1347_DIR || "";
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
    stdin: { contents: entry, loader: "tsx", sourcefile: "qa1347.tsx", resolveDir: root },
    define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
    loader: { ".svg": "dataurl", ".png": "dataurl", ".webp": "dataurl", ".jpg": "dataurl",
      ".woff": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
    plugins: [{
      name: "qa1347-boundaries",
      setup(build) {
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
          if (boundaries.has(name)) return { path: "services", namespace: "qa1347" };
        });
        build.onLoad({ filter: /.*/, namespace: "qa1347" }, () => ({
          contents: mocks, resolveDir: root, loader: "tsx",
        }));
      },
    }],
  });
  const inputs = Object.keys(result.metafile.inputs).map((name) =>
    path.isAbsolute(name) ? path.relative(root, name) : name);
  stage = "modules";
  for (const module of ["CustomLearningPath","PricingSelection","RenewalBreakdown","TrackPlanPicker","ChosenOffer","CheckoutStep","PricingController","AccessDates"]) {
    check(inputs.includes("src/components/commerce/"+module+".tsx"));
  }
  for (const name of ["src/components/site/LearningLines.tsx","src/lib/locale/locale-context.tsx","qa1347:services"]) check(inputs.includes(name));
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
import {makeJourney} from "./1347-service.mjs";
let runIndex=0;
const entry=await readFile(new URL("./1347-screen.tsx",import.meta.url),"utf8");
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
    stage="family";
    const flow=await makeJourney(index,locale);
    const offers=flow.offers;
    const names=offers.tracks.find(item=>item.id==="b").beneficiaries.map(x=>x.name);
    check(names.length===2 && names[0]!==names[1]);
    const expected=siblings?[...names]:[names[0],offers.tracks.find(t=>t.id==="a").name];
    let lastQuote, offer, result, confirmations=0, attempts=0, opens=0, waitLate;
    const held=new Promise(resolve=>{waitLate=resolve;});
    let retired, resumed=0, afterSwitch=false, heldCall=false, staleReturned=false;
    const origin="https://month.invalid/";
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
    await page.exposeBinding("monthCall",async ({frame},op,payload)=>{
      try {
        check(frame===page.mainFrame() && frame.url()===origin && !afterSwitch);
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
          result=await flow.call(op,payload);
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
    stage="isolated-document";
    await page.goto(origin);
    await page.evaluate(data=>{
      window.monthFixture=data;window.blocked=0;
      const call=window.monthCall;
      window.readReplies=0;
      window.monthCall=async(...params)=>{
        const value=await call(...params);
        if(params[0]==="open")window.readReplies++;
        return value;
      };window.probes=0;
      document.addEventListener("securitypolicyviolation",e=>{
        if(e.blockedURI==="eval" && e.effectiveDirective==="script-src" && window.probes===0)window.probes++;
        else window.blocked++;
      });
      if(!window.isSecureContext || !window.crypto?.randomUUID)throw Error("origin")
    },{locale,offers});
    stage="mount";
    await page.addScriptTag({content:assets.js});
    const act=async locator=>mobile?locator.tap():locator.click();
    const snap=async kind=>{
      stage="capture-"+kind;
      await page.evaluate(async()=>{
        await document.fonts.ready;
        await Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished.catch(()=>{})));
        window.scrollTo(0,0)
      });
      check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 && !window.blocked));
      const file=[kind,locale,width].join("-")+".png";
      check(!captures.has(file));captures.add(file);
      await page.screenshot({path:path.join(captureDir,file),fullPage:kind!=="review",animations:"disabled"});
    };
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
    stage="confirm";
    await act(confirm);
    const access=page.getByTestId("access-result");
    await access.waitFor({state:"visible"});
    await modal.waitFor({state:"detached"});
    check(confirmations===1 && result?.status==="active" && result.items.length===2 && result.lessons.length===2);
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
    check(heldCall);afterSwitch=true;
    await page.evaluate(()=>{
      const current=window.monthFixture;
      window.monthFixture={...current,offers:{...current.offers,version:"next",familyContext:"next",tracks:[]}};
      window.dispatchEvent(new Event("month-context-change"));
    });
    waitLate();
    await page.waitForFunction(()=>window.readReplies===3);
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    check(staleReturned && !(await access.count()) && !(await page.getByTestId("lesson-result").count()));
    const after=await page.locator("body").innerText();
    check(!names.some(n=>after.includes(n)) && !/child-only|adult-only/.test(after));
    stage="verify";
    await flow.verify();
    check(!issues.length && await page.evaluate(()=>!window.blocked));
    console.log("DISMISS_RESUME_VERIFIED",index,resumed,Boolean(retired),staleReturned);
    console.log("MONTH_VERIFIED",index,locale,width,siblings?"siblings":"parent-child",confirmations,opens);
  } finally {
    await context.close();
  }
  console.log("PASS1347-BROWSER " + scene);
}
function diagnose(err) {
  const stack = String(err?.stack ?? "");
  const lines = [...stack.matchAll(/1347-browser\.mjs:(\d+):/g)].slice(0, 3).map((m) => m[1]);
  const kind = ["strict mode violation", "Timeout", "Target closed", "No usable sandbox",
    "Failed to launch", "Permission denied", "Cannot find", "Could not resolve", "syntax error"]
    .find((value) => stack.includes(value)) ?? "condition";
  console.error("DIAG1347 " + scene + " " + stage + " " + kind + " " + lines.join("/"));
}
async function main() {
  check(process.env.GITHUB_ACTIONS === "true" && path.isAbsolute(process.env.MONTH1347_BROWSER || ""));
  check(path.isAbsolute(captureDir) && captureDir !== path.parse(captureDir).root);
  const target = await lstat(captureDir);
  check(target.isDirectory() && !target.isSymbolicLink());
  const built = await assets();
  stage = "chrome";
  const { chromium } = await import("playwright");
  stage = "launch";
  const browser = await chromium.launch({
    chromiumSandbox: true, headless: true, executablePath: process.env.MONTH1347_BROWSER,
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
          console.error("FAIL1347-BROWSER " + scene + " " + stage);
        }
      }
    }
  } finally {
    stage = "close";
    await browser.close();
  }
  if (passed.size !== 8 || captures.size !== 24) {
    process.exitCode = 1;
    return;
  }
  console.log("MONTH1347-BROWSER-OK");
}

main().catch((err) => {
  diagnose(err);
  console.error("FAIL1347-BROWSER " + stage);
  process.exitCode = 1;
});
