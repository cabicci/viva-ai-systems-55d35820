// Build an offline in-memory fixture in the isolated runner.
import { build as viteBuild } from "vite";
import tailwind from "@tailwindcss/vite";
import path from "node:path";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
const root = process.cwd();
const where = file => path.resolve(root, ".qa545", file);
const {build} = createRequire(createRequire(import.meta.url).resolve("vite"))("esbuild");
let phase = "styles";
try {
  const output = await viteBuild({
    root, configFile:false, envDir:false, publicDir:false, logLevel:"silent",
    plugins:[tailwind()],
    build:{write:false, cssCodeSplit:true, assetsInlineLimit:Number.MAX_SAFE_INTEGER,
      rollupOptions:{input:path.join(root,"src/styles.css")}},
  });
  const css = [output].flat().flatMap(r=>r.output)
    .filter(a=>a.type==="asset" && a.fileName.endsWith(".css"))
    .map(a=>Buffer.from(a.source).toString("utf8")).join("\n");
  if (!css.length || /@import\s|<\/style/i.test(css)) throw Error();
  let fonts = "";
  for (const [name,weights] of [["Regular","100 500"],["Bold","600 900"]]) {
    const data=await readFile("public/course-materials/animation-film/Tajawal-"+name+".woff2");
    if (data.subarray(0,4).toString()!=="wOF2") throw Error();
    fonts+="@font-face{font-family:Tajawal;font-weight:"+weights+";src:url(data:font/woff2;base64,"+data.toString("base64")+") format('woff2')}";
  }
  phase="components";
  const aliases = new Set(["@/lib/commerce/purchase-policy","@/lib/billing/catalogue/prices","@/lib/billing/commercial-copy","@tanstack/react-router","@tanstack/react-start","@/lib/error-log.functions","@/lib/auth-context","@/lib/auth-route-guard","@/integrations/supabase/client","@/lib/commerce/commerce.functions","@/lib/commerce/access-notice.functions","@/lib/billing/checkout-client","@/lib/academic-education/client","@/lib/technical-education/client","@/lib/course-system/intake/client","@/lib/locale/resolve-route-head-locale"]);
  const result=await build({
    absWorkingDir:root, entryPoints:[where("preview.tsx")],write:false,
    logLevel:"silent",bundle:true,metafile:true,platform:"browser",format:"iife",jsx:"automatic",
    target:"chrome120", tsconfig:path.join(root,"tsconfig.json"),
    define:{"import.meta.env":"{}","process.env.NODE_ENV":'"production"'},
    loader:{".svg":"dataurl",".png":"dataurl",".jpg":"dataurl",".webp":"dataurl",".woff2":"dataurl"},
    plugins:[{name:"fixtures",setup(b) {
      b.onResolve({filter:/.*/},e=>aliases.has(e.path)?{path:where("fixtures.jsx")}:null);
    }}],
  });
  phase="scope";
  const inputs=Object.keys(result.metafile.inputs);
  const views=["site/Navbar","site/Footer","site/PlanPrices","dashboard/Sidebar","billing/StripeCheckoutButtons","billing/CheckoutPlanSummary","billing/CommercialPurchases","commerce/PaymentMethods","commerce/CheckoutStep","commerce/RedeemOffer","commerce/ReceiptUpload","commerce/AccessDates"];
  const routes=["pricing","payments"];
  if(!views.every(s=>inputs.some(p=>p.endsWith("src/components/"+s+".tsx"))) ||
      !routes.every(s=>inputs.some(p=>p.endsWith("src/routes/"+s+".tsx"))) ||
      inputs.some(p=>/(?:^|\/)(?:@supabase|resend|stripe)\/|\.(functions|server)\.tsx?$/.test(p))) throw Error();
  if(result.outputFiles.length!==1)throw Error();
  const js=result.outputFiles[0].text.replace(/<\/script/gi,"<\\/script");
  const html='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><link rel="icon" href="data:,"><style>'+fonts+css+'</style></head><body><div id="root"></div><script>'+js+"</script></body></html>";
  await mkdir(where("dist"));
  await writeFile(where("dist/index.html"),html,{flag:"wx",mode:0o600});
  console.log("Verified page and component inputs");
} catch(e) {
  const p=e.errors?.[0]?.location;
  const anchor=p && /^[\w/.$-]+$/.test(p.file)?p.file+":"+Number(p.line):"";
  console.error("Preview build failed",phase,anchor);process.exitCode=1;
}
