// Synthetic contact requests only. No app server or account. This module runs inside a network namespace.
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";
import { writeFile, readFile, lstat } from "node:fs/promises";

const root = fileURLToPath(new URL("../", import.meta.url));
const captureDir = process.env.CONTACT1374_DIR || "";
const captures = new Set();
let stage = "setup";
let scene = "boot";
function check(value) {
  if (!value) throw new Error("check");
}

// Retain the shipped component, schema, controls, stylesheet and React Query.
const boundaries = new Set([
  "@tanstack/react-start", "@/lib/auth-context", "@/lib/contact-automation-admin.functions",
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
    stdin: { contents: entry, loader: "tsx", sourcefile: "qa1374.tsx", resolveDir: root },
    define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
    loader: { ".svg": "dataurl", ".png": "dataurl", ".webp": "dataurl", ".jpg": "dataurl",
      ".woff": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
    plugins: [{
      name: "qa1374-boundaries",
      setup(build) {
        build.onResolve({ filter: /.*/ }, ({ path: name }) => {
          if (boundaries.has(name)) return { path: "services", namespace: "qa1374" };
        });
        build.onLoad({ filter: /.*/, namespace: "qa1374" }, () => ({
          contents: mocks, resolveDir: root, loader: "tsx",
        }));
      },
    }],
  });
  const inputs = Object.keys(result.metafile.inputs).map((name) =>
    path.isAbsolute(name) ? path.relative(root, name) : name);
  stage = "modules";
  for (const name of [
    "src/components/communications/ContactAutomationAdministration.tsx",
    "src/lib/contact-automation-admin.ts", "src/lib/locale/types.ts",
    "src/components/ui/button.tsx", "src/components/ui/input.tsx", "qa1374:services",
  ]) {
    check(inputs.includes(name));
  }
  for (const dependency of ["@tanstack/react-query", "@tanstack/query-core", "zod"]) {
    check(inputs.some((name) => name.includes("node_modules/" + dependency + "/")));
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
  stage = "branding";
  const logo = await readFile(path.join(root, "public/brand/masaarat-logo-lockup.png"));
  check(logo.subarray(0, 8).toString("hex") === "89504e470d0a1a0a");
  return { css: fonts + css, js: result.outputFiles[0].text,
    logo: "data:image/png;base64," + logo.toString("base64") };
}

const mocks = String.raw`
import { contactAdministrationFilter, contactAdministrationSnapshot } from "@/lib/contact-automation-admin";

const f = window.case1374;
const forbidden = () => {
  f.unexpected++;
  throw new Error("Unexpected boundary call");
};
const generation = Object.freeze({ value: 1 });
const auth = {
  user: { id: "fixture-admin" }, authGeneration: generation, authContinuity: { continuity: 1 },
  isAuthGenerationCurrent: (current) => current === generation,
};
export const useAuth = () => auth;
export const useServerFn = (fn) => fn;
export const withdrawContactProcessing = forbidden;
export const closeContactIntakeManually = forbidden;
export async function getContactAutomationAdministration({ data }) {
  const { requestId } = contactAdministrationFilter.parse(data);
  const empty = requestId === f.absent;
  if ((requestId !== undefined && !empty) || f.release) forbidden();
  f.reads.push(requestId ?? null);
  await new Promise((resolve) => {
    f.release = () => { f.release = null; resolve(); };
  });
  return contactAdministrationSnapshot.parse({
    ownerConfigured: true, total: empty ? 0 : 1,
    counts: {
      awaitingOwner: 0, ownerReconciliation: 0, retryWindowExpired: 0, messageWindowExpired: 0,
      intakeReconciliation: empty ? 0 : 1, inFlight: 0, withdrawn: 0,
    },
    recent: empty ? [] : [{
      id: f.row, recipientMasked: "***@example.test", locale: f.locale, stream: "support",
      createdAt: "2026-01-14T08:00:00Z", dueAt: null, withdrawnAt: null, closedAt: null,
      resolutionReference: null, ackState: "intake_reconciliation_required",
      followupState: "blocked", inFlight: false,
    }],
  });
}
`;

const entry = String.raw`
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ContactAutomationAdministration } from "@/components/communications/ContactAutomationAdministration";
import { LOCALE_META } from "@/lib/locale/types";

const { locale, logo } = window.case1374;
const { lang, dir } = LOCALE_META[locale];
document.documentElement.lang = lang;
document.documentElement.dir = dir;
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, networkMode: "always", staleTime: 0 } },
});
// Use the console's content width and the site's own local logo.
createRoot(document.getElementById("root")).render(
  <QueryClientProvider client={client}>
    <header className="mx-auto flex min-h-20 max-w-6xl items-center px-4">
      <img src={logo} alt={lang === "ar" ? "مسارات" : "Masaarat"}
        className="h-9 w-auto max-w-[132px] object-contain select-none sm:h-11 sm:max-w-none"
        draggable={false} />
    </header>
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6" dir={dir}>
      <ContactAutomationAdministration locale={locale} />
    </main>
  </QueryClientProvider>
);
`;

async function runScene(browser, assets, locale, width) {
  scene = ["contact", locale, width].join("-");
  const mobile = width === 320;
  stage = "context";
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 1600 : 1000 },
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
      window.case1374 = spec;
      window.violations1374 = 0;
      window.evalBlocked1374 = 0;
      document.addEventListener("securitypolicyviolation", (evt) => {
        // A denied startup compiler probe is not a network request. Report it separately.
        if (evt.blockedURI === "eval" && evt.disposition === "enforce" &&
            evt.effectiveDirective === "script-src" && window.evalBlocked1374 === 0) {
          window.evalBlocked1374++;
        } else {
          window.violations1374++;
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
    }, {
      locale, logo: assets.logo, unexpected: 0, reads: [],
      row: "22222222-2222-4222-8222-222222222222",
      absent: "33333333-3333-4333-8333-333333333333",
    });
    stage = "mount";
    await page.addScriptTag({ content: assets.js });
    const en = locale === "en";
    const words = {
      title: en ? "Contact requests and referrals" : "طلبات التواصل والإحالات",
      search: en ? "Search" : "بحث",
      refresh: en ? "Refresh" : "تحديث",
      reference: en ? "Contact request reference" : "رقم طلب التواصل",
      close: en ? "Close for manual handling without confirming acceptance" : "إغلاق للمعالجة اليدوية دون تأكيد القبول",
      empty: en ? "No visible request matches this search." : "لا يوجد طلب ظاهر يطابق هذا البحث.",
    };
    const section = page.locator("main > section");
    const button = (name) => section.getByRole("button", { name, exact: true });
    const reference = section.getByRole("textbox", { name: words.reference, exact: true });
    const press = async (target) => mobile ? target.tap() : target.click();
    const absent = await page.evaluate(() => window.case1374.absent);
    const empty = section.getByText(words.empty, { exact: true });
    const guard = async () => {
      check(!issues.length && context.pages().length === 1 && page.url() === "about:blank");
      check(await page.evaluate(() => !window.case1374.unexpected && !window.violations1374 &&
        !document.querySelector('[role="alert"]') && navigator.onLine === false));
    };
    const finishRead = async (step) => {
      await until((n) => window.case1374.reads.length === n && !!window.case1374.release &&
        document.querySelector("main > section")?.getAttribute("aria-busy") === "true", step);
      check(await button(words.refresh).isDisabled() && await empty.count() === 0);
      check(await page.evaluate((n) => {
        const f = window.case1374;
        return f.reads.length === n && f.reads.every((id, i) => id === (i === 1 ? f.absent : null));
      }, step));
      await guard();
      await page.evaluate(() => window.case1374.release());
      await until(() => document.querySelector("main > section")?.getAttribute("aria-busy") === "false");
      check(await button(words.refresh).isEnabled() && await button(words.search).isEnabled());
      await guard();
    };
    const layout = async (noResults) => {
      check(await section.evaluate((node, { width, dir, words, noResults }) => {
        const f = window.case1374;
        const logo = document.querySelector("header img");
        const fits = (element) => {
          const rect = element.getBoundingClientRect();
          return rect.height > 0 && rect.width > 0 && rect.left >= -0.5 && rect.right <= width + 0.5 &&
            rect.top >= -0.5 && rect.bottom <= innerHeight + 0.5 &&
            element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1;
        };
        const rows = [...node.querySelectorAll("article")];
        const summary = noResults ? "0 / 0" : "1 / 1";
        return document.documentElement.dir === dir && document.documentElement.lang === (dir === "rtl" ? "ar" : "en") &&
          getComputedStyle(node).direction === dir && innerWidth === width && document.documentElement.scrollWidth <= width &&
          logo.complete && logo.naturalWidth > 0 && fits(logo) && fits(node) &&
          node.querySelector("h2")?.textContent === words.title && node.innerText.includes(summary) &&
          !node.innerText.includes(f.absent) && !node.innerText.includes("fixture-admin") &&
          rows.length === (noResults ? 0 : 1) && (noResults ? !node.innerText.includes(f.row) :
            rows[0].textContent.includes(f.row) && rows[0].textContent.includes("***@example.test")) &&
          [...node.querySelectorAll("button,article,p,dt,dd,h2")].every(fits);
      }, { width, dir, words, noResults }));
      check(await reference.inputValue() === (noResults ? absent : ""));
      if (noResults) {
        check(await empty.count() === 1 && await empty.isVisible() &&
          await empty.getAttribute("role") === "status" && await button(words.close).count() === 0);
      } else {
        check(await empty.count() === 0 && await button(words.close).isEnabled());
        // Measure the text fragments themselves, including the last line of a wrapped label.
        check(await button(words.close).evaluate((node, { mobile, en, label }) => {
          const box = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          const range = document.createRange();
          range.selectNodeContents(node);
          const rects = [...range.getClientRects()].filter((r) => r.width && r.height);
          const lines = new Set(rects.map((r) => Math.round((r.top + r.bottom) / 2))).size;
          return node.textContent === label && style.whiteSpace === "normal" && rects.length > 0 &&
            (!mobile || !en || lines >= 2) && (mobile || lines === 1) &&
            rects.every((r) => r.left >= box.left - 0.5 && r.right <= box.right + 0.5 &&
              r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5) &&
            box.height >= parseFloat(style.lineHeight) * lines;
        }, { mobile, en, label: words.close }));
      }
      await guard();
    };
    const capture = async (kind) => {
      stage = "capture-" + kind;
      await page.evaluate(async () => {
        window.scrollTo(0, 0);
        const logo = document.querySelector("header img");
        await logo.decode();
        for (const weight of [400, 700]) {
          const loaded = await document.fonts.load(weight + " 16px Tajawal", "مسارات");
          if (!loaded.some((face) => face.status === "loaded")) throw new Error("missing face");
        }
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      await layout(kind === "empty");
      const image = await page.screenshot({ type: "png", animations: "disabled" });
      await guard();
      const name = scene + "-" + kind + ".png";
      await writeFile(path.join(captureDir, name), image, { flag: "wx" });
      captures.add(name);
    };

    stage = "list";
    await finishRead(1);
    await capture("list");
    stage = "search";
    await reference.fill(absent);
    await press(button(words.search));
    await finishRead(2);
    await capture("empty");
    stage = "clear";
    await reference.fill("");
    await empty.waitFor({ state: "detached" });
    await press(button(words.search));
    await finishRead(3);
    await layout(false);
    stage = "refresh";
    await press(button(words.refresh));
    await finishRead(4);
    await layout(false);
    check(await page.evaluate(() => window.case1374.reads.length === 4 && !window.case1374.release));
    console.log("CONTACT1374-OK " + scene + " 4");
  } finally {
    await context.close();
  }
  console.log("PASS1374-BROWSER " + scene);
}

function diagnose(err) {
  const stack = String(err?.stack ?? "");
  const lines = [...stack.matchAll(/preview-contact1374\.mjs:(\d+):/g)].slice(0, 3).map((m) => m[1]);
  const kind = ["strict mode violation", "Timeout", "Target closed", "No usable sandbox",
    "Failed to launch", "Permission denied", "Cannot find", "Could not resolve", "syntax error"]
    .find((value) => stack.includes(value)) ?? "condition";
  console.error("DIAG1374 " + scene + " " + stage + " " + kind + " " + lines.join("/"));
}
async function main() {
  check(process.env.GITHUB_ACTIONS === "true" && path.isAbsolute(process.env.CONTACT1374_BROWSER || ""));
  check(path.isAbsolute(captureDir) && captureDir !== path.parse(captureDir).root);
  const target = await lstat(captureDir);
  check(target.isDirectory() && !target.isSymbolicLink());
  const built = await assets();
  stage = "chrome";
  const { chromium } = await import("playwright");
  stage = "launch";
  const browser = await chromium.launch({
    chromiumSandbox: true, headless: true, executablePath: process.env.CONTACT1374_BROWSER,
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
          console.error("FAIL1374-BROWSER " + scene + " " + stage);
        }
      }
    }
  } finally {
    stage = "close";
    await browser.close();
  }
  if (passed.size !== 8 || captures.size !== 16) {
    process.exitCode = 1;
    return;
  }
  console.log("CONTACT1374-BROWSER-OK");
}

main().catch((err) => {
  diagnose(err);
  console.error("FAIL1374-BROWSER " + stage);
  process.exitCode = 1;
});
