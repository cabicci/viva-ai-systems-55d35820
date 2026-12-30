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
const screen = params.get("screen");
const pathname = screen === "pricing" ? "/pricing" : "/payments";
const search = screen === "list" || screen === "pricing" ? {}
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

// This changes only the simulated server result. Visibility change and the
// real QueryClient are solely responsible for updating the mounted view.
let approved = false;
let firstRead = true;
if (screen === "return") {
  window.addEventListener("qa539:approval", () => {
    if (document.visibilityState !== "hidden" || approved) return block();
    approved = true;
  }, {once:true});
}

const windows = {
  scheduled: ["2031-01-19T22:15:30.000Z", "2031-02-19T22:15:30.000Z"],
  active: ["2030-12-31T22:15:30.000Z", "2031-01-31T22:15:30.000Z"],
  expired: ["2030-11-30T22:15:30.000Z", "2030-12-31T22:15:30.000Z"],
};

function sample() {
  const pending = screen === "return" && !approved;
  const mode = screen === "return" ? "scheduled" : screen === "expired" ? "expired" : "active";
  const owner = screen === "foreign" ? uid(8) : user.id;
  const [starts_at,ends_at] = windows[mode];
  const entitlement = pending || screen === "noaccess" ? undefined : {
    id:uid(4), user_id:owner, order_id:uid(3), package:"pro", grant_id:null,
    starts_at, ends_at, revoked_at: screen === "revoked" ? "2031-01-08T09:00:00Z" : null,
  };
  const order = {
    id:uid(3),user_id:owner,reference:screen === "foreign" ? "DEMO-PRIVATE" : "DEMO-539",
    package:"pro",billing_interval:"month",currency:"EGP",original_minor:12300,final_minor:12300,
    review_status:pending ? "pending":"confirmed", method:"instapay", group_id:null,
    receipts:[{id:uid(5), order_id:uid(3)}], expires_at:"2031-01-15T12:00:00Z",
    instructions_snapshot:{destination:"DEMO-ONLY",instructions:english?"Sample transfer only":"مثال توضيحي للتحويل فقط"},
  };
  const cancelled = {...order,id:uid(6),reference:"DEMO-540",review_status:"cancelled",receipts:[]};
  return {order,entitlement,cancelled};
}

export async function commerceCommand({data:req}) {
  const {action,data}=req;
  actions.push(action);
  if (action === "quote") {
    const market = params.get("locale") === "ar-EG" ? "EG" : "INTL";
    if (screen !== "pricing" || data.package !== "pro" || data.market !== market ||
        data.billing_interval !== "month" || data.code) return block();
    const price = APPROVED_PRICES_MINOR[market];
    return {currency:price.currencyCode,original_minor:price.pro.month,final_minor:price.pro.month};
  }
  if (screen === "invalid" || screen === "pricing") return block();
  if (action === "my_mail_preferences" && screen === "list" && !Object.keys(data).length)
    return {marketing_opt_out:true};
  if (action !== "my_list" && action !== "order") return block();
  if (screen === "loading") return new Promise(() => {});
  const {order,entitlement,cancelled}=sample();
  if (action === "my_list" && !Object.keys(data).length) {
    if (screen === "foreign") return {orders:[],entitlements:[]};
    return {orders:[{...order,entitlement},...(screen === "list" ? [cancelled] : [])],
      entitlements:entitlement ? [entitlement] : []};
  }
  if (action === "order") {
    if (screen === "list" && data.id === cancelled.id) return cancelled;
    if (data.id !== order.id) return block();
    if (screen === "error" && firstRead) {
      firstRead = false;
      throw Error("Sample read interrupted");
    }
    // A privileged command could return this, but the buyer view must not.
    return order;
  }
  return block();
}
