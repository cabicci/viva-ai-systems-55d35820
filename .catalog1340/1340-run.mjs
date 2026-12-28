// Synthetic lab only. All SQL and test identities below are fixed fixture data.
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {setTimeout as wait} from 'node:timers/promises'
import {priceSelection} from './1333-price.ts'
const host=process.env.PGHOST
assert(host && host===process.env.HOME && /^\/tmp\/[A-Za-z0-9.]+$/.test(host))
assert.equal(process.env.PGUSER,'postgres')
assert.equal(process.env.PGDATABASE,'bundle_fixture')
const args=['-X','-qAt','--no-password','-v','ON_ERROR_STOP=1']
const query=(sql)=>execFileSync('psql',args,{input:sql,encoding:'utf8',timeout:8000}).trim()
assert.equal(query('select current_database(),inet_server_addr() is null;'),'bundle_fixture|t')
const item=(id,amountMinor,kind='track',term='month',productId=id)=>({
  id,productId,kind,term,market:'EG',currency:'EGP',amountMinor,revision:1,rightsRevision:3,enabled:true
})
const catalog={
  items:[item('a',20000),item('b',30000),item('c',25000),item('ay',180000,'track','year','a'),
    item('x',10000,'course','permanent'),item('y',15000,'course','permanent'),item('bot',5000,'assistant')],
  bundles:[{id:'joined',revision:1,eligibleIds:['a','b','c'],bps:2000}],
  coupons:[{id:'gift',revision:1,eligibleIds:['a','b'],bps:10000,person:null,code:'GIFT',
    startsAtMs:Date.parse('2027-01-01T00:00:00+02:00'),endsAtMs:Date.parse('2028-01-01T00:00:00+02:00')}]
}
catalog.coupons.push({...catalog.coupons[0],id:'half',bps:5000,eligibleIds:['a'],code:'HALF'})
const fixtures={half:['a'],ab:['a','b'],bc:['b','c'],a:['a'],b:['b'],ay:['ay'],xy:['x','y'],free:['a','b'],bot:['bot']}
query("create table lab.examples(k text primary key, q jsonb not null); create function lab.example(k text) returns jsonb language sql stable as $$ select x.q from lab.examples x where x.k=$1 $$;")
for(const [key,ids] of Object.entries(fixtures)){
  const q=priceSelection(catalog,key==='free'?{ids,code:'GIFT'}:key==='half'?{ids,code:'HALF'}:{ids},{
    person:'fixture',market:'EG',currency:'EGP',nowMs:Date.parse('2027-01-11T00:00:00Z')
  })
  assert(q.ok,key)
  if(key==='half')assert.equal(q.totalMinor,10000)
  const json=JSON.stringify(q)
  assert(!json.includes("'"))
  query("insert into lab.examples values ('"+key+"','"+json+"'::jsonb);")
}
assert.equal(query("select count(*) from lab.examples;"),'9')
assert.equal(query("\\i 1340-assert.sql").split("\n").at(-1),'SQL_CASES_OK')
console.log('SQL_CASES_OK')
const t="'2027-01-11 12:00:00+02'::timestamptz"
const lit=x=>{assert(/^[a-z0-9-]+$/.test(x));return "'"+x+"'"}
const offer=(id,u,k)=>"select lab.offer("+[lit(id),lit(u),"lab.example("+lit(k)+")",t,t+"+interval '20 minutes'"].join(',')+");"
const accept=(id,u,k)=>"select lab.accept("+[lit(id),lit(u),"lab.example("+lit(k)+")",t].join(',')+");"
const settle=(id,u,ref,n)=>"select lab.settle("+[lit(id),lit(u),lit(ref),n,"'EGP'",t,t].join(',')+");"
function session(name) {
  const p=spawn('psql',args,{env:{...process.env,PGAPPNAME:name},stdio:['pipe','pipe','inherit']})
  let out=''
  p.stdout.on('data',b=>{out+=b.toString()})
  p.stdin.on('error',()=>{})
  const exit=new Promise(resolve=>p.on('close',resolve))
  function send(s){p.stdin.write(s+'\n')}
  send("set lock_timeout='15s'; set statement_timeout='20s'; begin isolation level read committed;")
  return {send,output:()=>out.trim(),end:async()=>{p.stdin.end('commit;\n');assert.equal(await exit,0)},abort:()=>{if(p.exitCode===null)p.kill()}}
}
async function until(f,label) {
  const limit=Date.now()+9500
  do{if(f())return;await wait(30)}while(Date.now()<limit)
  throw Error('unsatisfied '+label)
}
async function race(tag,first,expected1,second,expected2){
  const left=session('l-'+tag),right=session('r-'+tag)
  try{
    left.send(first)
    await until(()=>left.output()===expected1,tag+' first result')
    right.send(second)
    const check="select exists(select 1 from pg_stat_activity a,pg_stat_activity b where a.application_name="+lit('l-'+tag)+" and b.application_name="+lit('r-'+tag)+" and a.pid=any(pg_blocking_pids(b.pid)));"
    await until(()=>query(check)==='t',tag+' proved wait')
    await left.end()
    await right.end()
    assert.equal(right.output(),expected2,tag)
    console.log('BLOCK_CONFIRMED',tag)
  }finally{left.abort();right.abort()}
}
const student='race-student'
for(const [id,k] of [['race-1','ab'],['race-2','bc']])assert.equal(query(offer(id,student,k)),'offered')
await race('overlap',accept('race-1',student,'ab'),'accepted',accept('race-2',student,'bc'),'busy')
const receipt=settle('race-1',student,'race-proof',40000)
await race('replay',receipt,'active',receipt,'active')
assert.equal(query(receipt),'active')
assert.equal(query(accept('race-2',student,'bc')),'stale')
assert.equal(query("select count(*) from lab.captures where order_id='race-1';"),'1')
assert.equal(query("select count(*) from lab.grants where student='race-student';"),'2')
for(const [id,u] of [['race-3','race-other'],['race-4','race-another']]){
  assert.equal(query(offer(id,u,'a')),'offered')
  assert.equal(query(accept(id,u,'a')),'accepted')
}
await race('crossreceipt',settle('race-3','race-other','same-proof',20000),'active',settle('race-4','race-another','same-proof',20000),'review')
assert.equal(query("select count(*) from lab.grants where order_id='race-4';"),'0')
assert.equal(query("select count(*)>0 from lab.reviews where order_id='race-4';"),'t')
query("insert into lab.coupons(id,capacity) values ('gift',1);")
for(const [id,u] of [['race-g1','race-gift-a'],['race-g2','race-gift-b']])assert.equal(query(offer(id,u,'free')),'offered')
await race('lastgift',accept('race-g1','race-gift-a','free'),'active',accept('race-g2','race-gift-b','free'),'unavailable')
assert.equal(query(accept('race-g1','race-gift-a','free')),'active')
assert.equal(query("select count(*) from lab.uses where coupon_id='gift';"),'1')
assert.equal(query("select count(*) from lab.grants where order_id='race-g1';"),'2')
assert.equal(query("select count(*) from lab.grants where order_id='race-g2';"),'0')
assert.equal(query("select count(*) from lab.captures where order_id like 'race-g%';"),'0')
const cancel=(id,u)=>"select lab.cancel("+[lit(id),lit(u),t].join(',')+");"
for(const [id,person,first] of [['stop-first','buyer-one',true],['pay-first','buyer-two',false]]){
  assert.equal(query(offer(id,person,'a')),'offered')
  assert.equal(query(accept(id,person,'a')),'accepted')
  const pay=settle(id,person,'proof-'+id,20000)
  const stop=cancel(id,person)
  if(first)await race(id,stop,'cancelled',pay,'review')
  else await race(id,pay,'active',stop,'invalid')
  const counts=query("select state,(select count(*) from lab.captures where order_id=o.id),(select count(*) from lab.grants where order_id=o.id),(select count(*) from lab.reviews where order_id=o.id) from lab.orders o where id="+lit(id)+";")
  assert.equal(counts,first?'cancelled|0|0|1':'active|1|1|0')
}
// The payment was made during the first hold, but reaches us after expiry.
// Both orders touch the same coupon, across two students. No sleep proves a race.
query("insert into lab.coupons(id,capacity) values ('half',1);")
for(const [tag,paymentFirst] of [['receipt-first',true],['reservation-first',false]]){
  const old=tag+'-old',next=tag+'-new'
  const start=t+"+interval '21 minutes'"
  const late=start+"+interval '10 minutes'"
  const claim=lit(tag+'-receipt')
  const q="lab.example('half')"
  assert.equal(query(offer(old,old,'half')),'offered')
  assert.equal(query(accept(old,old,'half')),'accepted')
  assert.equal(query("select lab.offer("+[lit(next),lit(next),q,start,late].join(',')+");"),'offered')
  const book="select lab.accept("+[lit(next),lit(next),q,start].join(',')+");"
  const pay="select lab.settle("+[lit(old),lit(old),claim,10000,"'EGP'",t,start].join(',')+");"
  if(paymentFirst)await race(tag,pay,'active',book,'unavailable')
  else await race(tag,book,'accepted',pay,'review')
  if(!paymentFirst){
    const complete="select lab.settle("+[lit(next),lit(next),lit(tag+'-winner'),10000,"'EGP'",start,start].join(',')+");"
    assert.equal(query(complete),'active')
  }
  const winner=paymentFirst?old:next,loser=paymentFirst?next:old
  assert.equal(query("select count(*) from lab.grants where order_id="+lit(winner)+";"),"1")
  assert.equal(query("select count(*) from lab.grants where order_id="+lit(loser)+";"),"0")
  assert.equal(query("select count(*) from lab.captures where order_id="+lit(winner)+";"),"1")
  assert.equal(query("select count(*) from lab.captures where order_id="+lit(loser)+";"),"0")
  assert.equal(query("select count(*) from lab.reviews where order_id="+lit(old)+";"),paymentFirst?"0":"1")
  // Increase the fictional capacity by one to leave exactly one free slot for the other ordering.
  if(paymentFirst)query("update lab.coupons set capacity=2 where id='half';")
}
console.log('EIGHT_RACES_OK')
