import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import postgres from 'postgres'
import {accountDeletionSchemaSql} from '../src/lib/__tests__/fixtures/account-deletion-db.ts'
import {purgeLiveFinancialAccount} from '../supabase/functions/_shared/account-lifecycle-live.ts'
const root='.receipt-lab/'
const read=f=>readFileSync(f,'utf8')
const expected=JSON.parse(read(root+'inventory.json'))
const extra=['campaign_manual_time_awards','campaign_stripe_renewals']
const common={path:'/sock/.s.PGSQL.5432',database:'sample',max:1,prepare:false,onnotice:()=>{},connect_timeout:8}
const admin=postgres({...common,user:'labroot'})
const db=postgres({...common,user:'postgres'})
let step='init', seq=0
const q=async s=>db.unsafe(s).simple()
const val=async s=>(await q('select '+s+' as value'))[0].value
const uid=i=>'e0000000-0000-4000-8000-'+String(i).padStart(12,'0')
const u=uid(1), o=uid(2), r=uid(3), good=uid(4), normal=uid(5), receipt=o+'/'+r, customer='cus_SyntheticOnly'
const guard='LC09_UNCLASSIFIED_FINANCIAL_TABLE'
const prev='public.commerce_previous_lc09_complete_financial_purge'
const helper='public.lc09_assert_financial_tables_classified'
const claim='lc09_claim_live_financial_purge', renew='lc09_renew_live_lifecycle_lease', finish='lc09_complete_financial_purge'
async function getBody(name){
 const rows=await q("select p.prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname||'.'||p.proname='"+name+"'")
 assert.equal(rows.length,1);return rows[0].prosrc
}
async function inventory(candidate=false){
 const rows=await q(`select c.table_name as t, string_agg(c.column_name,',' order by c.column_name) as names
 from information_schema.columns c join information_schema.tables t using(table_schema,table_name)
 where c.table_schema='billing' and t.table_type='BASE TABLE' and c.column_name in ('user_id','intended_user_id','parent_id','legacy_user_id')
 group by 1 order by 1`)
 assert.equal(rows.length,39)
 assert.deepEqual(Object.fromEntries(rows.map(x=>[x.t,x.names.split(',')])),expected.owned)
 const b=await getBody(candidate?helper:prev)
 const arrays=[...b.matchAll(/(?:v_owned(?: constant text\[\])?:=|v_linked(?: constant text\[\])?:=|v_linked\|\|)ARRAY\[([^\]]+)\]/g)]
 assert.equal(arrays.length,3)
 const classified=arrays.flatMap(a=>[...a[1].matchAll(/'([a-z_0-9]+)'/g)].map(m=>m[1])).sort()
 assert.deepEqual(classified,expected.classified);assert.equal(classified.length,47)
 assert.deepEqual(rows.map(x=>x.t).filter(k=>!classified.includes(k)).sort(),extra)
 const rights=await q(`select c.relname name, c.relowner=current_user::regrole::oid as own,
 c.relrowsecurity as rls, c.relforcerowsecurity as forced, has_table_privilege(c.oid,'SELECT') and has_table_privilege(c.oid,'DELETE') as can
 from pg_class c where c.relnamespace='billing'::regnamespace and c.relkind='r'`)
 for(const x of rows){const a=rights.find(y=>y.name===x.t);assert(a?.own && !a.forced && a.can && a.rls===(x.t!=='legacy_subscription_import_audit'))}
 for(const [id,t] of Object.entries(expected.fn)){
  const rows=await q(`select encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') h,p.prosecdef d,p.proowner=current_user::regrole::oid as own,p.proconfig cfg,
    has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE') as general,
    has_function_privilege('service_role',p.oid,'EXECUTE') svc from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname||'.'||p.proname='${id}'`)
  assert.equal(rows.length,1);const a=rows[0];assert(a.d&&a.own&&!a.general&&a.svc===t.svc ,id)
  const changed=[prev,"public.commerce_previous_lc09_claim_financial_purge","public."+renew]
  if(candidate && changed.includes(id)){assert.notEqual(a.h,t.hash);assert((await getBody(id)).includes(helper))}else assert.equal(a.h,t.hash,id)
  assert.deepEqual(a.cfg,t.settings)
 }
 console.log('inventory',rows.length,classified.length,rows.length-extra.length,classified.filter(k=>!(k in expected.owned)).length,'role+function parity',Object.keys(expected.fn).length)
}
async function prepare(){
 await admin.unsafe("CREATE ROLE postgres LOGIN NOSUPERUSER BYPASSRLS; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; GRANT anon,authenticated,service_role TO postgres; ALTER DATABASE sample OWNER TO postgres;").simple()
 assert(await val("(current_setting('server_version_num')::int/10000=17 and current_user='postgres' and (select not rolsuper and rolbypassrls from pg_roles where rolname=current_user))"))
 const steps=accountDeletionSchemaSql(true)
 assert(steps[0].startsWith("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;"))
 steps[0]=steps[0].slice(steps[0].indexOf('CREATE SCHEMA auth;'))
 for(const sql of steps){step='foundation-'+(++seq);await q(sql)}
 step='storage'
 await q("CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text,owner_id text);")
 for(const p of expected.source){step='base-'+(++seq);await q(read(p))}
 step='additions';await q(read(root+'setup.sql'))
 await q("select set_config('request.jwt.claim.role','service_role',false)")
 step='inventory';await inventory()
}
async function seed(){
 await q(`
 UPDATE billing.account_deletion_control SET enabled=true,financial_purge_enabled=true,
 financial_retention_reference='OWNER-FINANCIAL-15D-01',crm_retention_reference='synthetic-crm',release_reference='synthetic-release',responder_reference='synthetic-responder';
 INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ('${good}','control@example.test',now()),('${normal}','ordinary@example.test',now());
 INSERT INTO billing.account_deletion_requests(user_id) VALUES ('${u}'),('${normal}');
 INSERT INTO billing.account_deletion_lifecycle(user_id,stage,completed_at,financial_retention_reference,crm_retention_reference,release_reference) VALUES ('${u}','complete',now(),'OWNER-FINANCIAL-15D-01','synthetic-crm','synthetic-release');
 INSERT INTO billing.gateway_customers(user_id,gateway_code,gateway_customer_id,status,metadata,stripe_environment) VALUES ('${u}','stripe_us_live','${customer}','active','{"mode":"live"}','live');
 INSERT INTO billing.commerce_orders(id,user_id,recipient_email,package,billing_interval,original_minor,final_minor,currency,method,review_status,request_key,parameters)
 VALUES ('${o}','${u}','','pro','month',1,1,'EGP','instapay','confirmed','synthetic-order-${o}','{}'),
 ('${uid(6)}','${good}','','pro','month',1,1,'EGP','instapay','confirmed','synthetic-order-${uid(6)}','{}');
 INSERT INTO billing.commerce_receipts(id,order_id,user_id,storage_path,mime,size_bytes,digest) VALUES ('${r}','${o}','${u}','${receipt}','image/png',1,repeat('a',64));
 INSERT INTO storage.objects(bucket_id,name) VALUES ('commerce-receipts','${receipt}');
 INSERT INTO billing.commerce_entitlements(id,user_id,package,order_id,starts_at,ends_at) VALUES ('${uid(7)}','${good}','pro','${uid(6)}',now(),now()+interval '1 month');
 INSERT INTO billing.free_access_windows(id,title,targets,starts_at,ends_at) VALUES ('${uid(8)}','Sample',ARRAY['pro'],now(),now()+interval '1 day');
 INSERT INTO billing.campaign_manual_time_awards(window_id,entitlement_id,user_id,package,old_end,new_end,frozen_entitlement_id)
 VALUES ('${uid(8)}','${uid(7)}','${good}','pro',now()+interval '2 days',now()+interval '3 days','${uid(7)}');
 INSERT INTO billing.campaign_stripe_renewals(window_id,user_id,scope,subscription_id,customer_id,invoice_id,campaign_end,paid_end,gift_end)
 VALUES ('${uid(8)}','${good}','academic','sub_sample','cus_control','in_sample',now()+interval '1 day',now()+interval '2 days',now()+interval '3 days');
 INSERT INTO billing.subscriptions(user_id,access_state,billing_state,market_code,currency_code,billing_interval,idempotency_key,current_period_start,current_period_end) VALUES ('${good}','paid_active','active','EG','EGP','month','synthetic-sub',now(),now()+interval '1 month');
 INSERT INTO billing.monetary_credit_ledger(user_id,entry_type,amount_minor,currency_code,balance_after_minor,source_type,idempotency_key,occurred_at) VALUES ('${good}','grant',320,'EGP',320,'synthetic','synthetic-m',now());
 INSERT INTO billing.ai_credit_ledger(user_id,entry_type,credit_units,balance_after,source_type,idempotency_key,occurred_at) VALUES ('${good}','grant',41,41,'synthetic','synthetic-a',now());
 INSERT INTO billing.account_checkout_attempts(user_id,idempotency_key,parameters) VALUES ('${good}','synthetic-a1','{}');
 INSERT INTO billing.coupon_definitions(id,coupon_code,campaign_key,discount_type,discount_value,applicable_plan_keys,status,valid_from,valid_to) VALUES ('${uid(10)}','SAMPLE10','synthetic-window','percent',10,ARRAY['pro'],'active',now(),now()+interval '1 day');
 INSERT INTO billing.purchase_coupon_reservations(user_id,coupon_definition_id,idempotency_key) VALUES ('${good}','${uid(10)}','synthetic-reservation');
 INSERT INTO billing.commerce_grants(id,user_id,package,reason,request_key,parameters) VALUES ('${uid(11)}','${good}','pro','synthetic grant','synthetic-grant','{}');
 INSERT INTO billing.commerce_receipts(id,order_id,user_id,storage_path,mime,size_bytes,digest) VALUES ('${uid(12)}','${uid(6)}','${good}','${uid(6)}/${uid(12)}','image/png',2,repeat('b',64));
 INSERT INTO storage.objects(bucket_id,name) VALUES ('commerce-receipts','${uid(6)}/${uid(12)}');
 UPDATE billing.account_deletion_lifecycle SET completed_at=now()-interval '361 hours' WHERE user_id='${u}';`)
 assert(await val("(select enabled and financial_purge_enabled from billing.account_deletion_control) and billing.lc09_financial_expired('"+u+"') and billing.lc09_live_financial_holds('"+u+"')='[]'::jsonb"))
}
async function rights(){
 const entries=['commerce_orders','commerce_receipts','commerce_entitlements','commerce_grants','subscriptions','monetary_credit_ledger','ai_credit_ledger','account_checkout_attempts','purchase_coupon_reservations',...extra]
 const control=await q(entries.map(n=>"select '"+n+"' as name,to_jsonb(z) as row from billing."+n+" z where user_id='"+good+"'").join(' union all '))
 assert.equal(control.length,entries.length)
 const c=Object.fromEntries(Array.from(control,x=>[x.name,x.row]))
 assert.equal(Object.keys(c).length,entries.length)
 assert.equal(c.monetary_credit_ledger.balance_after_minor,320);assert.equal(c.ai_credit_ledger.balance_after,41)
 assert(c.subscriptions.current_period_end && c.purchase_coupon_reservations.status==='reserved')
 assert.equal(await val("exists(select 1 from storage.objects where name='"+uid(6)+"/"+uid(12)+"')"),true)
 return c
}
async function driftSeen(){
 assert(await val("exists(select 1 from information_schema.columns where table_schema='billing' and table_name='synthetic_unknown' and column_name='user_id') and not exists(select 1 from billing.synthetic_unknown)"))
}
let names
async function snapshot(){
 names??=Array.from(await q("select quote_ident(schemaname)||'.'||quote_ident(tablename) id from pg_tables where schemaname in ('billing','storage','auth','public') order by 1"),x=>x.id)
 const rows=await q(names.map(n=>"select '"+n+"' as name,count(*)::int as count,encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(z) order by to_jsonb(z)::text)::text,'[]'),'UTF8')),'hex') as h from "+n+" z").join(" union all "))
 return Object.fromEntries(Array.from(rows,r=>[r.name,[r.count,r.h]]))
}
const lease=async()=> (await q("select stage, financial_purged_at is not null as done,financial_lease_token is null and financial_lease_until is null as free from billing.account_deletion_lifecycle where user_id='"+u+"'"))[0]
async function markTwo(name){
 const original=await getBody(name)
 const token="'account_deletion_requests','account_deletion_lifecycle'"
 assert.equal(original.split(token).length,2)
 const addition=",'"+extra.join("','")+"'"
 await q(`do $lab$ declare d text; begin select pg_get_functiondef(p.oid) into strict d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname||'.'||p.proname='${name}';
 execute replace(d,$needle$${token}$needle$,$mark$${token}${addition}$mark$); end $lab$;`)
 assert.equal(await getBody(name),original.replace(token,token+addition))
}
const drift=()=>q('CREATE TABLE billing.synthetic_unknown(user_id uuid)')
const guardReason=e=>assert(e?.code==='P0001' && e.message.startsWith(guard+': '), 'unexpected refusal '+(e?.code??'none'))
async function invoke(name,user,token,phase){
 const args=["'"+user+"'::uuid"]
 if(token){assert.match(token,/^[0-9a-f-]{36}$/);args.push("'"+token+"'::uuid",typeof phase==='boolean'?String(phase):"'"+phase+"'::text")}
 await q("SAVEPOINT one_rpc")
 try {
  const rows=await q("select public."+name+"("+args.join(",")+") as result")
  await q("RELEASE SAVEPOINT one_rpc")
  return rows[0].result
 }catch(e){await q("ROLLBACK TO SAVEPOINT one_rpc; RELEASE SAVEPOINT one_rpc");throw e}
}
async function exercise(mode,fix){
 const prefix=fix?'candidate':'base'
 step=prefix+'-'+mode;await q('SAVEPOINT scenario')
 const before=await snapshot();assert.deepEqual(before,initial)
 const effects=[],events=[]
 let removed=false
 if(mode==='ordinary'){
  const d=await invoke('lc09_claim_live_deletion',normal)
  assert.equal(d.stage,'blocked');assert(d.lease_token)
  const r=await invoke(renew,normal,d.lease_token,'deletion')
  assert.equal(r.phase,'deletion');assert.equal(r.lease_token,d.lease_token)
  assert.deepEqual(r.holds,[]);assert(Date.parse(r.lease_until)>Date.parse(r.server_time))
  // Stop at the shared boundary. No removal of an identity.
 } else {
  if(mode!=='unknown')await markTwo(fix?helper:prev)
  const later=mode==='late'||mode==='direct'
  const deps={
   async rpc(name,args){
    assert.equal(args.p_user_id,u)
    assert([claim,renew,finish].includes(name))
    const stage=name===finish?(args.p_release?'release':'complete'):name===claim?'claim':'renew'
    let v
    try{v=await invoke(name,u,args.p_lease_token,name===finish?(args.p_release??false):args.p_phase)}
    catch(e){events.push(stage+'-refused');throw e}
    events.push(stage)
    if(name===claim){
      assert.equal(v.stage,'financial_due');assert(v.lease_token);assert.deepEqual(v.holds,[])
      if(later){await drift();await driftSeen()}
    }
    return v
   },
   async stripe(path,opts={}){
    const method=opts.method??'GET';effects.push(method)
    assert(path.includes(customer))
    if(path==='/customers/'+customer){
     assert(['GET','DELETE'].includes(method))
     if(method==='DELETE')removed=true
     return removed?{id:customer,object:'customer',deleted:true}:{id:customer,object:'customer',livemode:true,metadata:{user_id:u,environment:'live'}}
    }
    assert(method==='GET'&&path.includes('?'));return {object:'list',data:[],has_more:false}
   },
   async removeStorage(objects,financial,validate){
    effects.push('STORAGE');assert.equal(financial,true)
    assert.deepEqual(objects,[{bucket:'commerce-receipts',name:receipt}])
    await validate();effects.push('REMOVE')
    const gone=await q("delete from storage.objects where bucket_id='commerce-receipts' and name='"+receipt+"' returning name")
    assert.equal(gone.length,1)
   }
  }
  let err,result
  if(mode==='direct'){
   const a=await deps.rpc(claim,{p_user_id:u})
   const req={p_user_id:u,p_lease_token:a.lease_token,p_release:false}
   try{await deps.rpc(finish,req)}catch(e){err=e}
   await deps.rpc(finish,{...req,p_release:true})
  }else{
   try{result=await purgeLiveFinancialAccount(u,deps)}catch(e){err=e}
  }
  if(later)await driftSeen()
  const s=await lease()
  assert(s?.free);assert.equal(s.done,mode==='healthy')
  if(mode==='healthy'){
   if(err)throw err
   assert.equal(result?.stage,'financial_purged')
   assert(events.includes('complete'))
   for(const t of ['commerce_orders','commerce_receipts','gateway_customers'])
    assert(await val("not exists(select 1 from billing."+t+" where user_id='"+u+"')"))
  }else{
   guardReason(err)
   assert(later?err.message.endsWith(': synthetic_unknown'):extra.some(t=>err.message.endsWith(': '+t)))
   assert(!result && !events.includes('complete'))
  }
  if(fix&&mode!=='healthy'){
   assert.deepEqual(effects,[])
   assert.deepEqual(events,mode==='unknown'?['claim-refused']:['claim',mode==='late'?'renew-refused':'complete-refused','release'])
   assert.deepEqual(await snapshot(),before)
  }else{
   assert.equal(effects[0],'GET');assert(effects.filter(x=>x==='GET').length>0)
   assert.equal(effects.filter(x=>x==='DELETE').length,1)
   assert.equal(effects.filter(x=>x==='REMOVE').length,1)
   assert.equal(effects.filter(x=>x==='STORAGE').length,1)
   if(!fix){assert.equal(events[0],'claim');assert.equal(events[1],'renew');assert.equal(events.at(-2),'complete-refused');assert.equal(events.at(-1),'release')}
  }
  const after=await snapshot()
  for(const t of [...extra,'commerce_entitlements','free_access_windows','subscriptions','monetary_credit_ledger','ai_credit_ledger','commercial_purchases','account_checkout_attempts'])assert.deepEqual(after['billing.'+t],before['billing.'+t])
  console.log(step,JSON.stringify({reads:effects.filter(x=>x==='GET').length,deletes:effects.filter(x=>x==='DELETE').length,storage:effects.filter(x=>x==='STORAGE').length,files:effects.filter(x=>x==='REMOVE').length,refused:events.find(x=>x.endsWith('-refused')),guard:!!err,first:events[0],last:events.at(-1),done:s.done,free:s.free}))
 }
 assert.deepEqual(await rights(),ctrl)
 await q('ROLLBACK TO SAVEPOINT scenario; RELEASE SAVEPOINT scenario')
 assert(await val("to_regclass('billing.synthetic_unknown') is null"))
 assert.deepEqual(await snapshot(),initial)
 console.log(step,'passed')
}
let initial, ctrl
try{
 await prepare()
 step='seed';await q('BEGIN');await seed();initial=await snapshot();ctrl=await rights();assert(await val("exists(select 1 from billing.account_deletion_lifecycle where user_id='"+u+"' and financial_due_at=completed_at+interval '360 hours' and financial_due_at<=now())"))
 for(const mode of ['unknown','late','ordinary'])await exercise(mode,false)
 step='candidate'
 await q(read(root+'candidate.txt'))
 await inventory(true)
 assert(await val("not exists(select 1 from (values ('anon'),('authenticated'),('service_role')) x(r) where has_function_privilege(r::name,'"+helper+"()','EXECUTE'))"))
 assert.deepEqual(await snapshot(),initial)
 for(const mode of ['unknown','late','healthy','direct','ordinary'])await exercise(mode,true)
 await q('ROLLBACK');console.log('SYNTHETIC COMPLETE 3+5')
}catch(e){
 const kind=String(e.code??e.name)
 const categories={'23503':'reference','23505':'duplicate','23514':'condition','42703':'column','42P01':'table','42883':'function','42501':'permission','P0001':'rule','ERR_ASSERTION':'comparison'}
 console.error('Stopped at',step,'table',Object.hasOwn(expected.owned,e.table_name)?e.table_name:'-', 'class',categories[kind]??'other','code',/^(?:[0-9A-Z]{5}|ERR_ASSERTION)$/.test(kind)?kind:'unknown','pos',Number(e.position)||0,'line',String(e.stack).match(/run[.]mjs:\d+:\d+/)?.[0]??'-')
 process.exitCode=1
}finally{await db.end({timeout:3});await admin.end({timeout:3})}
