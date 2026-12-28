// Synthetic pricing only. No app server or account. This module runs inside a network namespace.
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";
import { writeFile, readFile, lstat } from "node:fs/promises";

const root = fileURLToPath(new URL("../", import.meta.url));
const captureDir = process.env.PRICING1344_DIR || "";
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
    stdin: { contents: entry, loader: "tsx", sourcefile: "qa1344.tsx", resolveDir: root },
    define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
    loader: { ".svg": "dataurl", ".png": "dataurl", ".webp": "dataurl", ".jpg": "dataurl",
      ".woff": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
    plugins: [{
      name: "qa1344-boundaries",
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
          if (boundaries.has(name)) return { path: "services", namespace: "qa1344" };
        });
        build.onLoad({ filter: /.*/, namespace: "qa1344" }, () => ({
          contents: mocks, resolveDir: root, loader: "tsx",
        }));
      },
    }],
  });
  const inputs = Object.keys(result.metafile.inputs).map((name) =>
    path.isAbsolute(name) ? path.relative(root, name) : name);
  stage = "modules";
  for (const module of ["CustomLearningPath","PricingSelection","RenewalBreakdown","TrackPlanPicker"]) {
    check(inputs.includes("src/components/commerce/"+module+".tsx"));
  }
  for (const name of ["src/components/site/LearningLines.tsx","src/lib/locale/locale-context.tsx","qa1344:services"]) check(inputs.includes(name));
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
const entry = String.raw`
import {createRoot} from "react-dom/client";
import {useState} from "react";
import {LocaleProvider} from "@/lib/locale/locale-context";
import {PricingSelection} from "@/components/commerce/PricingSelection";
const probe = window.case1344;
const locale = probe.locale;
const en = locale === "en";
const money=(n)=>n+(en ? " EGP" : " ج.م");
const names=en?["AI","Technology","Academy","Kids"]:["الذكاء الاصطناعي","التكنولوجيا","الأكاديمي","الأطفال"];
const list=["ai","technical","academic","kids"].map((line,i)=>({
  line,id:line,name:names[i],description:en?"Monthly or annual access":"اشتراك شهري أو سنوي",
  offers:{month:"available",year:line==="kids"?"unavailable":line==="technical"?"free":"available"},priceTexts:{month:money(200),year:money(2000)},
  hasAccess:false,...(line==="kids"?{beneficiaries:[{id:"child",name:en?"Child 1":"الطفل الأول"}]}:{})
}));
const courses=(en?["AI essentials","Data analysis"]:["أساسيات الذكاء الاصطناعي","تحليل البيانات"]).map((name,i)=>({
  id:"c"+i,name,path:names[0],status:"available",priceText:money(125)
}));
const option={id:"o",name:en?"Assistant":"المساعد الذكي",description:en?"Monthly":"شهري",priceText:money(50)};
const wallet={id:"own",name:en?"My balance":"رصيدي"};
function Preview(){
 const [s,update]=useState({view:"tracks",ids:[],period:"month",children:{},cs:[],option:"",wallet:"",name:"",request:1,mode:"ok"});
 const change=patch=>update(x=>({...x,...patch,request:x.request+1,mode:"ok"}));
 probe.currentMode=s.mode;
 probe.mode=(mode)=>update(x=>({...x,mode,request:mode==="stale"?x.request+1:x.request}));
 const {view,ids,children,period,cs}=s;
 const track=view==="tracks",course=view==="courses";
 const picked=track?list.filter(t=>ids.includes(t.id)):course?courses.filter(c=>cs.includes(c.id)):s.option?[option]:[];
 const choice=track?{view,period,tracks:picked.map(t=>t.line==="kids"?{id:t.id,beneficiaryId:children[t.id]}:{id:t.id})}:
   course?{view,courseIds:cs}:{view,optionId:s.option,walletId:s.wallet};
 const requestId="r"+s.request;
 const two=picked.length===2;
 const example=track?(period==="year"?2000:two?320:200):course?(two?200:125):50;
 const quote={status:"ready",choice,requestId:s.mode==="stale"?"expired":requestId,locale,
   dueNowText:money(example),lines:two?[ (en?"Before discount: ":"قبل الخصم: ")+money(track?400:250), (en?"Bundle discount 20%: ":"خصم التجميع ٢٠٪: ")+money(track?80:50) ]:[],
   items:picked.map((t,i)=>({id:t.id,name:t.name,status:course?"permanent":"needsConsent",
     dateText:en?(i?"15 March 2027":"1 March 2027"):(i?"١٥ مارس ٢٠٢٧":"١ مارس ٢٠٢٧"),priceText:money(track?(period==="year"?2000:two?160:200):50)}))};
 return <main className="mx-auto max-w-6xl px-4 py-6">
 <p className="mb-4 text-sm text-muted-foreground">{en?"Test preview · sample prices":"تجربة بأسعار افتراضية"}</p>
 <PricingSelection view={view} tracks={{items:list,selectedIds:ids,period,beneficiaryIds:children,updating:s.mode==="updating"}}
 courses={{items:courses,selectedIds:cs,pathName:s.name}} assistant={{options:[option],wallets:[wallet],optionId:s.option,walletId:s.wallet}}
 requestId={requestId} quote={s.mode==="error"?{status:"error",requestId}:quote}
 onViewChange={view=>change({view})} onTracksChange={v=>change({ids:v.trackIds,period:v.period})}
 onBeneficiaryChange={(id,u)=>change({children:{...children,[id]:u}})} onContinueLearning={()=>probe.unexpected++}
 onCoursesChange={cs=>change({cs})} onPathNameChange={name=>change({name})}
 onAssistantOptionChange={option=>change({option})} onWalletChange={wallet=>change({wallet})}
 onReview={()=>probe.unexpected++}/>
 </main>;
}
createRoot(document.getElementById("root")).render(<LocaleProvider initialLocale={locale} effectiveLocale={locale}><Preview/></LocaleProvider>);
`;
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
    await context.route("**/*", async (route) => {
      issues.push("request");
      await route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", () => issues.push("page"));
    page.on("popup", () => issues.push("popup"));
    page.on("websocket", () => issues.push("socket"));
    stage = "document";
    const dir = locale === "en" ? "ltr" : "rtl";
    await page.clock.setFixedTime(new Date("2026-01-15T22:30:00Z"));
    const until = async (predicate, arg) => {
      const stop = Date.now() + 6000;
      while (!(await page.evaluate(predicate, arg))) {
        if (Date.now() >= stop || issues.length) throw new Error("condition");
        await page.waitForTimeout(35);
      }
    };
    await page.setContent(
      '<!doctype html><html lang="' + locale + '" dir="' + dir + '"><head>' +
      '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; ' +
      'script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; ' +
      'font-src data:; connect-src \'none\'; form-action \'none\'; base-uri \'none\'">' +
      '<style>' + assets.css + '</style></head><body><div id="root"></div></body></html>',
    );
    await page.evaluate((spec) => {
      window.case1344 = spec;
      window.violations1344 = 0;
      window.evalBlocked1344 = 0;
      document.addEventListener("securitypolicyviolation", (evt) => {
        // A denied startup compiler probe is not a network request. Report it separately.
        if (evt.blockedURI === "eval" && evt.disposition === "enforce" &&
            evt.effectiveDirective === "script-src" && window.evalBlocked1344 === 0) {
          window.evalBlocked1344++;
        } else {
          window.violations1344++;
        }
      });
      // about:blank has no origin storage. Nothing survives this isolated page.
      for (const key of ["localStorage", "sessionStorage"]) {
        const values = new Map();
        Object.defineProperty(window, key, { configurable: true, value: {
          getItem: (k) => values.get(String(k)) ?? null,
          setItem: (k, v) => values.set(String(k), String(v)),
          removeItem: (k) => values.delete(String(k)), clear: () => values.clear(),
          key: (n) => [...values.keys()][n] ?? null,
          get length() { return values.size; },
        } });
      }
    }, { locale, unexpected: 0 });
    stage = "mount";
    await page.addScriptTag({ content: assets.js });
    const radios=page.getByRole("radio");
    const boxes=page.getByRole("checkbox");
    const review=page.locator("aside button");
    async function ready(expected,amount="") {
      await until(({expected,amount})=>{
        const panel=document.querySelector("aside");
        const button=panel?.querySelector("button");
        return button && button.disabled!==expected && (!amount || panel.innerText.includes(amount)===expected);
      },{expected,amount});
      check(!issues.length && await review.isEnabled()===expected);
    }
    async function act(el){
      if(mobile) await el.tap(); else await el.click();
    }
    async function capture(group){
      await page.evaluate(async()=>{
        for(const weight of [400,700]){
          const faces=await document.fonts.load(weight+" 16px Tajawal","مسارات");
          if(!faces.some(f=>f.status==="loaded"))throw Error("font missing");
        }
        await document.fonts.ready;
        await Promise.all([...document.images].map(i=>i.decode()));
        window.scrollTo(0,0);
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      });
      check(await page.evaluate(({group,width})=>{
        const imgs=[...document.images];
        return !window.violations1344 && !window.case1344.unexpected && document.documentElement.scrollWidth<=width+1 &&
          (group!=="tracks" || (imgs.length===4 && imgs.every(i=>i.naturalWidth>0 && i.currentSrc.startsWith("data:image/")) && new Set(imgs.map(i=>i.currentSrc)).size===4)) &&
          [...document.querySelectorAll("h1,h2,label,button,aside,main,li,fieldset")].every(el=>!el.clientWidth || el.scrollWidth<=el.clientWidth+2);
      },{group,width}));
      const name=[group,locale,width].join("-");
      const png=await page.screenshot({type:"png",animations:"disabled",fullPage:true});
      check(page.url()==="about:blank" && !issues.length && context.pages().length===1);
      await writeFile(path.join(captureDir,name+".png"),png,{flag:"wx"});
      captures.add(name);
    }
    stage="tracks";
    await ready(false);
    await act(boxes.nth(0));
    await ready(true,"200");
    await act(boxes.nth(3));
    await ready(false,"200");
    await page.locator("select").selectOption("child");
    await ready(true,"320");
    stage="updating";
    for(const mode of ["updating","stale","error","ok"]){
      await page.evaluate(m=>window.case1344.mode(m),mode);
      await until(m=>window.case1344.currentMode===m,mode);
      await ready(mode==="ok","320");
    }
    stage="discount-and-consent";
    const summary=await page.locator("aside").innerText();
    const deduction=locale==="en"?"Bundle discount 20%":"خصم التجميع ٢٠٪";
    check(summary.split(deduction).length===2 && summary.indexOf("400")>=0 &&
      summary.indexOf("400")<summary.indexOf(deduction) && summary.indexOf(deduction)<summary.indexOf("320"));
    check(!/السعر الجديد|new price/i.test(summary) && /سعر التجديد|renewal price/i.test(summary));
    await review.evaluate(async el=>{ await Promise.all(el.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished.catch(()=>{}))); });
    const ratio=await review.evaluate(el=>{
      const css=getComputedStyle(el);
      function luminance(value){
        if(!CSS.supports("color",value))throw Error("invalid colour");
        const canvas=document.createElement("canvas");
        canvas.width=canvas.height=1;
        const context=canvas.getContext("2d",{colorSpace:"srgb",willReadFrequently:true});
        if(!context)throw Error("no colour reader");
        context.clearRect(0,0,1,1);
        context.fillStyle="transparent";
        context.fillStyle=value;
        context.fillRect(0,0,1,1);
        const [red,green,blue,alpha]=context.getImageData(0,0,1,1).data;
        if(alpha!==255)throw Error("non-opaque colour");
        const parts=[red,green,blue];
        const [r,g,b]=parts.map(x=>x/255).map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4);
        return 0.2126*r+0.7152*g+0.0722*b;
      }
      const a=luminance(css.color),b=luminance(css.backgroundColor);
      return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
    });
    check(ratio>=4.5);
    console.log("RATIO1344 "+scene+" "+ratio.toFixed(2));
    await capture("tracks");
    stage="annual";
    await act(radios.nth(4)); await ready(true,"2000");
    check(await page.locator("aside").getByText(locale==="en"?"Kids":"الأطفال",{exact:true}).count()===0);
    await act(radios.nth(3)); await ready(true,"200");
    await act(boxes.nth(3));
    if(await page.locator("select").inputValue()!=="child")await page.locator("select").selectOption("child");
    await ready(true,"320");
    stage="courses";
    await act(radios.nth(1));
    await ready(false,"320");
    await act(boxes.nth(0)); await ready(true,"125");
    await act(boxes.nth(1)); await ready(true,"200");
    await page.locator('input:not([type]),input[type="text"]').fill(locale==="en"?"My path":"مساري الخاص");
    await capture("courses");
    stage="assistant";
    await act(radios.nth(2)); await ready(false,"200");
    await act(radios.nth(3)); await ready(false);
    await act(radios.nth(4)); await ready(true,"50");
    await capture("assistant");
    stage="return";
    await act(radios.nth(0)); await ready(true,"320");
    check(await page.locator("select").inputValue()==="child");
    check(!issues.length && await page.evaluate(()=>!window.case1344.unexpected && !window.violations1344));
  } finally {
    await context.close();
  }
  console.log("PASS1344-BROWSER " + scene);
}
function diagnose(err) {
  const stack = String(err?.stack ?? "");
  const lines = [...stack.matchAll(/preview-pricing1344\.mjs:(\d+):/g)].slice(0, 3).map((m) => m[1]);
  const kind = ["strict mode violation", "Timeout", "Target closed", "No usable sandbox",
    "Failed to launch", "Permission denied", "Cannot find", "Could not resolve", "syntax error"]
    .find((value) => stack.includes(value)) ?? "condition";
  console.error("DIAG1344 " + scene + " " + stage + " " + kind + " " + lines.join("/"));
}
async function main() {
  check(process.env.GITHUB_ACTIONS === "true" && path.isAbsolute(process.env.PRICING1344_BROWSER || ""));
  check(path.isAbsolute(captureDir) && captureDir !== path.parse(captureDir).root);
  const target = await lstat(captureDir);
  check(target.isDirectory() && !target.isSymbolicLink());
  const built = await assets();
  stage = "chrome";
  const { chromium } = await import("playwright");
  stage = "launch";
  const browser = await chromium.launch({
    chromiumSandbox: true, headless: true, executablePath: process.env.PRICING1344_BROWSER,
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
          console.error("FAIL1344-BROWSER " + scene + " " + stage);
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
  console.log("PRICING1344-BROWSER-OK");
}

main().catch((err) => {
  diagnose(err);
  console.error("FAIL1344-BROWSER " + stage);
  process.exitCode = 1;
});
