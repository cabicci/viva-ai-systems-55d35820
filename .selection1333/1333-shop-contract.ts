// Pure isolated acceptance harness. No real charge. Trusted user, payment confirmation & clocks.
import type {Catalog, Context, Selection, Quote} from "./1333-contract.ts"
export type Grant={ kind?: "permanent"|"timed"; person:string; productId:string; rightsRevision:number; from:number; until:number|null; orderId:string }
export type Promotion={ productId:string|null; from:number; until:number }
export type Order={ id:string; quote:Quote; name:string|null; grants:Grant[] }
export type Result<T>={ok:true; value:T}|{ok:false; reason:string}
export interface Shop {
 issue(ctx:Context,s:Selection,name?:string):Result<{key:string;quote:Quote}>;
 accept(ctx:Context,key:string):Result<{orderId:string;totalMinor:number}>;
 settle(ctx:Context,orderId:string,paymentRef:string|null,amountMinor:number):Result<Order>;
 rename(person:string,orderId:string,name:string):boolean;
 orders(person:string):Order[];
 grants(person:string):Grant[];
 uses(couponId:string,person:string):number;
}
// export function makeShop(catalog:()=>Catalog,initial:Grant[]=[],promos:Promotion[]=[]):Shop
// issue -> accept (revalidates, creates pending immutable order) -> settle (positive: verified ref required, zero: null only)
// idempotent same key and same receipt, no second grant. Use UTC calendar month/year clamped; promo [from,until) pauses paid term.
// monthly/annual track, monthly assistant, permanent course; productId stable across terms. Same buyer/student only in this simulation.
