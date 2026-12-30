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
  try { await verifySeed(restored, people, name=>{phase=name;}); }
  finally { await restored.close(); }
  console.log("NODE_OK 5");
  phase="bundle";
  const result = await build({...common, entryPoints:[join(temp,"probe.mjs")],
    platform:"browser", format:"iife", target:"chrome140", minify:true, metafile:true,
    define:{"import.meta.url":"location.href","process.env.NODE_ENV":'"production"'},
    plugins:[{ name:"browser-only", setup(b){
      b.onResolve({filter:/^(node:.*|fs|fs\/promises|path|module|zlib|stream|stream\/promises|url|util|os|crypto)$/},
        ({path}) => ({path, namespace:"blocked"}));
      b.onLoad({filter:/.*/, namespace:"blocked"},()=>({contents:'throw Error("no node runtime"); module.exports={};'}));
    }}]
  });
  phase="policy";
  if(result.outputFiles.length!==1 || Object.keys(result.metafile.inputs).some(f=>
    /(?:^|\/)(?:@supabase|resend|stripe)\/|\.(functions|server)\.tsx?$/.test(f))) throw Error();
  const js=result.outputFiles[0].text.replace(/<\/script/gi,"<\\/script").replace(/\r\n?/g,"\n");
  const hash=createHash("sha256").update(js).digest("base64");
  const policy="default-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; script-src 'sha256-"+hash+"' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:";
  const html='<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><meta name="robots" content="noindex,nofollow"><link rel="icon" href="data:,"></head><body><output id="result"></output><script type="application/json" id="seed">'+JSON.stringify(seed)+'</script><script>'+js+"</script></body></html>";
  if(/(?:masaarat\.ai|supabase\.co|<a\s+href=["']https?:)/i.test(html)) throw Error();
  await writeFile(join(temp,"offline.html"),html,{flag:"wx",mode:0o600});
  console.log("SIZE_OK",Buffer.byteLength(html));
} catch(e) {
  const loc=e.errors?.[0]?.location;
  console.error("BUILD_FAIL",phase,errorCode(e),Number(loc?.line)||0);
  process.exitCode=1;
}
