import React from "react";
const q=new URLSearchParams(location.search);
const locale=q.get("lang");
export const useLocale=()=>({locale,dir:document.dir});
export const Link=React.forwardRef(({to,search,state,...props},ref)=><a href={to} ref={ref} {...props}/>);
export const useServerFn=x=>x;
const forbidden=()=>{window.bad=true;throw Error("Unexpected operation")};
export const uploadCommerceReceipt=forbidden,readCommerceReceipt=forbidden;
export const supabase=new Proxy({},{get:forbidden});
export async function commerceCommand({data}){
 if(data.action==="methods")return [{code:"instapay",enabled:true,currencies:["EGP"],destination:"Sample",instructions:"Sample"}];
 if(data.action==="quote")return {original_minor:10000,final_minor:9000,currency:"EGP",offer_kind:"discount",phone_required:false};
 if(data.action!=="create_order"||data.data.method!=="instapay"||!data.data.key) return forbidden();
 window.count++;
 throw Error(q.get("view")==="price"?"COMMERCE_PRICE_CHANGED":"COMMERCE_UNAVAILABLE");
}
