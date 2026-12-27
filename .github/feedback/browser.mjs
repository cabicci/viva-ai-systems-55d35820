import {chromium} from 'playwright';
import {strict as assert} from 'node:assert';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
const output=process.argv[2], results=[];
const browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true,args:['--disable-background-networking','--no-proxy-server']});
try{
for(const phase of ['before','after'])for(const lang of ['ar-EG','en','ar-MSA','ar-Gulf'])for(const width of [390,1366])for(const view of ['price','unknown']){
 const page=await browser.newPage({viewport:{width,height:width===390?844:820},serviceWorkers:'block'});
 page.setDefaultTimeout(6500);
 const errors=[];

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
 await page.goto('https://fixture.invalid/?lang='+lang+'&view='+view);
 const trigger=lang==='en'?'Confirm checkout':'تأكيد الطلب';
 await page.getByRole("button",{name:trigger,exact:true}).click();
 const box=page.getByRole("dialog");
 const select=box.getByRole("combobox");
 await select.locator('option[value="instapay"]:not([disabled])').waitFor({state:'attached'});
 await select.selectOption("instapay");
 const copy=await page.evaluate(()=>window.preview);
 await box.getByRole("button",{name:copy.quote,exact:true}).click();
 await box.getByRole("button",{name:trigger,exact:true}).click();
 const alert=box.locator('p[role="alert"]');
 await alert.waitFor({state:'visible'});
 await alert.scrollIntoViewIfNeeded();
 await page.evaluate(()=>document.fonts.ready);
 const expected=copy[view==='price'?'price':phase];
 assert.ok(expected);assert.equal((await alert.innerText()).trim(),expected);
 assert.equal(await page.evaluate(()=>window.count),1); assert.equal(await page.evaluate(()=>Boolean(window.bad)),false);
 assert.equal(await box.getAttribute('dir'),lang==='en'?'ltr':'rtl');
 assert.ok(await alert.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 assert.deepEqual(errors,[]);
 const name=[phase,view,lang,width].join('-');
 await page.screenshot({path:output+'/'+name+'.png',animations:'disabled'});
 results.push({phase,lang,width,view,name,expected});
 }catch(err){
 console.error(JSON.stringify({phase,view,lang,width,errors}));
 writeFileSync(output+'/matrix.json',JSON.stringify(results));
 if(!page.isClosed()) await page.screenshot({path:output+'/failed.png',animations:'disabled'}).catch(()=>{});
 throw err;
 }finally{await page.close()}
}
}finally{await browser.close()}
assert.equal(results.length,32);
writeFileSync(output+'/matrix.json',JSON.stringify(results));console.log('Synthetic checkout states:',results.length);
