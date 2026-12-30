// Private fixture, only bundled into this isolated preview.
import { commercialCopy as copy } from "../src/lib/billing/commercial-copy";
export const APPROVED_PRICES_MINOR = {
  EG: {currencyCode:"EGP",pro:{month:12300,year:123000},pro_plus:{month:23400,year:234000}},
  INTL: {currencyCode:"USD",pro:{month:456,year:4560},pro_plus:{month:789,year:7890}},
};
export function commercialCopy(locale) {
  return {...copy(locale), lifetimePrice:locale==="en"?"Sample 67 EGP":"٦٧ جنيه تجريبي",
    topupPrice:locale==="en"?"Sample 34 EGP":"٣٤ جنيه تجريبي"};
}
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
export const PAID_PURCHASES_PAUSED=false; // Isolated browser only
const screen = params.get("screen");
const pathname = screen === "pricing" ? "/pricing" : "/payments";
let search = screen === "list" || screen === "pricing" ? {}
  : {order: screen === "invalid" ? "bad-number" : uid(3)};
export const createFileRoute = (path) => (options) => ({
  options,
  useSearch: () => path === "/payments" ? options.validateSearch(search) : {},
});
export const useServerFn = fn => fn;
const route={location:{pathname,search:{locale:params.get("locale")},hash:"",searchStr:""}};
export const useRouterState=({select})=>select(route);
export const useRouter=()=>({invalidate:block});
export const useNavigate = ()=>block;
export const redirect = block, isRedirect = ()=>false, defaultStringifySearch = () => "";
export function Link({className,children,to,search:target}) {
  const ok=to==="/payments" && target?.order===uid(3) && target?.locale===params.get("locale");
  return <a className={className} href="#" data-view={ok?"order":undefined} onClick={e=>{
    e.preventDefault();
    if(!ok||!order)return block();
    search=target; route.location={...route.location,pathname:to,search};
    window.dispatchEvent(new Event("show-order"));
  }}>{children}</a>;
}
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


const locale=params.get("locale"), market=locale==="ar-EG"?"EG":"INTL";
const price=APPROVED_PRICES_MINOR[market], amount=price.pro.month;
const samples = [
  {prefix:"",parts:["0000","1111","2222"]},
  {prefix:"رقم ",parts:["013","245","679"]},
  {prefix:"",parts:["+000","123","456"]},
  {prefix:"",parts:["ZZ00","1234","5678"]},
  {prefix:"",parts:["٠١٢","٣٤٥","٦٧٨"]},
  {prefix:"بند ",parts:["12","34"],separator:" يوم ",independent:true},
  {prefix:"",parts:["ZZ00","1234","5678","9012","3456","7890","1234","5678"]},
  {prefix:"رقم ",parts:["ZZ00","1234","5678"]},
  {prefix:"رقم ",parts:["(013","245","679)"]},
];
const example=s=>s.prefix+s.parts.join(s.separator??" ");
const target=example(samples[Number(params.get("row"))]);
const description=lang => (lang==="en"?"Sample only":"مثال تجريبي فقط")+" "+lang+
  "\n"+target+"\n\n"+(lang==="en"?"Do not transfer":"ما تحوّلش فلوس");
const methods=(market==="EG"?["bank","instapay"]:["bank"]).map(code=>({
  code, enabled:true, currencies:[price.currencyCode], destination:target,
  instructions:"Mock only",
  instructions_localized:Object.fromEntries(["ar-EG","ar-MSA","ar-Gulf","en"].map(k=>[k,description(k)])),
}));
let order, reviewed=false;
export async function commerceCommand({data:{action,data}}){
  actions.push(action);
  if(action==="methods")return methods;
  if(action==="quote"||action==="create_order"){
    if(data.market!==market || data.package!=="pro" || data.billing_interval!=="month" || data.code || order)return block();
    const quote={currency:price.currencyCode,original_minor:amount,final_minor:amount};
    if(action==="quote"){reviewed=true;return quote;}
    const chosen=methods.find(m=>m.code===data.method);
    if(!reviewed || !chosen)return block();
    order={...quote,id:uid(3),user_id:user.id,reference:"DEMO-ORDER-ONLY-0000000000000000",
      package:"pro",billing_interval:"month",review_status:"awaiting_receipt",
      method:chosen.code,group_id:null,receipts:[],expires_at:"2031-01-15T12:00:00Z",
      instructions_snapshot:chosen};
    return structuredClone(order);
  }
  if(order && action==="my_list")return {orders:[structuredClone(order)],entitlements:[]};
  if(order && action==="order" && data.id===order.id)return structuredClone(order);
  return block();
}
