// Synthetic lab only. All SQL and test identities below are fixed fixture data.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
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
// 25 disposable databases, one per original example. Each case must use real commits.
import {readFileSync} from 'node:fs'
const text=readFileSync('1354-time-checks.sql','utf8')
const [prefix,tail]=text.split('-- CASES BEGIN')
const scenarios=tail.trim().split('-- NEXT CASE')
assert.equal(scenarios.length,25)
for(const [i,scenario] of scenarios.entries()){
  const name='period_fixture_'+String(i+1).padStart(2,'0')
  assert(scenario.trim().startsWith('-- '+name.slice(-2)+'.'))
  execFileSync('createdb',['-T','bundle_fixture',name],{timeout:12000})
  const output=execFileSync('psql',[...args,'-d',name],{
    input:prefix+scenario+"\nselect current_database(),inet_server_addr() is null;",
    encoding:'utf8',timeout:18000
  }).trim()
  assert.equal(output,name+'|t')
  console.log('PERIOD_OK',i+1)
}
assert.equal(query("select count(*) from lab.orders;"),'0')
console.log("PERIODS_OK")
