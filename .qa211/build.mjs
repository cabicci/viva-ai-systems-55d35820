import {build as viteBuild} from "vite";
import tailwind from "@tailwindcss/vite";
import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { session, method, verifySeed, errorCode } from "./session.mjs";
const req = createRequire(import.meta.url);
const {build} = createRequire(req.resolve("vite"))("esbuild");
const temp = join(process.cwd(), ".qa211");
const pg = dirname(req.resolve("@electric-sql/pglite"));
let phase = "seed";
try {
  const started = performance.now();
  const common = { logLevel:"silent", bundle:true, write:false, legalComments:"none" };
  const {outputFiles:[module]} = await build({...common,
    entryPoints:["src/lib/commerce/connected-month-database.ts"],
    platform:"node", packages:"external", format:"esm", target:"node24"});
  const file = join(temp,"seed.mjs");
  await writeFile(file,module.contents,{flag:"wx",mode:0o600});
  const {openDatabase} = await import(pathToFileURL(file).href);
  const people = { user:randomUUID(), admin:randomUUID(), other:randomUUID() };
  phase="initialize";
  const db = await openDatabase(people.user, people.admin, people.other);
  await db.exec("COMMIT");
  phase="method";
  const ctx=session(db,people);
  await ctx.command("admin","configure_method",method);
  await ctx.neutral();
  phase="dump";
  const database=Buffer.from(await (await db.dumpDataDir("gzip")).arrayBuffer());
  await db.close();
  if (database.readUInt16BE(0)!==0x1f8b) throw Error();
  const seed={people,database:database.toString("base64")};
  for(const [key,name] of [["engine","pglite.wasm"],["initdb","initdb.wasm"],["assets","pglite.data"]]){
    seed[key]=(await readFile(join(pg,name))).toString("base64");
  }
  console.log("SEED_OK",Math.round(performance.now()-started),database.length);
  phase="restore";
  const restored=await PGlite.create({loadDataDir:new Blob([database],{type:"application/x-gzip"})});
  const separation=new Set();
  try { await verifySeed(restored, people, name=>{
    if(["identityreset","student","rollback","postrollback","guard"].includes(name))separation.add(name);
    phase=name;
  }); }
  finally { await restored.close(); }
  if(separation.size!==5)throw Error();
  console.log("NODE_OK",separation.size);
  const {outputFiles:[checks]}=await build({...common,entryPoints:[join(temp,"test-lab.mjs")],
    format:"esm",packages:"external",platform:"node",target:"node24",tsconfig:"tsconfig.json"});
  const checkFile=join(temp,"test-built.mjs");
  await writeFile(checkFile,checks.contents,{flag:"wx",mode:0o600});
  phase="journey";
  const {testLab}=await import(pathToFileURL(checkFile).href);
  const total=await testLab(async()=>({people,db:await PGlite.create({
    loadDataDir:new Blob([database],{type:"application/x-gzip"})})}));
  if(!Number.isInteger(total)||total<6)throw Error();
  console.log("JOURNEY_OK",total);
  phase="styles";
  const output=await viteBuild({
    root:process.cwd(),configFile:false,envDir:false,publicDir:false,logLevel:"silent",
    plugins:[tailwind()],build:{write:false,cssCodeSplit:true,assetsInlineLimit:Number.MAX_SAFE_INTEGER,
    rollupOptions:{input:join(process.cwd(),"src/styles.css")}}});
  let css=[output].flat().flatMap(r=>r.output).filter(a=>a.type==="asset"&&a.fileName.endsWith(".css"))
   .map(a=>Buffer.from(a.source).toString("utf8")).join("\n");
  if(!css.length || /@import\s|<\/style/i.test(css)) throw Error();
  for(const [name,weights] of [["Regular","100 500"],["Bold","600 900"]]){
    const font=await readFile("public/course-materials/animation-film/Tajawal-"+name+".woff2");
    if(font.subarray(0,4).toString()!=="wOF2")throw Error();
    css+="@font-face{font-family:Tajawal;font-weight:"+weights+";src:url(data:font/woff2;base64,"+font.toString("base64")+") format('woff2')}";
  }
  css+=await readFile(join(temp,"trial.css"),"utf8");
  const brand=(await readFile("public/brand/masaarat-logo-lockup.png")).toString("base64");
  const aliases=new Set(["@tanstack/react-router","@tanstack/react-start","@/lib/error-log.functions","@/lib/auth-context","@/lib/auth-route-guard","@/integrations/supabase/client","@/lib/commerce/commerce.functions","@/lib/commerce/access-notice.functions","@/lib/commerce/purchase-policy","@/lib/billing/checkout-client","@/lib/academic-education/client","@/lib/technical-education/client","@/lib/course-system/intake/client","@/lib/locale/resolve-route-head-locale","@/components/site/Navbar","@/components/site/Footer","@/components/dashboard/Sidebar","@/components/course-intake/AddedCurricula","@/components/billing/CommercialPurchases","@/components/billing/PlanAllowance","@/components/commerce/RedeemOffer"]);
  const offline={name:"trial",setup(b){
    b.onResolve({filter:/.*/}, e=>aliases.has(e.path)?{path:join(temp,"fixtures.jsx")}:null);
    b.onResolve({filter:/\/StripeCheckoutTrust$/},e=>({path:e.path,namespace:"card"}));
    b.onLoad({filter:/.*/,namespace:"card"},()=>({contents:'export const stripeCardMethodLabel=()=>"اختار إنستا باي",stripeCardPaymentLabel=stripeCardMethodLabel,StripeCheckoutTrust=()=>null;'}));
    b.onLoad({filter:/\/commerce\/PaymentMethods\.tsx$/}, async req=>{
      const src=await readFile(req.path,"utf8");
      const original="<bdi>{order.reference}</bdi>";
      if(src.split(original).length!==2) throw Error();
      return {contents:src.replace(original,'<bdi className="break-all">{order.reference}</bdi>'),loader:"tsx"};
    });
    b.onLoad({filter:/\/commerce\/ReceiptUpload\.tsx$/}, async req=>{
      const src=await readFile(req.path,"utf8");
      const contents='import { sampleFile } from "' + join(temp,"fixtures.jsx") + '";\n'+src
      .replace(/<input\s+className=[\s\S]*?type="file"[\s\S]*?\/>/,
        '<button type="button" data-receipt="" disabled={busy||!!status} onClick={()=>void submit(sampleFile())}>ارفع الإيصال التجريبي</button>')
      .replace(/\{w\.receiptCloudNote\}/g,'الصورة محفوظة مؤقتًا في التجربة دي بس.')
      .replace(/<Button asChild variant="outline" className="justify-self-start">[\s\S]*?<\/Button>/,'');
      if(contents.includes('type="file"')||contents.includes(' download=')||!contents.includes("submit(sampleFile())"))throw Error();
      return {contents,loader:"tsx"};
    });
  }};
  phase="bundle";
  const result = await build({...common, entryPoints:[join(temp,"entry.tsx")],
    platform:"browser", jsx:"automatic", tsconfig:"tsconfig.json",loader:{".svg":"dataurl",".png":"dataurl",".webp":"dataurl",".jpg":"dataurl"}, format:"iife", target:"chrome140", minify:true, metafile:true,
    define:{"import.meta.env":"{}","import.meta.url":"location.href","process.env.NODE_ENV":'"production"'},
    plugins:[offline,{ name:"browser-only", setup(b){
      b.onResolve({filter:/^(node:.*|fs|fs\/promises|path|module|zlib|stream|stream\/promises|url|util|os|crypto)$/},
        ({path}) => ({path, namespace:"blocked"}));
      b.onLoad({filter:/.*/, namespace:"blocked"},()=>({contents:'throw Error("no node runtime"); module.exports={};'}));
    }}]
  });
  phase="policy";
  if(result.outputFiles.length!==1 || Object.keys(result.metafile.inputs).some(f=>
    /(?:^|\/)(?:@supabase|resend|stripe)\/|\.(functions|server)\.tsx?$/.test(f))) throw Error();
  const inputs=Object.keys(result.metafile.inputs);
  for(const v of ["routes/pricing.tsx","routes/payments.tsx","components/commerce/AccessDates.tsx","components/commerce/PaymentMethods.tsx","components/commerce/ReceiptUpload.tsx","lib/commerce/order-access.ts","lib/commerce/contracts.ts","lib/commerce/receipts.ts"]){
    if(!inputs.includes("src/"+v))throw Error();
  }
  const js=result.outputFiles[0].text.replace(/https?:\/\/(?:[\w.-]+\.)?masaarat\.ai\b/gi,"https://example.invalid").replace(/<\/script/gi,"<\\/script").replace(/\r\n?/g,"\n");
  const hash=createHash("sha256").update(js).digest("base64");
  const policy="default-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; script-src 'sha256-"+hash+"' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:";
  const html='<!doctype html><html lang="ar-EG" dir="rtl"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><meta name="robots" content="noindex,nofollow"><link rel="icon" href="data:,"><title>مسارات | تجربة الشهر</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body><img id="brand" hidden alt="" src="data:image/png;base64,'+brand+'"><div id="root"></div><div id="hint" role="status"></div><script type="application/json" id="seed">'+JSON.stringify(seed)+'</script><script>'+js+"</script></body></html>";
  if(/(?:https?:\/\/(?:[\w.-]+\.)?masaarat\.ai|supabase\.co|<a\s+href=["']https?:)/i.test(html)) throw Error();
  await writeFile(join(temp,"offline.html"),html,{flag:"wx",mode:0o600});
  console.log("SIZE_OK",Buffer.byteLength(html));
} catch(e) {
  const loc=e.errors?.[0]?.location;
  if(phase==="journey" && /^MONTH_[A-Z_]{1,36}$/.test(e.message)) phase+=e.message.toLowerCase().replaceAll("_","");
  if(loc && /^(src|\.qa211)\//.test(loc.file)) phase+=loc.file.split("/").pop().toLowerCase().replace(/[^a-z]/g,"").slice(0,32);
  console.error("BUILD_FAIL",phase,errorCode(e),Number(loc?.line)||0);
  process.exitCode=1;
}
