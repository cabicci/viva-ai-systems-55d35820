// Private preview only. Only the bundled document and approved repository logos are served.
import { chromium } from "playwright";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const { PREVIEW_BROWSER, CAPTURE_DIR } = process.env;
if (!PREVIEW_BROWSER || !CAPTURE_DIR) throw Error("Missing preview configuration");
const html = await readFile(new URL("./dist/index.html", import.meta.url));
await mkdir(CAPTURE_DIR, { recursive: true });

const origin = "http://127.0.0.1:4181";
const brand = new Map();
const lockup = "masaarat-logo-lockup.png";
const logos = ["ai", "tech", "kids", "academic"].flatMap((line) =>
  ["-512.webp", "-1024.webp", ".png"].map((ext) => "masaarat-" + line + ext),
);
for (const name of [lockup, ...logos]) {
  // No request-derived path. Each URL, including its origin and lack of query, is exact.
  brand.set(
    origin + "/brand/" + name,
    fileURLToPath(new URL("../public/brand/" + name, import.meta.url)),
  );
}

const data = JSON.parse(await readFile(".qa557/data.json", "utf8"));
const locales = ["ar-EG", "ar-MSA", "ar-Gulf", "en"];
const captures = new Set();
let blocked = 0,
  failures = 0;
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const check = (ok, key) => {
  if (!ok) throw Error(key);
};
async function exercise(browser, locale, width, screen) {
  const id = locale.toLowerCase() + "-" + width + "-" + screen;
  const t = JSON.parse(await readFile("src/locales/" + locale + "/ui.json", "utf8"));
  const label = (k) => t["plans.catalogue." + k];
  const mobile = width < 500;
  const fixed = data.snapshots[locale].serverTime;
  const en = locale === "en";
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 960 },
    deviceScaleFactor: 1,
    isMobile: mobile,
    hasTouch: mobile,
    locale: en ? "en-US" : "ar-EG",
    timezoneId: "Africa/Cairo",
    reducedMotion: "reduce",
    serviceWorkers: "block",
    offline: true,
  });
  let phase = "open",
    errors = 0,
    served = false;
  const refuse = (r) => {
    if (/^(data|blob):/.test(r.request().url())) return r.continue();
    blocked++;
    return r.abort("blockedbyclient");
  };
  try {
    await context.route("**/*", refuse);
    await context.routeWebSocket("**/*", async (ws) => {
      blocked++;
      await ws.close();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    await page.clock.setFixedTime(new Date(fixed));
    page.on("pageerror", () => {
      errors++;
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") errors++;
    });
    page.on("popup", () => {
      errors++;
    });
    const url = origin + "/?" + new URLSearchParams({ screen, locale });
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (
        !served &&
        req.url() === url &&
        req.method() === "GET" &&
        req.isNavigationRequest() &&
        req.frame() === page.mainFrame()
      ) {
        served = true;
        return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
      }
      const asset = brand.get(req.url());
      if (asset && req.method() === "GET" && req.resourceType() === "image")
        return route.fulfill({
          path: asset,
          contentType: asset.endsWith(".webp") ? "image/webp" : "image/png",
        });
      return refuse(route);
    });
    await page.goto(url);
    const press = async (loc) => (mobile ? loc.tap() : loc.click());
    const name = (i) =>
      en ? data.rows[i].draft.name : data.rows[i].draft.translations[locale].name;
    const card = (i) => page.getByRole("article", { name: name(i), exact: true });
    const add = async (i, term) => {
      await press(button(card(i), label("add") + " · " + label(term)));
      await page.getByText(label("ready"), { exact: true }).waitFor({ state: "visible" });
    };
    phase = "render";
    if (screen === "admin") {
      await press(button(page, "تعديل نسخة"));
      await button(page, "حفظ المسودة").waitFor({ state: "visible" });
    } else if (screen === "plans") {
      await press(button(page, label("myStop")));
      const cancel = button(page, label("myCancel"));
      await cancel.waitFor({ state: "visible" });
      check(await cancel.evaluate((el) => document.activeElement === el), "focus");
    } else {
      await card(0).waitFor({ state: "visible" });
      check((await page.getByRole("article").count()) === 8, "cards");
      if (screen === "cart") {
        phase = "monthly";
        await add(0, "month");
        await page.locator("#package-choices time").first().waitFor();
      } else if (screen === "path") {
        phase = "personal";
        await add(6, "permanent");
        await add(7, "permanent");
        const input = page.getByPlaceholder(label("own"), { exact: true });
        await input.fill(en ? "My next project" : "مشروعي الجديد");
        await page.getByText(en ? "My next project" : "مشروعي الجديد", { exact: true }).waitFor();
      }
    }
    phase = "measure";
    const measures = await page.evaluate(
      async ({ en, width }) => {
        await Promise.all([...document.images].map((img) => img.decode()));
        await document.fonts.ready;
        const regular = await document.fonts.load("400 16px Tajawal", "مثال 01");
        const bold = await document.fonts.load("700 16px Tajawal", "مثال 01");
        const actual = document.documentElement;
        const step = () => new Promise((r) => requestAnimationFrame(r));
        await step();
        await step();
        const controls = [
          ...document.querySelectorAll("button,select,input:not([type=hidden]),textarea"),
        ].filter((e) => e.getClientRects().length);
        const clipped = controls.filter((el) => {
          const rect = el.getBoundingClientRect();
          return (
            rect.left < -1 ||
            rect.right > width + 1 ||
            (el.tagName === "BUTTON" &&
              (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2))
          );
        });
        const digits = [...document.querySelectorAll("bdi,time")].filter(
          (n) => n.childElementCount === 0 && /\d\d/.test(n.textContent),
        );
        const reversed = digits.filter((el) => {
          const node = el.firstChild;
          if (!node || node.nodeType !== 3) return false;
          const i = node.textContent.search(/\d\d/);
          if (i < 0) return false;
          const left = (n) => {
            const r = document.createRange();
            r.setStart(node, n);
            r.setEnd(node, n + 1);
            return r.getBoundingClientRect().left;
          };
          return left(i) > left(i + 1);
        });
        return [
          Math.max(0, actual.scrollWidth - actual.clientWidth),
          clipped.length,
          reversed.length,
          Number(
            actual.dir === (en ? "ltr" : "rtl") &&
              getComputedStyle(actual).direction === actual.dir,
          ),
          Number(
            regular.length > 0 &&
              bold.length > 0 &&
              getComputedStyle(document.body).fontFamily.includes("Tajawal"),
          ),
          Number(innerWidth === width),
          controls.length,
          digits.length,
        ];
      },
      { en, width },
    );
    phase = "capture";
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: join(CAPTURE_DIR, id + ".png"),
      fullPage: true,
      animations: "disabled",
    });
    captures.add(id);
    if (screen === "plans") {
      phase = "restore";
      await press(button(page, label("myCancel")));
      const stop = button(page, label("myStop"));
      await stop.waitFor();
      check(await stop.evaluate((el) => document.activeElement === el), "restore");
    }
    console.log("MEASURE", id, ...measures, errors);
    check(
      measures.slice(0, 3).every((x) => x === 0) &&
        measures.slice(3, 6).every((x) => x === 1) &&
        measures[6] > 0 &&
        errors === 0 &&
        served,
      "layout",
    );
    console.log("PREVIEW_OK", id);
  } catch (e) {
    failures++;
    console.error(
      "PREVIEW_FAILED",
      id,
      phase,
      /^(focus|cards|restore|layout)$/.test(e.message) ? e.message : "action",
    );
  } finally {
    await context.close();
  }
}
const browser = await chromium.launch({
  executablePath: PREVIEW_BROWSER,
  headless: true,
  chromiumSandbox: true,
  args: ["--disable-background-networking"],
});
try {
  for (const locale of locales)
    for (const width of locale === "ar-EG" ? [320, 390, 1280] : [320, 1280]) {
      for (const screen of ["catalogue", "cart", "path", "plans"])
        await exercise(browser, locale, width, screen);
      if (locale === "ar-EG" && width !== 390) await exercise(browser, locale, width, "admin");
    }
} finally {
  await browser.close();
}
console.log("PREVIEW_DONE", captures.size, blocked, failures);
if (failures || blocked || captures.size !== 38) process.exitCode = 1;
