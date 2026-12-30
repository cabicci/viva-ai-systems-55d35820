import { chromium } from "playwright";
const url=new URL("./offline.html",import.meta.url).href;
const browser=await chromium.launch({executablePath:process.env.PREVIEW_BROWSER,
  headless:true,chromiumSandbox:true,args:["--disable-background-networking"]});
let remote=0, csp=0, failure=0;
try {
  const context=await browser.newContext({serviceWorkers:"block",offline:true});
  await context.route("**/*",route=>{
    if(route.request().url()===url) return route.continue();
    remote++; return route.abort();
  });
  const page=await context.newPage();
  page.on("request",r=>{if(![url,"data:","blob:"].some(p=>r.url().startsWith(p)))remote++});
  page.on("console",m=>{if(/Content Security Policy/i.test(m.text())) csp++});
  page.on("pageerror",()=>failure++);
  await page.goto(url,{waitUntil:"load",timeout:30000});
  await page.waitForFunction(()=>document.getElementById("result")?.textContent,{},{timeout:30000}).catch(()=>{});
  const result=await page.locator("#result").textContent();
  const matches=/^PASS (\d+) 5$/.exec(result);
  if(!matches||Number(matches[1])>=30000||csp||failure||remote){
    console.log("BROWSER_FAIL",/^FAIL [a-z]+ (?:[A-Z0-9]{5}|NONE)$/.test(result)?result.slice(5):"output NONE",csp,failure,remote);
    process.exitCode=1;
  } else console.log("BROWSER_OK",Number(matches[1]),5,remote);
} finally {
  await browser.close();
}
