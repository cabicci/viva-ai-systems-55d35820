// Offline fixtures only, never imported by the app.
import { APPROVED_PRICES_MINOR } from "@/lib/billing/catalogue/prices";
import { KIDS_PRICES_MINOR } from "@/lib/kids/family-policy";
const params = new URLSearchParams(location.search);
const english = params.get("locale") === "en";
const uid = (n) => "00000000-0000-4000-8000-00000000000" + n;
const actions = window.__qaActions = [];
const user = { id: uid(1), email: "student@example.invalid" };
const generation = Object.freeze({value:1});
const auth = { user, loading: false, authGeneration:generation, authContinuity:Object.freeze({continuity:1}),
  isAuthGenerationCurrent: captured=>captured===generation };
function block() { actions.push("blocked"); throw new Error("Blocked side effect"); }
export const logClientError=block;
export function useAuth() { return auth; }
export const supabase = { auth: {getSession:async()=>({data:{session:{user}}})},
  rpc: async(name) => {
    const server_time=new Date().toISOString(),next=new Date(Date.now()+600000).toISOString();
    const answers={has_role:false,get_my_billing_access_tier:"free",kids_parent_can_manage_profiles:true,
      kids_public_launch_open:true,get_my_free_access:{server_time,valid_until:next,targets:[],lesson_ids:[]},
      get_my_commercial_access:{server_time,check_at:next,ai_lifetime_access:false,ai_paid_line_access:false,ai_lesson_ids:[]}};
    if(!Object.hasOwn(answers,name)) return block();
    return {data:answers[name],error:null};
  } };
export const createFileRoute = () => (options) => ({
  options, useParams:()=>({invitationId:uid(2)}),
  useSearch:()=>params.get("screen")==="order" ? {order:uid(3)} : {},
});
export const useServerFn = fn=>fn;
const screen=params.get("screen");
const pathname=({kids:"/kids/pricing",academic:"/academic/pricing",technical:"/technical/pricing",
  redeem:"/payments",order:"/payments",invite:"/invitations/"+uid(2)})[screen]||"/pricing";
const route={location:{pathname,search:{locale:params.get("locale")},hash:"",searchStr:""}};
export const useRouterState=({select})=>select(route);
export const useRouter=()=>({invalidate:block});
export const useNavigate = ()=>block;
export const redirect = block, isRedirect = ()=>false, defaultStringifySearch = () => "";
export function Link({className,children}) { return <a className={className} href="#" onClick={e=>e.preventDefault()}>{children}</a>; }
export const AuthSessionGate=({children})=>children, requireAuthBeforeLoad=block;
export const resolveRouteHeadLocale=()=>params.get("locale");
export class BillingUnavailableError extends Error {}
export const billingUnavailableMessage=block, resolveCheckoutUrl=block, resolvePortalUrl=block;
export const uploadCommerceReceipt=block, readCommerceReceipt=block;
export const loadCommercialPurchaseOptions=async()=>({
  children:[], curricula:[{area:"ai",course:"synthetic",title:english?"Practical AI":"الذكاء الاصطناعي العملي"}]
});
export const academicCatalogue=async()=>[{released:true}];
export const academicCommand=async(action)=>action==="status"?{stripe:false}:block();
export const useTechnicalProgress=()=>({stripe:false});
export const curriculumCatalogue=async()=>[];
export const accessNoticeCommand=async({data})=>{
  if(data.action!=="preferences"||Object.keys(data.data).length) return block();
  actions.push("access_notice");
  return {opted_in:false};
};
let accepted=false;
const order = {
 id:uid(3),reference:"REVIEW-ORDER",package:"pro",billing_interval:"month",
 currency:"EGP",final_minor:10000,original_minor:10000,review_status:"awaiting_receipt",
 method:"instapay",receipts:[],expires_at:"2031-01-15T12:00:00Z",created_at:"2031-01-14T12:00:00Z",
 instructions_snapshot:{destination:"DEMO-ONLY",instructions:english?"Sample transfer only":"مثال توضيحي للتحويل فقط"}
};
export async function commerceCommand({data: req}) {
 const {action,data}=req;actions.push(action);
 if (action==="my_list") return {orders:[order],entitlements:[]};
 if (action==="order" && data.id===order.id) return order;
 if (action==="my_mail_preferences" && !Object.keys(data).length) return {marketing_opt_out:true};
 if (action==="invitation" || action==="accept") {
   if (req.expectedAccountId!==user.id || data.id!==uid(2) || data.phone || data.code) return block();
   if (action==="accept") {if(accepted) return block();accepted=true;return {ok:true};}
   return {id:uid(2),package:"pro",duration_days:30,deadline:"2031-01-15T12:00:00Z",start_rule:"acceptance",access_kind:"complimentary",offer_id:null,
    accepted_at:accepted?"2031-01-14T12:00:00Z":null,order_id:null};
 }
 if (action==="one_time_quote") {
   const amount=data.kind==="lifetime_course"?7500:5000;
   return {currency:"EGP",original_minor:amount,final_minor:amount};
 }
 if (action==="quote" || action==="create_order") {
   const code=data.code?.trim()||"";
   const free=code==="FREE"||code==="PHONE";
   const currency=data.market==="INTL"?"USD":"EGP";
   if (action==="create_order") {
     if (!free||data.method!=="admin"||data.renewal||(code==="PHONE" && data.phone!=="+12025550123")) return block();
     return {id:uid(5),package:data.package,reference:"REVIEW-FREE",currency,final_minor:0,review_status:"confirmed"};
   }
   if(code&&!free) throw new Error("COMMERCE_OFFER_INELIGIBLE");
   const prices=data.package==="kids"?KIDS_PRICES_MINOR[data.market]:APPROVED_PRICES_MINOR[data.market][data.package==="pro"?"pro":"pro_plus"];
   const amount=prices[data.billing_interval];
   return {currency,original_minor:amount,final_minor:free?0:amount,offer_kind:free?"complimentary":null,phone_required:code==="PHONE"};
 }
 return block();
}
