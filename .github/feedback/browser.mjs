import {chromium} from 'playwright';
import {strict as assert} from 'node:assert';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
const output=process.argv[2], results=[];
const browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true,args:['--disable-background-networking','--no-proxy-server']});
try{
for(const phase of ['before','after'])for(const lang of ['ar-EG','en','ar-MSA','ar-Gulf'])for(const width of [390,1366])for(const view of ['signup','forgot','reset']){
 const page=await browser.newPage({viewport:{width,height:width===390?844:820},serviceWorkers:'block'});
 page.setDefaultTimeout(6500);
 const errors=[];
 const catalog=JSON.parse(readFileSync('src/locales/'+lang+'/ui.json','utf8'));
 await page.route('**/*',async r=>{
   const u=new URL(r.request().url()), p=u.pathname;
   const asset=p==='/brand/masaarat-logo-lockup.png'?'public'+p:'render-'+phase+(p==='/'?'/index.html':p);
   if(u.origin!=='https://fixture.invalid'||r.request().method()!=='GET'||!/^\/(?:index\.html|[a-zA-Z0-9_-]+\.(?:css|js)|brand\/masaarat-logo-lockup\.png)?$/.test(p)||!existsSync(asset)){
     errors.push('unplanned resource '+p.split('/').pop().slice(0,65));return r.abort();
   }
   return r.fulfill({path:asset});
 });
 page.on('pageerror',()=>errors.push('page error'));
 try{
 await page.goto('https://fixture.invalid/?lang='+lang+'&view='+view+'&kind='+(view==='forgot'?'email':'unknown'));
 const submit=page.locator('button[type=submit]');
 await submit.waitFor();
 if(view==='signup')await page.locator('#signup-full-name').fill('Test Learner');
 if(view!=='reset')await page.locator('input[type=email]').fill('learner@example.test');
 for(const input of await page.locator('input[type=password]').all())await input.fill('Example-only-119');
 await submit.click();
 const key=view==='forgot'?'auth.forgot.sentMessage':'auth.'+view+'.error.failed';
 const expected=phase==='before'?'Synthetic diagnostic 119':catalog[key];
 assert.ok(expected);
 await page.getByText(expected,{exact:true}).first().waitFor({state:'visible'});
 await page.waitForTimeout(510);
 assert.ok(await page.getByText(expected,{exact:true}).first().isVisible());
 const state=await page.evaluate(()=>({calls:window.attempts,raw:document.body.textContent.includes('Synthetic diagnostic 119'),overflow:document.documentElement.scrollWidth>innerWidth,dir:document.dir}));
 assert.equal(state.calls,1);assert.equal(state.raw,phase==='before');assert.equal(state.dir,lang==='en'?'ltr':'rtl');assert.deepEqual(errors,[]);
 if(phase==='after'){assert.equal(state.overflow,false);if(view!=='forgot')assert.ok(await submit.isEnabled());}
 const id=[phase,lang,width,view].join('-');
 await page.screenshot({path:output+'/'+id+'.png',animations:'disabled',fullPage:true});
 results.push({id,...state});
 }catch(e){console.error(phase,lang,width,view,errors);throw e;}finally{await page.close()}
}
}finally{await browser.close()}
assert.equal(results.length,48);writeFileSync(output+'/matrix.json',JSON.stringify(results));console.log('Synthetic fixture screens:',results.length);
