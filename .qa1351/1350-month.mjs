// Offline family entitlement lab. Only the fixture service invokes trusted SQL functions.
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {priceSelection} from './1345-price.ts'
const host=process.env.PGHOST
assert(host && host===process.env.HOME && /^\/tmp\/[A-Za-z0-9.]+$/.test(host))
assert.equal(process.env.PGUSER,'postgres')
assert.equal(process.env.PGDATABASE,'bundle_fixture')
const args=['-X','-qAt','--no-password','-v','ON_ERROR_STOP=1']
function query(sql) {
  return execFileSync('psql',args,{input:sql,encoding:'utf8',timeout:12000}).trim()
}
assert.equal(query('select current_database(),inet_server_addr() is null;'),'bundle_fixture|t')
function lit(s) {
  assert.equal(typeof s,'string')
  assert(/^[a-zA-Z0-9_: .+-]{1,90}$/.test(s))
  return "'"+s+"'"
}
function jsonValue(v) {
  const raw=JSON.stringify(v)
  assert(raw && !/['\\\n\r]/.test(raw))
  return "'"+raw+"'::jsonb"
}
const at=t=>lit(t)+'::timestamptz'
const jan='2027-01-01 12:00+02'
const later='2027-01-10 12:00+02'
const readScalar=sql=>query('select '+sql+';')
const setTime=t=>query('update lab.test_clock set at_time='+at(t)+' where id;')
const makeItem=(id,amountMinor,kind='track',term='month',productId=id)=>({
  id,productId,kind,term,market:'EG',currency:'EGP',amountMinor,revision:1,rightsRevision:3,enabled:true
})
const catalog={
  items:[makeItem('a',20000),makeItem('b',30000),makeItem('b2',30000,'track','month','b'),
    makeItem('c',25000),makeItem('x',10000,'course','permanent'),makeItem('bot',5000,'assistant')],
  bundles:[{id:'joined',revision:1,eligibleIds:['a','b','c'],bps:2000}],
  coupons:['gift','half'].map((id,i)=>({id,revision:1,eligibleIds:['a','b','b2'],
    bps:i?5000:10000,person:null,code:i?'HALF':'GIFT',startsAtMs:Date.parse('2026-12-31T00:00:00Z'),
    endsAtMs:Date.parse('2028-01-01T00:00:00Z')})),
  audience:{a:{type:'self'},b:{type:'child',level:'L1'},b2:{type:'child',level:'L1'},
    c:{type:'self'},x:{type:'self'},bot:{type:'self'}}
}
query("insert into lab.catalog(id,snapshot) values(true,"+jsonValue(catalog)+");"+
  "insert into lab.test_clock(id,at_time) values(true,"+at(jan)+");"+
  "insert into lab.coupons(id,capacity) values('gift',50),('half',50);")
function child(parent,kid,level='L1',consent=true) {
  query('insert into lab.child_links(payer,child,level,consented,active) values('+
    [lit(parent),lit(kid),lit(level),String(consent),'true'].join(',')+');')
}
const revoke=(u,k)=>'update lab.child_links set active=false where payer='+lit(u)+' and child='+lit(k)+';'
const selectClock="(select at_time from lab.test_clock where id)"
// Keep the transaction open across the independent quote calculation, never across a browser interaction.
function session(name) {
  assert(/^[a-z0-9-]+$/.test(name))
  const p=spawn('psql',args,{env:{...process.env,PGAPPNAME:name},stdio:['pipe','pipe','inherit']})
  let done=false
  const input=createInterface({input:p.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]()
  const exit=new Promise(resolve=>p.on('close',resolve))
  p.stdin.on('error',()=>{})
  p.stdin.write("set lock_timeout='14s'; set statement_timeout='18s'; set idle_in_transaction_session_timeout='24s'; begin isolation level read committed;\n")
  async function one(sql){
    assert(!done)
    p.stdin.write(sql+'\n')
    const line=await input.next()
    assert(!line.done,'psql closed before the requested result')
    return line.value
  }
  async function end(commit=true){
    assert(!done)
    done=true
    p.stdin.end(commit?'commit;\n':'rollback;\n')
    assert.equal(await exit,0)
  }
  function stop(){if(!done && p.exitCode===null)p.kill()}
  return {one,end,stop}
}
// The confirmed order is the receipt of a prior choice, not a request for a new price.
// Read after lock_selection has taken sorted locks, even if the family link is now absent.
async function replayAfterLocks(s, u, ref) {
  const phase = await s.one(`select coalesce((select case
    when o.state='cancelled' then 'invalid'
    when o.state='active' then 'active'
    when exists (select 1 from lab.reviews r where r.order_id=o.id) then 'review'
    when lab.charge_unresolved(o.id) then 'pending'
    when o.state='expired' then 'expired'
    when o.state='offered' then 'price'
    when c.at_time >= o.payment_until then 'expired'
    when o.coupon_id is not null and not lab.holds_coupon(o.id,o.student,o.coupon_id) then 'invalid'
    when o.state='accepted' then 'accepted'
    else 'invalid' end
    from lab.orders o cross join lab.test_clock c
    where c.id and o.student=${u} and o.id=${ref}), 'invalid');`)
  return phase
}

let priceCalls=0
let sequence=0
// Targets and item selection only enter at initial selection. Confirmations use the saved order reference.
async function transact(s,payer,id,initial=null) {
  const u=lit(payer), ref=lit(id)
  // Generated references are unique across buyers. Serialize retries before inspecting ownership.
  if(initial) {
    const occupied=await s.one("do $$ begin perform pg_advisory_xact_lock(hashtext('lab.ref'),hashtext("+ref+")); end; $$;"+
      "select exists(select 1 from lab.orders where id="+ref+");")
    if(occupied==='t')return 'invalid'
    assert.equal(occupied,'f')
  }
  const map=initial?jsonValue(initial.targets):'NULL'
  const ticket=JSON.parse(await s.one("select coalesce((select jsonb_build_object('catalog',catalog,'at',at_time) "+
    'from lab.lock_selection('+[u,ref,map].join(',')+")),'null'::jsonb);"))
  if(!initial) {
    const phase=await replayAfterLocks(s,u,ref)
    if(phase==='accepted' && !ticket)return 'review'
    if(phase!=='price')return phase
  }
  if(!ticket)return initial?'invalid':'stale'
  let targets,selection
  if(initial){
    targets=initial.targets
    selection={ids:Object.keys(targets),code:initial.code}
  } else {
    const saved=JSON.parse(await s.one("select coalesce((select quote from lab.orders where student="+u+
      " and id="+ref+"),'null'::jsonb);"))
    if(!saved)return 'stale'
    targets=Object.fromEntries(saved.lines.map(l=>[l.id,l.beneficiaryId]))
    selection={ids:saved.lines.map(l=>l.id),code:saved.coupon?.code}
  }
  priceCalls++
  const quote=priceSelection(ticket.catalog,selection,{person:payer,market:'EG',currency:'EGP',nowMs:Date.parse(ticket.at)},targets)
  if(!quote.ok)return initial?'invalid':'stale'
  const time=at(ticket.at)
  const parts=[ref,u,jsonValue(quote),time]
  if(initial)parts.push(time+"+interval '20 minutes'")
  return s.one('select lab.'+(initial?'offer':'accept')+'('+parts.join(',')+');')
}
async function request(payer,id,initial=null){
  const s=session('fixture-'+(++sequence))
  try{
    let result=await transact(s,payer,id,initial)
    if(!initial && result==='stale') {
      // READ COMMITTED: a separate query under the locks sees a concurrent confirmation.
      const phase=await replayAfterLocks(s,lit(payer),lit(id))
      if(phase!=='price')result=phase
    }
    await s.end()
    return result
  }finally{s.stop()}
}
const expectOffer=async(payer,id,targets,code)=>assert.equal(await request(payer,id,{targets,code}),'offered',id)
const approve=async(payer,id,result='accepted')=>assert.equal(await request(payer,id),result,id)
const paySql=(payer,id,amount,paid)=>'lab.settle('+[lit(id),lit(payer),lit('proof-'+id),amount,"'EGP'",at(paid),selectClock].join(',')+')'
// Synthetic attempt and notice adapters, each SQL call commits before the next.
// A fulfilled callback is never fabricated from a browser confirmation.
function orderState(u,id){
  return readScalar('lab.order_status('+lit(u)+','+lit(id)+')')
}
function pendingAttempt(u,id){
  return readScalar('lab.pending_attempt('+lit(u)+','+lit(id)+')')
}
const startSql=(u,id,key)=>'from lab.start_attempt('+[u,id,key].map(lit).join(',')+') s'
function beginPayment(u,id,key){
  return JSON.parse(readScalar("to_jsonb(s) "+startSql(u,id,key)))
}
function firstAttempt(u,id,key){
  const row=beginPayment(u,id,key)
  assert.equal(row.created,true,id)
  assert.equal(row.state,'pending',id)
  assert(row.attempt_id)
  assert.equal(pendingAttempt(u,id),row.attempt_id)
  assert.equal(orderState(u,id),'pending')
  return row.attempt_id
}
function saveSql(ev,attempt,when,options={}){
  const {status='paid',verified=true,amount,currency='EGP',source='fake',
         merchant='merchant1',env='isolated',receipt}=options
  if(amount!==undefined) assert(Number.isSafeInteger(amount))
  assert.equal(typeof verified,'boolean')
  return 'lab.save_event('+[lit(ev),lit(attempt),receipt!==undefined?lit(receipt):'a.receipt',
    lit(status),amount??'a.amount',lit(currency),at(when),String(verified),lit(source),lit(merchant),lit(env)].join(',')+
    ') from lab.attempts a where a.attempt_id='+lit(attempt)
}
const appSql=ev=>'lab.apply_event('+lit(ev)+')'
function saveNotice(ev,attempt,when,options,expected='saved'){
  assert.equal(readScalar(saveSql(ev,attempt,when,options)),expected,ev)
}
function applyNotice(ev,expected='active'){
  assert.equal(readScalar(appSql(ev)),expected,ev)
}
const seeded=new Map()
function paid(payer,id,amount,when,expected='active'){
  const first=!seeded.has(id)
  if(first) seeded.set(id,firstAttempt(payer,id,'open-'+id))
  const attempt=seeded.get(id)
  saveNotice('ev-'+id,attempt,when,{amount},first?'saved':'duplicate')
  applyNotice('ev-'+id,expected)
}
const count=(table,id)=>Number(readScalar('count(*) from lab.'+table+' where order_id='+lit(id)))
const grants=id=>count('grants',id)
const lesson=(u,k,l,t,complete=true)=>readScalar('lab.lesson('+[lit(u),k?lit(k):'NULL',lit(l),at(t),complete].join(',')+')')
let cases=0
function pass(name){console.log('FAMILY_OK',++cases,name)}

query("insert into lab.samples(lesson_id,body,published) values "+
  "('adult','adult-only',true),('junior','child-only',true),('single','course-only',true),"+
  "('invisible','hidden',false),('version','wrong-version',true),('unknown','none',true),"+
  "('not-lesson','assistant',true),('grade','wrong-grade',true);"+
  "insert into lab.lesson_map(lesson_id,product_id,rights_revision,kind,level) values "+
  "('adult','a',3,'track',NULL),('junior','b',3,'track','L1'),('single','x',3,'course',NULL),"+
  "('invisible','a',3,'track',NULL),('version','a',4,'track',NULL),('grade','b',3,'track','L2'),"+
  "('not-lesson','bot',3,'track',NULL);")
const cust='family1', kid='junior1'
child(cust,kid);child(cust,'sibling');child('other','unrelated')
await expectOffer(cust,'before',{b:kid})
await approve(cust,'before')
assert.equal(lesson(cust,kid,'junior',jan),'')
paid(cust,'before',30000,jan)
assert.equal(lesson(cust,kid,'junior',jan),'child-only')
setTime(later)
await expectOffer(cust,'mixed',{a:cust,b:kid})
await approve(cust,'mixed')
assert.equal(lesson(cust,null,'adult',later),'')
paid(cust,'mixed',40000,later)
paid(cust,'mixed',40000,later)
assert.equal(count('captures','mixed'),1)
assert.equal(grants('mixed'),2)
assert.equal(readScalar("total_minor from lab.orders where id='mixed'"),'40000')
assert.equal(readScalar("bool_and((student,product_id) in (('family1','a'),('junior1','b'))) from lab.grants where order_id='mixed'"),'t')
pass('one-order-independent-entitlements')
assert.equal(lesson(cust,null,'adult',later),'adult-only')
assert.equal(lesson(cust,null,'adult','2027-02-10 12:00+02'),'')
assert.equal(lesson(cust,null,'adult','2027-01-10 11:59:59+02'),'')
assert.equal(lesson(cust,kid,'junior','2027-02-01 11:59:59+02'),'child-only')
assert.equal(lesson(cust,kid,'junior','2027-02-01 12:00+02'),'child-only')
assert.equal(lesson(cust,kid,'junior','2027-03-01 12:00+02'),'')
assert.equal(lesson(cust,null,'adult',later,false),'')
pass('calendar-boundaries-and-no-gap')
for(const [who,profile,which] of [[cust,null,'junior'],[cust,kid,'adult'],[cust,'sibling','junior'],
  [cust,'unrelated','junior'],['other',kid,'junior'],[cust,'absent','junior'],[cust,kid,'grade'],
  [cust,null,'unknown'],[cust,null,'invisible'],[cust,null,'version']]){
  assert.equal(lesson(who,profile,which,later),'')
}
pass('ownership-level-publication-and-revision')
// Neither an old quote nor a second capture may be created for a known result.
function receiptSnapshot(id) {
  return readScalar("jsonb_build_array(to_jsonb(o),(select jsonb_agg(c) from lab.captures c where c.order_id=o.id),"+
    "(select jsonb_agg(g order by g.student,g.product_id) from lab.grants g where g.order_id=o.id)) from lab.orders o where o.id="+lit(id))
}
const original = receiptSnapshot('mixed')
query("update lab.catalog set snapshot=jsonb_set(snapshot,'{items,0,amountMinor}','25000'::jsonb) where id;")
await approve(cust,'mixed','active')
await approve('unrelated','mixed','invalid')
paid(cust,'mixed',40000,later)
assert.equal(receiptSnapshot('mixed'),original)
assert.equal(lesson(cust,null,'adult',later),'adult-only')
assert.equal(lesson(cust,kid,'junior',later),'child-only')
await expectOffer('price2','confirm2',{c:'price2'})
await approve('price2','confirm2')
query("update lab.catalog set snapshot=jsonb_set(snapshot,'{items,3,amountMinor}','29000'::jsonb) where id;")
const acceptedBefore=receiptSnapshot('confirm2')
await approve('price2','confirm2','accepted')
assert.equal(receiptSnapshot('confirm2'),acceptedBefore)
assert.equal(grants('confirm2'),0)
query('update lab.catalog set snapshot='+jsonValue(catalog)+' where id;')
console.log('SAFE_REPLAY_OK')
const beforeRead=readScalar("jsonb_agg(to_jsonb(g) order by order_id,student) from lab.grants g where student='junior1'")
query(revoke(cust,kid))
assert.equal(lesson(cust,kid,'junior',later),'')
assert.equal(lesson(cust,null,'adult',later),'adult-only')
paid(cust,'mixed',40000,later)
assert.equal(readScalar("jsonb_agg(to_jsonb(g) order by order_id,student) from lab.grants g where student='junior1'"),beforeRead)
pass('revocation-after-activation-preserves-entitlement')
// After activation, a change in guardian changes who can read; the child's credit stays with the child.
await approve(cust,'mixed','active')
child('newparent',kid)
const protectedCalls=priceCalls, protectedReceipt=receiptSnapshot('mixed')
await approve(cust,'mixed','active')
await approve('newparent','mixed','invalid')
assert.equal(await request(cust,'mixed',{targets:{a:cust}}),'invalid')
assert.equal(await request('newparent','mixed',{targets:{b:kid}}),'invalid')
assert.equal(priceCalls,protectedCalls)
assert.equal(receiptSnapshot('mixed'),protectedReceipt)
console.log('NO_REPRICE_OK')
assert.equal(lesson('newparent',kid,'junior',later),'child-only')
assert.equal(lesson(cust,kid,'junior',later),'')
await expectOffer('newparent','next-term',{b:kid})
await approve('newparent','next-term')
paid('newparent','next-term',30000,later)
assert.equal(readScalar("previous_order_id from lab.lines where order_id='next-term'"),'mixed')
assert.equal(readScalar("starts_at='2027-03-01 12:00+02' and ends_at='2027-04-01 12:00+02' from lab.periods('junior1','b',true) where order_id='next-term'"),'t')
assert.equal(lesson('newparent',kid,'junior','2027-03-31 12:00+02'),'child-only')
assert.equal(lesson('newparent',kid,'junior','2027-04-01 12:00+02'),'')
assert.equal(lesson(cust,kid,'junior','2027-03-31 12:00+02'),'')
assert.equal(readScalar("jsonb_agg(to_jsonb(g) order by order_id,student) from lab.grants g where student='junior1' and order_id <> 'next-term'"),beforeRead)
assert.equal(grants('next-term'),1)
assert.equal(count('captures','next-term'),1)
console.log('TRANSFER_OK')

// Only this transaction overlays free windows. The original grants must never change.
child('siblingsP','older'); child('siblingsP','younger')
await expectOffer('siblingsP','pair-free',{b:'older',b2:'younger'})
await approve('siblingsP','pair-free')
paid('siblingsP','pair-free',60000,later)
assert.equal(count('captures','pair-free'),1)
assert.equal(grants('pair-free'),2)
assert.equal(query(`begin;
insert into lab.windows(id,scope,starts_at,ends_at) values
 ('siblings-break','platform','2027-01-14 12:00+02','2027-01-16 12:00+02');
select count(*)=2 and count(distinct x.k)=2 and bool_and(p.status='timed'
  and p.starts_at='2027-01-10 12:00+02' and p.ends_at='2027-02-12 12:00+02')
from (values ('older'),('younger')) x(k) cross join lateral lab.periods(x.k,'b',true) p
where p.order_id='pair-free';
rollback;`),'t')
console.log('FREE_SIBLINGS_OK')
assert.equal(query(`begin;
insert into lab.windows(id,scope,starts_at,ends_at) values
 ('new-guardian-break','platform','2027-03-05 12:00+02','2027-03-07 12:00+02');
select count(*)=3 and count(distinct p.order_id)=3 and bool_and(p.status='timed'
  and case p.order_id
    when 'before' then o.student='family1' and p.starts_at='2027-01-01 12:00+02' and p.ends_at='2027-02-01 12:00+02'
    when 'mixed' then o.student='family1' and p.starts_at='2027-02-01 12:00+02' and p.ends_at='2027-03-01 12:00+02'
    when 'next-term' then o.student='newparent' and p.starts_at='2027-03-01 12:00+02' and p.ends_at='2027-04-03 12:00+02'
    else false end)
from lab.periods('junior1','b',true) p join lab.orders o on o.id=p.order_id;
select lab.lesson('family1','junior1','junior','2027-04-02 12:00+02',true) is null
   and lab.lesson('newparent','junior1','junior','2027-04-02 12:00+02',true)='child-only'
   and lab.lesson('newparent','junior1','junior','2027-04-03 12:00+02',true) is null;
rollback;`),'t\nt')
assert.equal(readScalar('count(*) from lab.windows'),'0')
console.log('FREE_TRANSFER_OK')
export {query, lit, at, readScalar, request, paid, lesson, child, setTime, later, jan, catalog, grants, count, receiptSnapshot, expectOffer, approve, session, jsonValue, paySql}

import { setTimeout as wait } from "node:timers/promises"
async function blocked(tag,leftOp,rightOp,expected){
  const left=session('l-'+tag),right=session('r-'+tag)
  try {
    await leftOp(left)
    const result=rightOp(right).then(value=>({value}),error=>({error}))
    const check="exists(select 1 from pg_stat_activity a,pg_stat_activity b where a.application_name="+
      lit('l-'+tag)+" and b.application_name="+lit('r-'+tag)+" and a.pid=any(pg_blocking_pids(b.pid)))"
    const deadline=Date.now()+8500
    while(readScalar(check)!=='t'){
      assert(Date.now()<deadline,'expected a real lock wait: '+tag)
      await wait(35)
    }
    await left.end()
    const completed=await result
    if(completed.error)throw completed.error
    assert.equal(completed.value,expected,tag)
    await right.end()
    console.log('BLOCK_CONFIRMED',tag)
  }finally{left.stop();right.stop()}
}
// The selected window is wholly inside the PREVIOUS guardian's month.
assert.equal(query(`begin;
insert into lab.windows(id,scope,starts_at,ends_at) values
 ('prior-guardian-break','platform','2027-02-10 12:00+02','2027-02-12 12:00+02');
select count(*)=2 and count(distinct p.order_id)=2 and bool_and(p.status='timed' and
 case p.order_id
 when 'mixed' then o.student='family1' and p.starts_at='2027-02-01 12:00+02' and p.ends_at='2027-03-03 12:00+02'
 when 'next-term' then o.student='newparent' and p.starts_at='2027-03-03 12:00+02' and p.ends_at='2027-04-03 12:00+02'
 else false end)
from lab.periods('junior1','b',true) p join lab.orders o on p.order_id=o.id
where p.order_id in ('mixed','next-term');
rollback;`),'t')
console.log('FREE_CHAIN_OK')
await expectOffer('repeat1','parallel',{a:'repeat1'})
const beforeParallel=priceCalls
await blocked('confirm-twice',async s=>{
  assert.equal(await transact(s,'repeat1','parallel'),'accepted')
  // The first writer changes the price in its own transaction. No other reader can see either change early.
  assert.equal(await s.one("update lab.catalog set snapshot=jsonb_set(snapshot,'{items,0,amountMinor}','26000'::jsonb) where id; select 1;"),'1')
},s=>transact(s,'repeat1','parallel'),'accepted')
assert.equal(priceCalls,beforeParallel+1)
assert.equal(readScalar("total_minor=20000 and state='accepted' from lab.orders where id='parallel'"),'t')
assert.equal(readScalar("snapshot#>>'{items,0,amountMinor}' from lab.catalog where id"),'26000')
query('update lab.catalog set snapshot='+jsonValue(catalog)+' where id;')
paid('repeat1','parallel',20000,later)
assert.equal(grants('parallel'),1)
assert.equal(count('captures','parallel'),1)
console.log('CONCURRENT_ACCEPT_OK')

export {orderState,pendingAttempt,beginPayment,firstAttempt,saveNotice,applyNotice,saveSql,appSql,startSql,blocked,transact,revoke}
