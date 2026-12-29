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
  });
  const inputs = Object.keys(result.metafile.inputs);
  for (const name of ["ChosenOffer", "OfferLineSavings", "CheckoutStep"]) check(inputs.some(p=>p.endsWith("src/components/commerce/"+name+".tsx")));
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

import {priceSelection} from "../src/lib/commerce/catalog/quote.ts";
import {chromium} from "playwright";
const entry = `
import {createRoot} from "react-dom/client";
import {LocaleProvider} from "@/lib/locale/locale-context";
import {ChosenOffer} from "@/components/commerce/ChosenOffer";
const root = createRoot(document.getElementById("root"));
const ref = { current: null };
window.confirmations = 0;
window.present = (locale,offer) => root.render(
  <LocaleProvider effectiveLocale={locale}>
    <ChosenOffer offer={offer} open={true} onOpenChange={()=>{}} returnFocusRef={ref}
      onConfirm={async()=>{ window.confirmations++; }} />
  </LocaleProvider>
);`;

function view(locale, mode) {
  const en = locale === "en";
  const items = [20000,30000].map((amountMinor,i)=>({
    id:"ab"[i], productId:"ab"[i], amountMinor, market:"EG",currency:"EGP",kind:"track",
    term:"month",revision:1,rightsRevision:1,enabled:true,
  }));
  const group = { id:"bundle", eligibleIds:["a","b"], bps:2000, revision:1 };
  const exempt = mode==="free", repeat=mode==="repeat";
  const code = { ...group,id:"ten",code:"CODE",bps:exempt?10000:1000,person:null,
    startsAtMs:1,endsAtMs:10,payments:repeat?3:1 };
  const q=priceSelection({items,bundles:[group],coupons:[code]},
    {lines:items.map(item=>({itemId:item.id,beneficiaryId:"p"})),code:"CODE"},
    {person:"p",authorizedBeneficiaries:["p"],market:"EG",currency:"EGP",nowMs:2});
  check(q.ok && q.totalMinor===(exempt?0:36000));
  const money = (n)=>String(n/100)+(en?" EGP":" جنيه");
  return { reference:"synthetic", status:exempt?"exempt":"review", dueTodayText:money(q.totalMinor),
    items:q.lines.map((line,i)=>({
      id:String(i),name:(en?["Business","Data analysis"]:["الأعمال","تحليل البيانات"])[i],
      beneficiaryName:en?"Demo learner":"طالب للتجربة",
      durationText:en?"1 month":"شهر", dateText:en?"1 January until 1 February":"من ١ يناير لحد بداية ١ فبراير",
      priceBeforeText:money(line.originalMinor),priceText:money(line.finalMinor),
      bundleDiscountText:money(line.bundleDiscountMinor),couponDiscountText:money(line.couponDiscountMinor),
      renewalPriceText:exempt?"STALE":repeat?money(line.renewalMinor)+(en?" per month for two renewals, then ":" شهريًا للتجديدين الجايين، وبعد كده ")+money(line.afterCouponMinor)+(en?" per month":" شهريًا"):money(line.renewalMinor)+(en?" per month":" شهريًا"),
    }))};
}

let passed=0, failed=0;
const built=await assets();
const browser=await chromium.launch({chromiumSandbox:true,headless:true,executablePath:process.env.MONTH1351_BROWSER});
try {
  for(const locale of ["ar-MSA","ar-EG","ar-Gulf","en"])for(const width of [320,1280]){
    const ctx=await browser.newContext({viewport:{width,height:900},isMobile:width===320,hasTouch:width===320,
      offline:true,serviceWorkers:"block",acceptDownloads:false,reducedMotion:"reduce"});
    const issues=[];
    try {
      const page=await isolatedPage(ctx,built,locale,issues);
      await page.goto(origin);
      await page.addScriptTag({content:built.js});
      for (const mode of ["paid","repeat","free"]) {
        try {
        const offer=view(locale,mode);
        await page.evaluate(([l,o])=>window.present(l,o),[locale,offer]);
        const dlg=page.getByRole("dialog");
        const line=dlg.locator("li").first();
        await line.getByText(offer.items[0].priceText,{exact:true}).first().waitFor();
        if(mode!=="free")await line.getByText(offer.items[0].renewalPriceText,{exact:true}).waitFor();
        const bounds=()=>dlg.evaluate(d=>{
          const rect=d.getBoundingClientRect();
          const wide=[d,...d.querySelectorAll("li,p,button")].filter(el=>el.scrollWidth>el.clientWidth+1)
            .map(el=>[el.tagName,el.scrollWidth,el.clientWidth]);
          return {wide,left:rect.left,right:rect.right,width:window.innerWidth};
        });
        if(mode==="paid")console.log("OPENING",locale,width,JSON.stringify(await bounds()));
        await dlg.evaluate(async d=>{
          await Promise.all(d.getAnimations({subtree:true}).filter(a=>a.effect?.getComputedTiming().iterations!==Infinity)
            .map(a=>a.finished.catch(()=>{})));
          await document.fonts.ready;
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        });
        check(await dlg.locator("li").count()===2);
        const text=await dlg.innerText();
        check(await dlg.locator("ul + p > bdi").textContent()===offer.dueTodayText && !text.includes("STALE"));
        if(mode==="free")check(!/Renewal price|سعر التجديد/.test(text));
        for(const [i,row]of offer.items.entries()){
          const li=dlg.locator("li").nth(i);
          const body=await li.innerText();
          check([row.priceText,row.bundleDiscountText,row.couponDiscountText].every(n=>body.includes(n)));
          if(mode!=="free")check(body.split(row.renewalPriceText).length===2);
        }
        const box=await bounds();
        console.log("STABLE",locale,width,mode,JSON.stringify(box));
        check(!box.wide.length && box.left>=-1 && box.right<=box.width+1);
        check(await dlg.locator("button[aria-disabled]").first().evaluate(el=>el.getBoundingClientRect().height>=44));
        if(mode!=="paid"){
          await dlg.getByRole("checkbox").waitFor();
          check(await dlg.locator('button[aria-disabled="true"]').count()>=1);
        }
        if(mode==="repeat")await page.screenshot({path:path.join(captureDir,"review-"+locale+"-"+width+".png"),animations:"disabled"});
        check(issues.length===0 && await page.evaluate(()=>window.confirmations===0));
        passed++; console.log("OK", locale, width,mode);
        }catch(error){failed++;console.error("FAILED",locale,width,mode,String(error.stack).slice(0,360))}
      }
    }finally{await ctx.close()}
  }
}finally{await browser.close()}
check(passed===24 && failed===0);
