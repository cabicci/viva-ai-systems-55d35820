// Isolated executable specification. No persistent storage or provider actions.
// This models ONE serial transaction per method. Real DB exclusion and Cairo
// calendar boundaries remain the responsibility of the existing SQL adapter.
import { priceSelection } from './1333-price.ts'
import type { Catalog, Context, Quote, Selection } from './1333-contract.ts'
import type { Grant, Order, Promotion, Result, Shop } from './1333-shop-contract.ts'

type Offer = { context: Context; selection: Selection; quote: Quote; title: string|null; balance: string }
type Pending = { offer: Offer; accepted: number }
type Anchor = { start: number; months: number; pauseMs: number }
const ok = <T>(value:T):Result<T> => ({ok:true, value: structuredClone(value)})
const no = (reason:string):Result<never> => ({ok:false,reason})
const accurate = (n:number) => Number.isSafeInteger(n) && Math.abs(n) <= 8640000000000000
const titleOf = (text:string) => text.trim() || 'مساري الخاص'
const own = (a:Context,b:Context) => a.person===b.person && a.market===b.market && a.currency===b.currency
const overlaps = (a:Quote,b:Quote) => a.lines.some(l=>b.lines.some(r=>l.productId===r.productId))
function syntheticMonth(start:number,count:number){
  const date=new Date(start)
  const day=date.getUTCDate()
  date.setUTCMonth(date.getUTCMonth()+count+1,0)
  date.setUTCDate(Math.min(day,date.getUTCDate()))
  return date.getTime()
}
function windows(input:Promotion[],productId:string){
  const sorted=input.filter(x=>x.productId===null||x.productId===productId).sort((a,b)=>a.from-b.from)
  const out:Promotion[]=[]
  for(const p of sorted){
    const last=out.at(-1)
    if(last && last.until>=p.from)last.until=Math.max(p.until,last.until)
    else out.push({...p})
  }
  return out
}
function pause(from:number,end:number,ps:Promotion[]){
  for(const p of ps){
    if(p.from>=end)break
    if(p.until>from)end+=p.until-Math.max(from,p.from)
  }
  return end
}
export function makeShop(catalog:()=>Catalog,initial:Grant[]=[],promos:Promotion[]=[]):Shop{
  const periods=structuredClone(promos)
  if(periods.some(p=>!accurate(p.from)||!accurate(p.until)||p.from>=p.until))throw Error('bad promotion')
  // initial contains raw paid periods before applying the supplied promotion snapshot.
  const grants=structuredClone(initial)
  const priorEnds=new Map<string,number>()
  for(const g of [...grants].sort((l,r)=>l.from-r.from)){
    if(g.until===null)continue
    const k=JSON.stringify([g.person,g.productId])
    const start=Math.max(g.from, priorEnds.get(k)??g.from)
    g.until=pause(start,g.until+start-g.from,windows(periods,g.productId))
    g.from=start
    priorEnds.set(k,g.until)
  }
  const anchors=new Map<Grant,Anchor>()
  const offers=new Map<string,Offer>(),accepted=new Map<string,string>()
  const pending=new Map<string,Pending>()
  const done=new Map<string,{order:Order;ctx:Context;ref:string|null}>()
  const receipts=new Set<string>()
  let seq=0
  const id=(prefix:string)=>prefix+'-'+(++seq)
  const relevant=(person:string,product:string)=>grants.filter(g=>g.person===person&&g.productId===product)
  const uses=(couponId:string,person:string)=>[...done.values()].filter(d=>d.ctx.person===person&&d.order.quote.coupon?.id===couponId).length
  const balance=(c:Context,q:Quote)=>JSON.stringify(q.lines.map(l=>relevant(c.person,l.productId)))
  function eligible(ctx:Context,q:Quote){
    if(q.coupon && uses(q.coupon.id,ctx.person))return false
    for(const line of q.lines){
      const owned=relevant(ctx.person,line.productId)
      if(owned.some(g=>g.until===null))return false
      if(windows(periods,line.productId).some(p=>p.from<=ctx.nowMs&&ctx.nowMs<p.until))return false
    }
    return true
  }
  return {
    uses,
    grants(person){return structuredClone(grants.filter(g=>g.person===person))},
    orders(person){return structuredClone([...done.values()].filter(x=>x.ctx.person===person).map(x=>x.order))},
    issue(ctx,selection,name=''){
      if(!accurate(ctx.nowMs)||typeof name!=='string'||name.trim().length>48)return no('invalid_input')
      const quote=priceSelection(catalog(),selection,ctx)
      if(!quote.ok)return no(quote.reason)
      if(!eligible(ctx,quote))return no('already_included_or_used')
      const title=quote.lines.length>1&&quote.lines.every(l=>l.kind==='course')?titleOf(name):null
      const key=id('offer')
      offers.set(key,structuredClone({context:ctx,selection,quote,title,balance:balance(ctx,quote)}))
      return ok({key,quote})
    },
    accept(ctx,key){
      const offer=offers.get(key)
      if(!offer||!own(offer.context,ctx)||!accurate(ctx.nowMs)||ctx.nowMs<offer.context.nowMs)return no('wrong_context')
      const {quote,selection}=offer
      const existing=accepted.get(key)
      if(existing)return ok({orderId:existing,totalMinor:quote.totalMinor})
      const current=priceSelection(catalog(),selection,ctx)
      if(!current.ok||JSON.stringify(current)!==JSON.stringify(quote))return no('review_again')
      if(offer.balance!==balance(ctx,quote)||!eligible(ctx,quote))return no('unavailable')
      for(const row of pending.values()){
        if(row.offer.context.person!==ctx.person)continue
        if(overlaps(row.offer.quote,quote)||(quote.coupon&&row.offer.quote.coupon?.id===quote.coupon.id))return no('existing_reservation')
      }
      const orderId=id('order')
      accepted.set(key,orderId)
      pending.set(orderId,{offer,accepted:ctx.nowMs})
      return ok({orderId,totalMinor:quote.totalMinor})
    },
    settle(ctx,orderId,ref,amount){
      const prior=done.get(orderId)
      if(prior){
        if(!own(prior.ctx,ctx)||prior.ref!==ref||amount!==prior.order.quote.totalMinor)return no('receipt_conflict')
        return ok(prior.order)
      }
      const row=pending.get(orderId)
      if(!row||!own(row.offer.context,ctx)||!accurate(ctx.nowMs)||ctx.nowMs<row.accepted)return no('invalid_order')
      const {quote,title}=row.offer
      if(amount!==quote.totalMinor)return no('wrong_amount')
      if(amount===0?ref!==null:typeof ref!=='string'||!ref.trim()||receipts.has(ref))return no('invalid_receipt')
      const staged:Grant[]=[],chains=new Map<Grant,Anchor>()
      for(const l of quote.lines){
        const productId=l.productId
        const history=relevant(ctx.person,productId)
        if(history.some(g=>g.until===null||!accurate(g.until)||!accurate(g.from)||g.from>=g.until))return no('review_prior_right')
        const latest=history.sort((a,b)=>b.until!-a.until!)[0]
        const from=Math.max(ctx.nowMs,latest?.until??ctx.nowMs)
        const g:Grant={kind:l.term==="permanent"?"permanent":"timed",orderId,person:ctx.person,productId,rightsRevision:l.rightsRevision,from,until:null}
        if(l.term!=='permanent'){
          const priorAnchor=latest?.until===from?anchors.get(latest):undefined
          const a={...(priorAnchor??{start:from,months:0,pauseMs:0})}
          a.months+=l.term==='year'?12:1
          const end=syntheticMonth(a.start,a.months)+a.pauseMs
          g.until=pause(from,end,windows(periods,productId))
          if(!accurate(g.until)||g.until<=from)return no('invalid_period')
          a.pauseMs+=g.until-end
          chains.set(g,a)
        }
        staged.push(g)
      }
      const order:Order={id:orderId,name:title,quote,grants:staged}
      if(ref!==null)receipts.add(ref)
      for(const [g,a] of chains)anchors.set(g,a)
      grants.push(...staged)
      done.set(orderId,{order,ctx:structuredClone(ctx),ref})
      pending.delete(orderId)
      return ok(order)
    },
    rename(person,orderId,name){
      const row=done.get(orderId)
      if(!row||row.ctx.person!==person||row.order.name===null||typeof name!=='string'||name.trim().length>48)return false
      row.order.name=titleOf(name)
      return true
    }
  }
}
