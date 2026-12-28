import { JSDOM } from "jsdom";
import { build } from "vite";
import tailwind from "@tailwindcss/vite";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, relative } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const hash = (bytes,fmt="hex")=>createHash("sha256").update(bytes).digest(fmt);
const {fonts,licenseText}=JSON.parse(readFileSync("scripts/ci/month-fonts.json","utf8"));
const allowed=["src/month/entry.tsx","src/month/MonthHost.tsx","src/month/MonthPreview.tsx","src/components/commerce/CouponEntryFeedback.tsx","src/components/commerce/CheckoutReviewStatus.tsx","src/components/commerce/CheckoutFeedbackCopy.ts","src/components/commerce/OrderTimingNote.tsx","src/components/commerce/CheckoutStep.tsx","src/components/ui/button.tsx","src/components/ui/dialog.tsx","src/lib/utils.ts","src/styles.css"];
const loaded=new Set();
const result=await build({
  configFile:false,envFile:false,publicDir:false,mode:"production",
  plugins:[tailwind(),{name:"limit-month-inputs",moduleParsed({id}){
    const name=relative(process.cwd(),id.replace(/^\0/,"").split("?")[0]);
    if (name.startsWith("src/")) {
      assert(allowed.includes(name),"Unexpected module "+name);
      loaded.add(name);
    }
  }}],
  esbuild:{jsx:"automatic",legalComments:"inline"},
  resolve:{alias:{"@":resolve("src")}},
  build:{write:false,target:"es2022",sourcemap:false,minify:"esbuild",cssCodeSplit:false,modulePreload:false,
    rollupOptions:{input:resolve("src/month/entry.tsx"),output:{format:"iife",inlineDynamicImports:true}}}
});
const output=result.output;
const scripts=output.filter(a=>a.type==="chunk");
const styles=output.filter(a=>a.type==="asset"&&a.fileName.endsWith(".css"));
assert.equal(output.length,2);
assert.equal(scripts.length,1);
assert.equal(styles.length,1);
assert.deepEqual(scripts[0].imports,[]);
assert.deepEqual(scripts[0].dynamicImports,[]);
for(const id of Object.keys(scripts[0].modules)){
  const n=relative(process.cwd(),id.replace(/^\0/,"").split("?")[0]);
  if(n.startsWith("src/")){assert(allowed.includes(n));loaded.add(n)}
}
assert(allowed.filter(x=>x.endsWith(".tsx")||x.endsWith(".ts")).every(x=>loaded.has(x)));
const js=scripts[0].code.replace(/<\/script/gi,"<\\/script");
assert(!/<\/script|\beval\s*\(|\bnew Function\s*\(/i.test(js));
let css=String(styles[0].source);
assert(!/@import\b|<\/style|\burl\s*\(/i.test(css));
for (const token of ["--gradient-hero","--primary",".text-foreground",".bg-muted",".rounded-xl",".font-black"]) assert(css.includes(token),token);
assert.equal(fonts.length,12);
for(const f of fonts){
  const bytes=readFileSync(process.env.HOME+"/"+f.lang+f.weight+".woff2");
  assert.equal(hash(bytes),f.sha);
  css+="\n@font-face{font-family:Tajawal;font-weight:"+f.weight+";font-style:normal;font-display:swap;src:url(data:font/woff2;base64,"+bytes.toString("base64")+") format('woff2');unicode-range:"+f.range+"}";
}
assert(!licenseText.includes("<"));
const csp="default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; script-src 'sha256-"+hash(js,"base64")+"'; style-src 'unsafe-inline'; font-src data:; img-src data:;";
const html='<!doctype html><html lang="ar-EG" dir="rtl"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+csp+'"><meta name="viewport" content="width=device-width, initial-scale=1"><title>مسارات | تجربة اشتراك شهر</title><style>'+css+'</style></head><body><div id="root"></div><template id="tajawal-license">'+licenseText+'</template><script>'+js+'</script></body></html>';
const parsed = new JSDOM(html).window.document;
assert.equal(parsed.querySelectorAll("script").length, 1);
assert.equal(hash(parsed.querySelector("script").textContent, "base64"), hash(js, "base64"));
assert(parsed.getElementById("root"));
writeFileSync(process.env.HOME+"/Masaarat-Month.html",html,{flag:"wx"});
console.log("::notice::MONTH211 modules "+[...loaded].sort().join(","));
console.log("::notice::MONTH211 html "+hash(html)+" bytes "+Buffer.byteLength(html)+" fonts "+fonts.length);
