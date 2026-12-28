// Offline family entitlement lab. Only the fixture service invokes trusted SQL functions.
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {setTimeout as wait} from 'node:timers/promises'
import {priceSelection} from './1345-price.ts'
const host=process.env.PGHOST
assert(host && host===process.env.HOME && /^\/tmp\/[A-Za-z0-9.]+$/.test(host))
assert.equal(process.env.PGUSER,'postgres')
assert.equal(process.env.PGDATABASE,'family_fixture')
const args=['-X','-qAt','--no-password','-v','ON_ERROR_STOP=1']
function query(sql) {
  return execFileSync('psql',args,{input:sql,encoding:'utf8',timeout:12000}).trim()
}
assert.equal(query('select current_database(),inet_server_addr() is null;'),'family_fixture|t')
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
let sequence=0
// Targets and item selection only enter at initial selection. Confirmations use the saved order reference.
async function transact(s,payer,id,initial=null) {
  const u=lit(payer), ref=lit(id)
  const map=initial?jsonValue(initial.targets):'NULL'
  const ticket=JSON.parse(await s.one("select coalesce((select jsonb_build_object('catalog',catalog,'at',at_time) "+
    'from lab.lock_selection('+[u,ref,map].join(',')+")),'null'::jsonb);"))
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
    const result=await transact(s,payer,id,initial)
    await s.end()
    return result
  }finally{s.stop()}
}
const expectOffer=async(payer,id,targets,code)=>assert.equal(await request(payer,id,{targets,code}),'offered',id)
const approve=async(payer,id,result='accepted')=>assert.equal(await request(payer,id),result,id)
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
  return 'lab.fixture_notice('+[lit(ev),lit(attempt),receipt!==undefined?lit(receipt):'a.receipt',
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
  saveNotice('ev-'+id,attempt,when,{amount},readScalar("exists(select from lab.events where event_id="+lit('ev-'+id)+")")==='t'?'duplicate':'saved')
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
const beforeRead=readScalar("jsonb_agg(to_jsonb(g) order by order_id,student) from lab.grants g where student='junior1'")
query(revoke(cust,kid))
assert.equal(lesson(cust,kid,'junior',later),'')
assert.equal(lesson(cust,null,'adult',later),'adult-only')
paid(cust,'mixed',40000,later)
assert.equal(readScalar("jsonb_agg(to_jsonb(g) order by order_id,student) from lab.grants g where student='junior1'"),beforeRead)
pass('revocation-after-activation-preserves-entitlement')
child('fam2','first');child('fam2','second')
const both={b:'first',b2:'second'}
await expectOffer('fam2','siblings',both,'HALF')
assert.equal(readScalar("quote->>'originalMinor' from lab.orders where id='siblings'"),'60000')
assert.equal(readScalar("quote->>'bundleDiscountMinor' from lab.orders where id='siblings'"),'0')
await approve('fam2','siblings')
paid('fam2','siblings',30000,later)
assert.equal(count('uses','siblings'),1)
assert.equal(count('captures','siblings'),1)
assert.equal(grants('siblings'),2)
for(const id of Object.values(both))assert.equal(lesson('fam2',id,'junior',later),'child-only')
assert.equal(lesson('fam2',null,'junior',later),'')
pass('two-siblings-one-receipt-one-coupon')
query(revoke('fam2','first'))
assert.equal(lesson('fam2','first','junior',later),'')
assert.equal(lesson('fam2','second','junior',later),'child-only')
pass('one-child-loses-link-independently')
child('bad','level2','L2');child('bad','denied','L1',false);child('bad','allowed')
for(const [i,targets] of [{a:'bad',b:'not-linked'},{a:'bad',b:'denied'},{a:'bad',b:'level2'},
  {a:'allowed'},{b:'bad'},{b:'allowed',b2:'allowed'}].entries()){
  assert.equal(await request('bad','bad-order-'+i,{targets}),'invalid')
}
assert.equal(readScalar("count(*) from lab.orders where student='bad'"),'0')
pass('reject-whole-invalid-orders')
child('fam3','kid3')
await expectOffer('fam3','withdrawn',{a:'fam3',b:'kid3'},'HALF')
await approve('fam3','withdrawn')
seeded.set('withdrawn',firstAttempt('fam3','withdrawn','open-withdrawn'))
query("update lab.child_links set consented=false where child='kid3';")
for(let i=0;i<2;i++)paid('fam3','withdrawn',20000,later,'review')
assert.equal(count('reviews','withdrawn'),1)
assert.equal(count('uses','withdrawn'),1)
assert.equal(count('captures','withdrawn'),0)
assert.equal(grants('withdrawn'),0)
assert.equal(lesson('fam3',null,'adult',later),'')
pass('consent-revoked-before-receipt-review-once')
await expectOffer('buyer','canceled',{a:'buyer'})
await approve('buyer','canceled')
assert.equal(readScalar("lab.cancel('canceled','buyer',"+selectClock+")"),'cancelled')
assert.equal(lesson('buyer',null,'adult',later),'')
pass('cancelled-order-not-a-grant')
await expectOffer('learner','single-course',{x:'learner'})
await approve('learner','single-course')
paid('learner','single-course',10000,later)
assert.equal(lesson('learner',null,'single','2037-02-01 12:00+02'),'course-only')
assert.equal(lesson('learner',null,'adult',later),'')
await expectOffer('learner','assistant',{bot:'learner'})
await approve('learner','assistant')
paid('learner','assistant',5000,later)
assert.equal(lesson('learner',null,'not-lesson',later),'')
pass('permanent-course-and-assistant-scope')
child('guest','guest-child')
await expectOffer('guest','invited',{a:'guest',b:'guest-child'},'GIFT')
await approve('guest','invited','active')
assert.equal(grants('invited'),2)
assert.equal(count('uses','invited'),1)
assert.equal(count('captures','invited'),0)
assert.equal(lesson('guest','guest-child','junior',later),'child-only')
assert.equal(lesson('guest',null,'adult',later),'adult-only')
pass('waiver-no-capture')

child('swap','older')
child('swap','younger')
await expectOffer('swap','switch',{b:'older'})
const saved=JSON.parse(readScalar("quote from lab.orders where id='switch'"))
const swapped={...saved,lines:saved.lines.map(x=>({...x,beneficiaryId:'younger'}))}
const forgery=session('swap-case')
try{
  assert.equal(await forgery.one("select count(*) from lab.lock_selection('swap','switch',NULL);"),'1')
  assert.equal(await forgery.one("select lab.accept('switch','swap',"+jsonValue(swapped)+","+selectClock+");"),'stale')
  await forgery.end()
}finally{forgery.stop()}
assert.equal(readScalar("state from lab.orders where id='switch'"),'offered')
assert.equal(grants('switch'),0)
pass('beneficiary-swap-same-price')
child('retry','linked')
await expectOffer('retry','atomic',{a:'retry',b:'linked'})
await approve('retry','atomic')
seeded.set('atomic',firstAttempt('retry','atomic','open-atomic'))
saveNotice('ev-atomic',seeded.get('atomic'),later,{amount:40000})
// Inject a failure during the second grant. The test hook is transaction-local.
query("begin; create function lab.stop_grant() returns trigger language plpgsql as $$ begin "+
  "if new.order_id='atomic' and exists (select from lab.grants where order_id=new.order_id) then raise exception 'LAB_INJECTED'; end if; return new; end; $$;"+
  "create trigger break_grant before insert on lab.grants for each row execute function lab.stop_grant();"+
  "do $$ begin begin perform "+appSql('ev-atomic')+"; "+
  "raise exception 'MISSING_TEST_FAULT'; exception when raise_exception then "+
  "if SQLERRM<>'LAB_INJECTED' then raise; end if; end; "+
  "if exists(select from lab.grants where order_id='atomic') or exists(select from lab.captures where order_id='atomic')"+
  " or not exists(select from lab.orders where id='atomic' and state='accepted') then raise exception 'PARTIAL_RESULT'; end if; end; $$; rollback;")
paid('retry','atomic',40000,later)
paid('retry','atomic',40000,later)
assert.equal(count('captures','atomic'),1)
assert.equal(grants('atomic'),2)
pass('partial-error-rollback-and-retry')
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
child('guardian1','same')
child('guardian2','same')
await expectOffer('guardian1','priority',{a:'guardian1',b:'same'})
await expectOffer('guardian2','competing',{b:'same',c:'guardian2'})
await blocked('shared-child',async s=>assert.equal(await transact(s,'guardian1','priority'),'accepted'),
    s=>transact(s,'guardian2','competing'),'busy')
assert.equal(grants('competing'),0)
// A second guardian can succeed only after a definitive failure and expiry.
// A contradictory success on the earlier attempt must be retained for review.
seeded.set('priority',firstAttempt('guardian1','priority','open-priority'))
saveNotice('first-rejected',seeded.get('priority'),later,{status:'failed'})
applyNotice('first-rejected','failed')
const after='2027-01-10 12:21+02'
setTime(after)
await expectOffer('guardian2','later-one',{b:'same',c:'guardian2'})
await approve('guardian2','later-one')
seeded.set('later-one',firstAttempt('guardian2','later-one','open-later-one'))
paid('guardian1','priority',40000,later,'review')
paid('guardian2','later-one',44000,after)
assert.equal(count('reviews','priority'),1)
assert.equal(grants('priority'),0)
assert.equal(grants('later-one'),2)
pass('competing-guardians-late-proof')
child('person1','person2');child('person2','person1')
await expectOffer('person1','opposite1',{a:'person1',b:'person2'})
await expectOffer('person2','opposite2',{a:'person2',b:'person1'})
await blocked('reverse-parties',async s=>assert.equal(await transact(s,'person1','opposite1'),'accepted'),
  s=>transact(s,'person2','opposite2'),'accepted')
pass('ordered-person-locks')
for(const change of ['consent','price','time']){
  const payer='race-'+change,id='order-'+change,profile='profile-'+change
  child(payer,profile)
  await expectOffer(payer,id,{a:payer,b:profile})
  const op=change==='consent'?revoke(payer,profile):change==='price'?
    "update lab.catalog set snapshot=jsonb_set(snapshot,'{items,0,amountMinor}','25000'::jsonb) where id;":
    "update lab.test_clock set at_time=at_time+interval '20 minutes' where id;"
  await blocked('after-'+change,async s=>{
    assert.equal(await s.one('do $$ begin perform lab.lock_student('+lit(payer)+'); end; $$;'+op+'select 1;'),'1')
  },s=>transact(s,payer,id),change==='time'?'expired':'stale')
  assert.equal(grants(id),0)
  assert.equal(count('captures',id),0)
  assert.equal(count('uses',id),0)
  if(change==='price')query('update lab.catalog set snapshot='+jsonValue(catalog)+' where id;')
  pass('recheck-after-wait-'+change)
}

const paidOnTime='2027-02-01 12:00+02'
const delivered='2027-02-01 12:23+02'
setTime(paidOnTime)
await expectOffer('waiting','in-transit',{a:'waiting'})
await approve('waiting','in-transit')
seeded.set('in-transit',firstAttempt('waiting','in-transit','open-waiting'))
saveNotice('ev-in-transit',seeded.get('in-transit'),paidOnTime,{amount:20000})
await blocked('receipt-clock',async s=>{
  assert.equal(await s.one("do $$ begin perform lab.lock_student('waiting'); end; $$;"+
    "update lab.test_clock set at_time="+at(delivered)+" where id;select 1;"),'1')
},s=>s.one('select '+appSql('ev-in-transit')+';'),'active')
paid('waiting','in-transit',20000,paidOnTime)
assert.equal(count('captures','in-transit'),1)
assert.equal(grants('in-transit'),1)
assert.equal(readScalar("paid_at="+at(paidOnTime)+" from lab.captures where order_id='in-transit'"),'t')
assert.equal(readScalar("activated_at="+at(delivered)+" from lab.orders where id='in-transit'"),'t')
assert.equal(lesson('waiting',null,'adult',paidOnTime),'')
assert.equal(lesson('waiting',null,'adult',delivered),'adult-only')
pass('timely-payment-received-after-lock')
await expectOffer('cancel-wait','late-stop',{a:'cancel-wait'})
await approve('cancel-wait','late-stop')
await blocked('cancel-clock',async s=>{
  assert.equal(await s.one("do $$ begin perform lab.lock_student('cancel-wait'); end; $$;"+
    "update lab.test_clock set at_time=at_time+interval '20 minutes' where id;select 1;"),'1')
},s=>s.one("select lab.cancel('late-stop','cancel-wait',"+selectClock+");"),'invalid')
assert.equal(readScalar("state from lab.orders where id='late-stop'"),'accepted')
pass('cancel-rechecked-at-deadline')
assert.equal(query("begin; update lab.grants set ends_at=ends_at+interval '1 minute' where order_id='in-transit';"+
  "select status='review' and starts_at is null and ends_at is null from lab.periods('waiting','a',true);rollback;"),'t')
assert.equal(lesson('waiting',null,'adult',delivered),'adult-only')
pass('inconsistent-duration-and-recovery')
assert.equal(cases,21)
console.log('FAMILY_FINISHED',cases)
