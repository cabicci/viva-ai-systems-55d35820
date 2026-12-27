import {build} from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import {resolve} from 'node:path';
import {writeFileSync} from 'node:fs';
const phase = process.argv[2];
const stubs = ['@tanstack/react-router','@/integrations/supabase/client','@/lib/locale/locale-context','@/lib/locale/use-locale-link-search','@/lib/locale/resolve-route-head-locale','@/lib/locale/build-localized-public-meta','@/lib/kids/auth-intent','@/lib/auth-return','@/lib/learning-lines','@/components/locale/LanguageSelector','@/lib/registration-analytics'];
const stub=resolve('fixture119/stub.jsx');
const alias=[...stubs.map(find=>({find,replacement:stub})),{find:/^\.\/locale-context$/,replacement:stub},{find:'@',replacement:resolve('src')}];
const config={name:'fixture-only',async buildStart(){
 const base=resolve('fixture119/main.jsx');
 for (const id of [...stubs,'./locale-context']){
  const ref=await this.resolve(id,base,{skipSelf:true});
  if(!ref||ref.id!==stub)throw new Error('Missing fixture alias: '+id);
 }
 console.log('Verified all fixture aliases');
},generateBundle(){
 const all=[...this.getModuleIds()].map(id=>id.replaceAll('\\','/'));
 if(!all.includes(stub)||all.some(id=>/\/(?:src\/integrations\/supabase\/|src\/lib\/locale\/locale-context\.|node_modules\/@supabase\/)/.test(id))) throw new Error('unexpected fixture module');
 console.log('Verified fixture imports');
}};
writeFileSync('fixture119/index.html','<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"/></head><body><div id="stage"></div><script type="module" src="/main.jsx"></script></body></html>');
await build({configFile:false,root:resolve('fixture119'),publicDir:false,envFile:false,plugins:[config,react(),tailwind()],resolve:{alias},build:{minify:false,outDir:resolve('render-'+phase),rollupOptions:{output:{entryFileNames:'sample.js',assetFileNames:'[name][extname]'}}}});
