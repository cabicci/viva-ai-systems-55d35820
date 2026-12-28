// Synthetic analytics only. No app server or account. This module runs inside a network namespace.
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";
import { writeFile, readFile, lstat } from "node:fs/promises";

const root = fileURLToPath(new URL("../", import.meta.url));
const captureDir = process.env.ANALYTICS1341_DIR || "";
const captures = new Set();
let stage = "setup";
let scene = "boot";
function check(value) {
  if (!value) throw new Error("check");
}

// The actual /analytics component, activity calendar, translations and query cache stay intact.
const boundaries = new Set([
  "@tanstack/react-router", "@/integrations/supabase/client", "@/lib/auth-context",
  "@/lib/auth-route-guard", "@/components/dashboard/Sidebar",
  "@/lib/locale/resolve-route-head-locale", "@/lib/locale-curriculum/resolve-curriculum-label",
]);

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
    stdin: { contents: entry, loader: "tsx", sourcefile: "qa1341.tsx", resolveDir: root },
    define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
    loader: { ".svg": "dataurl", ".png": "dataurl", ".webp": "dataurl", ".jpg": "dataurl",
      ".woff": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
    plugins: [{
      name: "qa1341-boundaries",
      setup(build) {
        build.onResolve({ filter: /.*/ }, ({ path: name }) => {
          if (boundaries.has(name)) return { path: "services", namespace: "qa1341" };
        });
        build.onLoad({ filter: /.*/, namespace: "qa1341" }, () => ({
          contents: mocks, resolveDir: root, loader: "tsx",
        }));
      },
    }],
  });
  const inputs = Object.keys(result.metafile.inputs).map((name) =>
    path.isAbsolute(name) ? path.relative(root, name) : name);
  stage = "modules";
  for (const name of [
    "src/routes/analytics.tsx", "src/lib/analytics/personal.ts", "src/lib/locale/locale-context.tsx",
    "qa1341:services",
  ]) {
    check(inputs.includes(name));
  }
  for (const module of ["stat-units", "ui-strings"]) {
    check(inputs.some((name) => name.startsWith("src/lib/locale/" + module)));
  }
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

const mocks = String.raw`
const forbidden = () => {
  window.case1341.unexpected++;
  throw new Error("Unexpected boundary call");
};
export const supabase = { from: forbidden, rpc: forbidden };
export const useAuth = () => ({ user: { id: "synthetic" } });
export const AuthSessionGate = ({ children }) => children;
export const requireAuthBeforeLoad = forbidden;
export const resolveRouteHeadLocale = forbidden;
export const getCurriculumPathLabel = forbidden;
export const Sidebar = () => null;
export const createFileRoute = (path) => (options) => {
  if (path !== "/analytics") forbidden();
  return options;
};
export const useRouterState = ({ select }) =>
  select({ location: { search: { locale: window.case1341.locale } } });
export const Link = ({ children, className }) => <a href="/dashboard" className={className}>{children}</a>;
`;

const entry = String.raw`
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route } from "@/routes/analytics";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { LOCALE_META } from "@/lib/locale/types";
import { getUiString } from "@/lib/locale/ui-strings";
import { formatStatUnit } from "@/lib/locale/stat-units";

const Page = Route.component;
const root = createRoot(document.getElementById("root"));
const client = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, retry: false, networkMode: "always" } },
});
const key = ["personal-analytics", "synthetic"];
const day = (index, hour = 12, minute = 0, second = 0) => new Date(2026, 0, 3 + index, hour, minute, second);
const samples = [day(5, 0), day(5, 23, 59, 59), day(6, 0), day(9, 1), day(9), day(9, 23, 59, 59)];
const counts = [0, 0, 0, 0, 0, 2, 1, 0, 0, 3, 0, 0, 0, 0];
client.setQueryData(key, {
  events: samples.map((stamp) => ({ event_type: "lesson_opened", path_id: null, created_at: stamp.toISOString() })),
  lessonStatus: [], missions: [], quizzes: [], streak: null, time: null,
});
window.case1341.render = (locale, shift=0) => {
  client.setQueryData(key, previous=>({...previous, sampleShift:shift}));
  window.case1341.locale = locale;
  const meta = LOCALE_META[locale];
  document.documentElement.lang = meta.lang;
  document.documentElement.dir = meta.dir;
  const language = locale === "ar-MSA" ? "ar" : locale === "ar-Gulf" ? "ar-AE" : locale;
  const t = (key) => getUiString(locale, key);
  window.case1341.labels = counts.map((count, i) => t("analytics.activityTooltip")
    .replace("{date}", day(i+shift).toLocaleDateString(language, { day: "numeric", month: "short" }))
    .replace("{events}", formatStatUnit("event", counts[i+shift] ?? 0, t)));
  window.case1341.heading = t("analytics.activityTitle");
  root.render(
    <QueryClientProvider client={client}>
      <LocaleProvider effectiveLocale={locale}><Page /></LocaleProvider>
    </QueryClientProvider>
  );
};
window.case1341.render(window.case1341.locale);
`;

