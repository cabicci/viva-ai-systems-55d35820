// 1333 • isolated simulation contract. All values except selection originate on the server.
export type Kind = 'track' | 'course' | 'assistant'
export type Term = 'month' | 'year' | 'permanent'
export type Item = { id:string; productId:string; kind:Kind; term:Term; market:string; currency:string; amountMinor:number; revision:number; rightsRevision:number; enabled:boolean }
export type Rule = { id:string; revision:number; bps:number; eligibleIds:string[] }
export type Coupon = Rule & { code:string; startsAtMs:number; endsAtMs:number; person:string|null }
export type Catalog = { items:Item[]; bundles:Rule[]; coupons:Coupon[] }
export type Selection = { ids:string[]; code?:string }
export type Context = { person:string; market:string; currency:string; nowMs:number }
export type Line = Item & { originalMinor:number; bundleDiscountMinor:number; couponDiscountMinor:number; renewalMinor:number|null; finalMinor:number }
export type Quote = { ok:true; lines:Line[]; originalMinor:number; bundleDiscountMinor:number; couponDiscountMinor:number; totalMinor:number; bundle:Rule|null; coupon:Coupon|null }
export type PriceResult = Quote | {ok:false; reason:string}
// priceSelection(catalog:Catalog, selection:Selection, context:Context): PriceResult
