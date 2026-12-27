import { chromium } from "playwright";
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import path from "node:path";
const url = pathToFileURL(path.resolve(".qa211/order-recovery.html")).href;
const key = "masaarat.demo.recovery.v1";
let stage = "isolation";
const unexpected = [];
const printed = [];
const check = (label, ok) => { if(!ok) throw Error(label); };
async function scene(width) {
  const height = width === 375 ? 812 : 850;
  const profile = path.join(process.env.HOME, "demo-"+width);
  let context, page;
  async function launch() {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: "/opt/google/chrome/chrome", headless: true, chromiumSandbox: true,
      viewport: { width, height }, isMobile: width===375, hasTouch: width===375,
      locale:"ar-EG", timezoneId:"Africa/Cairo", serviceWorkers:"block"
    });
    context.setDefaultTimeout(5000);
    context.on("request", req=>{if(!req.url().startsWith("data:") && req.url()!==url) unexpected.push("request")});
    await context.setOffline(true);
    const session = await context.newCDPSession(context.pages()[0]);
    const {arguments:args} = await session.send("Browser.getBrowserCommandLine");
    check("sandbox", !args.some(a=>/^--(no-sandbox|disable-(setuid-sandbox|seccomp-filter-sandbox|namespace-sandbox))(=|$)/.test(a)));
    await session.detach();
  }
  async function open(blocked=false) {
    page=await context.newPage();
    page.on("pageerror",()=> unexpected.push("exception"));
    if(blocked) await page.addInitScript(()=>{
      Object.defineProperty(window,"localStorage",{get(){throw new DOMException("Disabled","SecurityError")}});
    });
    await page.goto(url,{waitUntil:"load"});
    assert.equal(page.url(),url);
    if(!blocked) {
      check("save-unavailable",await page.locator("#error").isHidden());
      check("no-screen",await page.locator("#screen").isVisible());
    }
  }
  async function verify(state, allowed) {
    const dom=await page.evaluate(()=>({
      state:document.querySelector("#screen").dataset.state,
      fits:document.documentElement.scrollWidth<=window.innerWidth,
      width:window.innerWidth,rtl:getComputedStyle(document.body).direction,
      buttons:[...document.querySelectorAll("button")].filter(b=>b.offsetHeight).every(b=>b.offsetHeight>=44),
      clipped:[...document.querySelectorAll("button,p,h1,h2,strong,.chip")].some(b=>b.clientWidth>0&&b.scrollWidth>b.clientWidth+1)
    }));
    assert.deepEqual(dom,{state,fits:true,width,rtl:"rtl",buttons:true,clipped:false});
    assert.equal(await page.locator("#pay").isVisible(),state==="fresh");
    assert.equal(await page.locator("#lesson").isEnabled(),allowed);
    if(state==="waiting")assert.match(await page.locator("#detail").innerText(),/ما تدفعش تاني/);
    if(allowed||state==="expired")assert.equal(await page.locator("#range").innerText(),"١٠ يناير – ١٠ فبراير ٢٠٢٧");
  }
  async function restart(state) {
    await page.close();
    await context.close();
    await launch();
    await open();
    await verify(state,state==="active");
    assert.match(await page.locator("#saved").innerText(),/رجّعنا طلبك المحفوظ/);
  }
  async function click(id){await page.locator("#"+id).click()}
  try {
    stage=width+"-launch";
    await launch();
    stage=width+"-open";
    await open();
    await verify("fresh",false);
    await page.evaluate(()=>localStorage.setItem("unrelated","preserve"));
    stage=width+"-pending";
    await click("pay");
    await verify("waiting",false);
    stage=width+"-reopen-pending";
    await restart("waiting");
    stage=width+"-activation";
    await click("advance");
    await verify("active",true);
    await click("lesson");
    check("lesson",await page.locator("#lessonView").isVisible());
    stage=width+"-reopen-active";
    await restart("active");
    stage=width+"-duplicate";
    await click("again");
    await verify("repeat",true);
    stage=width+"-expiry";
    await click("end");
    await verify("expired",false);
    stage=width+"-reset";
    await click("reset");
    await verify("fresh",false);
    assert.equal(await page.evaluate(()=>localStorage.getItem("unrelated")),"preserve");
    stage=width+"-invalid";
    await page.evaluate(k=>localStorage.setItem(k,"unexpected"),key);
    await page.reload();
    check("invalid",await page.locator("#error").isVisible() && await page.locator("#pay").isHidden());
    await click("reset");
    await verify("fresh",false);
    await page.close();
    stage=width+"-blocked-storage";
    await open(true);
    check("blocked",await page.locator("#error").isVisible() && await page.locator("#pay").isHidden());
    assert.equal(unexpected.length,0);
  } finally {if(context) await context.close()}
  printed.push(width);
}
try {
  assert.notEqual(process.getuid(),0);
  const links=JSON.parse(execFileSync("/usr/sbin/ip",["-j","link","show"],{encoding:"utf8"}));
  assert.deepEqual(links.map(l=>l.ifname),["lo"]);
  for(const w of [375,1280]) await scene(w);
  assert.deepEqual(printed,[375,1280]);
  console.log("::notice::PASS211 sandboxed Chrome 375 and 1280; two full browser restarts per width; pending, active, replay, expiry, owner reset, invalid and disabled storage, no external page request");
} catch(e) {
  const msg=String(e?.message||"").replace(/[^a-zA-Z0-9 ._-]/g," ").slice(0,135);
  console.log("::error::Recovery "+stage+" "+msg);
  process.exitCode=1;
}