async function runScene(browser, assets, locale, width) {
  scene = ["analytics", locale, width].join("-");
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
      window.case1341 = spec;
      window.violations1341 = 0;
      window.evalBlocked1341 = 0;
      document.addEventListener("securitypolicyviolation", (evt) => {
        // A denied startup compiler probe is not a network request. Report it separately.
        if (evt.blockedURI === "eval" && evt.disposition === "enforce" &&
            evt.effectiveDirective === "script-src" && window.evalBlocked1341 === 0) {
          window.evalBlocked1341++;
        } else {
          window.violations1341++;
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
    const group = page.getByRole("radiogroup");
    await group.waitFor({ state: "visible" });
    const radios = group.getByRole("radio");
    const chart = group.locator("..");
    const picker = chart.locator("select");
    const line = chart.locator("p");
    const verify = async (language, selected) => {
      await until(({ language, selected }) => {
        const group = document.querySelector('[role="radiogroup"]');
        const input = group?.querySelectorAll("input")[selected];
        return window.case1341.locale === language && input?.checked &&
          input.getAttribute("aria-label") === window.case1341.labels[selected];
      }, { language, selected });
      check(await chart.evaluate((section, { width, language, selected, mobile }) => {
        const { labels, heading, unexpected } = window.case1341;
        const group = section.querySelector('[role="radiogroup"]');
        const days = [...group.querySelectorAll('input[type="radio"]')];
        const picker = section.querySelector("select");
        const line = section.querySelector("p");
        const title = section.querySelector("h2");
        const dir = language === "en" ? "ltr" : "rtl";
        const translated = (text) => text && !/analytics\.|\{(?:date|events)\}/.test(text) &&
          (language === "en" ? /[A-Za-z]/.test(text) : /[\u0621-\u064a]/.test(text));
        const within = (el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.left >= -0.5 && rect.right <= width + 0.5;
        };
        return !unexpected && !window.violations1341 && document.documentElement.dir === dir &&
          getComputedStyle(section).direction === dir && document.documentElement.scrollWidth <= width &&
          section.scrollWidth <= section.clientWidth + 1 && within(section) && within(group) &&
          title.textContent === heading && translated(heading) && group.getAttribute("aria-labelledby") === title.id &&
          picker.getAttribute("aria-labelledby") === title.id && new Set(labels).size === 14 &&
          days.length === 14 && picker.options.length === 14 &&
          days.every((node, i) => within(node) && translated(labels[i]) && node.checked === (i === selected) &&
            node.getAttribute("aria-label") === labels[i] && node.parentElement.title === labels[i] &&
            picker.options[i].textContent === labels[i]) &&
          picker.selectedIndex === selected && line.textContent === labels[selected] &&
          (mobile ? within(picker) && picker.offsetHeight >= 44 && line.offsetWidth === 0 &&
            Math.abs(picker.offsetWidth - title.parentElement.offsetWidth) <= 1 :
            within(line) && picker.offsetWidth === 0);
      }, { width, language, selected, mobile }));
      check(page.url() === "about:blank" && context.pages().length === 1 && !issues.length);
    };
    stage = "today-empty";
    await verify(locale, 13);
    stage = "next-day-without-choice";
    const other=locale==="en"?"ar-EG":"en";
    await page.clock.setFixedTime(new Date("2026-01-16T22:30:00Z"));
    await page.evaluate(n=>window.case1341.render(n,1),other);
    await verify(other,13);
    await page.clock.setFixedTime(new Date("2026-01-15T22:30:00Z"));
    await page.evaluate(n=>window.case1341.render(n,0),locale);
    await verify(locale,13);
    check(await picker.isVisible() === mobile && await line.isVisible() === !mobile);
    if (mobile) {
      stage = "touch";
      await radios.nth(5).tap();
      await verify(locale, 5);
      stage = "picker";
      await picker.selectOption("0");
      await verify(locale, 0);
      await picker.selectOption("9");
      await verify(locale, 9);
    } else {
      stage = "keyboard";
      await page.getByRole("link").focus();
      await page.keyboard.press("Tab");
      check(await radios.nth(13).evaluate((node) => node === document.activeElement));
      for (const selected of [12, 11, 10, 9]) {
        await page.keyboard.press("ArrowUp");
        await verify(locale, selected);
      }
      check(await radios.nth(9).evaluate((node) => node.matches(":focus-visible") &&
        getComputedStyle(node.parentElement).outlineStyle !== "none"));
    }
    stage = "switch-language";
    for (const next of [locale === "en" ? "ar-EG" : "en", locale]) {
      await page.evaluate((language) => window.case1341.render(language), next);
      await verify(next, 9);
    }
    stage = "capture";
    await chart.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.evaluate(async () => {
      for(const weight of [400,700]){
        const loaded=await document.fonts.load(weight+" 16px Tajawal","مسارات");
        if(!loaded.some(f=>f.status==="loaded"))throw Error("missing face");
      }
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    check(await chart.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight;
    }));
    const image = await page.screenshot({ type: "png", animations: "disabled" });
    await verify(locale, 9);
    await writeFile(path.join(captureDir, scene + ".png"), image, { flag: "wx" });
    captures.add(scene);
    // The corners belong to the same dated column. Check every column at four points.
    stage = "column-edges";
    await group.scrollIntoViewIfNeeded();
    const points = await radios.evaluateAll(nodes => nodes.flatMap((node,index)=>{
      const r=node.getBoundingClientRect(), left=Math.ceil(r.left)+1, right=Math.floor(r.right)-2;
      const top=Math.ceil(r.top)+1, bottom=Math.floor(r.bottom)-2;
      return [[left,top],[right,top],[left,bottom],[right,bottom]].map(([x,y])=>({
        x,y,index,ok:document.elementFromPoint(x,y)===node
      }));
    }));
    check(points.length===56 && points.every(p=>p.ok));
    for(const p of points.filter(p=>[0,6,13].includes(p.index))){
      const i=p.index;
      if(mobile) await page.touchscreen.tap(p.x,p.y);
      else await page.mouse.click(p.x,p.y);
      await verify(locale,i);
    }
    stage = "date-focus";
    if(mobile) await picker.selectOption("9");
    else await radios.nth(9).click();
    await verify(locale,9);
    await page.clock.setFixedTime(new Date("2026-01-16T22:30:00Z"));
    const next=locale==="en"?"ar-EG":"en";
    await page.evaluate(n=>window.case1341.render(n,1),next);
    await verify(next,8);
    if(!mobile){
      await until(()=>document.querySelector('[role="radiogroup"] input:checked')===document.activeElement);
      await page.keyboard.press("ArrowUp");
      await verify(next,7);
    }
    check(!issues.length && context.pages().length===1 && page.url()==="about:blank");
    console.log("DAY1341-OK "+scene+" 56");

  } finally {
    await context.close();
  }
  console.log("PASS1341-BROWSER " + scene);
}

function diagnose(err) {
  const stack = String(err?.stack ?? "");
  const lines = [...stack.matchAll(/preview-analytics1341\.mjs:(\d+):/g)].slice(0, 3).map((m) => m[1]);
  const kind = ["strict mode violation", "Timeout", "Target closed", "No usable sandbox",
    "Failed to launch", "Permission denied", "Cannot find", "Could not resolve", "syntax error"]
    .find((value) => stack.includes(value)) ?? "condition";
  console.error("DIAG1341 " + scene + " " + stage + " " + kind + " " + lines.join("/"));
}
async function main() {
  check(process.env.GITHUB_ACTIONS === "true" && path.isAbsolute(process.env.ANALYTICS1341_BROWSER || ""));
  check(path.isAbsolute(captureDir) && captureDir !== path.parse(captureDir).root);
  const target = await lstat(captureDir);
  check(target.isDirectory() && !target.isSymbolicLink());
  const built = await assets();
  stage = "chrome";
  const { chromium } = await import("playwright");
  stage = "launch";
  const browser = await chromium.launch({
    chromiumSandbox: true, headless: true, executablePath: process.env.ANALYTICS1341_BROWSER,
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
          console.error("FAIL1341-BROWSER " + scene + " " + stage);
        }
      }
    }
  } finally {
    stage = "close";
    await browser.close();
  }
  if (passed.size !== 8 || captures.size !== 8) {
    process.exitCode = 1;
    return;
  }
  console.log("ANALYTICS1341-BROWSER-OK");
}

main().catch((err) => {
  diagnose(err);
  console.error("FAIL1341-BROWSER " + stage);
  process.exitCode = 1;
});
