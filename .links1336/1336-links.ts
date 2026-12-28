// Side-effect-free navigation only. No account, cart, price or authorization is read here.
// Inputs are raw internal pathname + optional search and fragment, not arbitrary URLs.
const lines = ['ai','technical','academic','kids'] as const
const locales = ['ar-EG','ar-MSA','ar-Gulf','en'] as const
const paymentMessages = ['success','canceled'] as const
type Line = (typeof lines)[number]
const legacy = new Map<string,Line>([
  ['/kids/pricing','kids'],
  ['/technical/pricing','technical'],
  ['/academic/pricing','academic'],
])
function parse(input:string) {
  if(typeof input!=='string'||!input.startsWith('/')||input.startsWith('//')||
     /[\\\u0000-\u001f\u007f]/.test(input))return null
  // Compare the original path before any URL normalization or decoding.
  const cut=input.indexOf('#')
  const fragment=cut===-1?'':input.slice(cut+1)
  const target=cut===-1?input:input.slice(0,cut)
  const q=target.indexOf('?')
  const path=(q===-1?target:target.slice(0,q)).replace(/\/$/,'')
  const fields=new URLSearchParams(q===-1?'':target.slice(q+1))
  function one<T extends string>(key:string,values:readonly T[]):T|null {
    const column=fields.getAll(key)
    return column.length===1?values.find(x=>x===column[0])??null:null
  }
  return {path,legacyKids:fragment==='kids',topup:fragment==='question-topup',
    payment:one('payment',paymentMessages),locale:one('locale',locales),line:one('line',lines)}
}
// Returning null means stay on the existing route. No target can point to a second legacy URL.
export function pricingDestination(input:string,ready:readonly string[]):string|null {
  const value=parse(input)
  if(!value||!Array.isArray(ready))return null
  const line=legacy.get(value.path)
  if(!line||!ready.includes(line))return null
  const search=new URLSearchParams({line})
  if(value.locale)search.set('locale',value.locale)
  if(value.payment)search.set('payment',value.payment)
  return '/pricing?'+search.toString()+(value.topup?'#question-topup':'')
}
// Query state can only highlight a section or show a message. A top-up without
// confirmed family context must always ask the buyer to pick a beneficiary.
export function unifiedPricingIntent(input:string) {
  const value=parse(input)
  if(!value||value.path!=='/pricing')return null
  return {line:value.legacyKids?'kids' as const:value.line,topup:value.topup,
          payment:value.payment,locale:value.locale}
}
