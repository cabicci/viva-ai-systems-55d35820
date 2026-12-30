// Private offline entry only. None of these aliases are used by the site build.
import { parseCommand } from "@/lib/commerce/contracts";
import { validateReceipt } from "@/lib/commerce/receipts";

export const PAID_PURCHASES_PAUSED = false;
export const Navbar = () => null;
export const Footer = () => null;
export const Sidebar = () => null;
export const AddedCurricula = () => null;
export const CommercialPurchases = () => null;
export const PlanAllowance = () => null;
export const RenewalNotice = () => null;
export const RedeemOffer = () => null;

const locale = "ar-EG";
const mime = "image/png";
let trial;

function checkedBytes(base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  validateReceipt(bytes, mime);
  return bytes;
}

export function connectTrial({ lab, people, go, notify, receipt }) {
  const bytes = checkedBytes(receipt);
  const generation = Object.freeze({ value: 1 });
  const auth = {
    user: { id: people.user, email: "student@example.invalid" },
    loading: false,
    authGeneration: generation,
    authContinuity: Object.freeze({ continuity: 1 }),
    isAuthGenerationCurrent: (captured) => trial.auth === auth && captured === generation,
  };
  trial = { lab, auth, go, notify, receipt, bytes, search: { locale } };
}

export function sampleFile() {
  return new File([trial.bytes], "sample-receipt.png", { type: mime });
}

function outside() {
  trial.notify("ده بره التجربة");
}
function block() {
  throw new Error("Outside the private month trial");
}

export const useAuth = () => trial.auth;
export const AuthSessionGate = ({ children }) => children;
export const requireAuthBeforeLoad = block;
export const useServerFn = (fn) => fn;
export const resolveRouteHeadLocale = () => locale;
export const createFileRoute = () => (options) => ({
  options,
  useSearch: () => options.validateSearch(trial.search),
});
export const useRouterState = ({ select }) =>
  select({
    location: {
      pathname: trial.search.order ? "/payments" : "/pricing",
      search: trial.search,
      hash: "",
      searchStr: "",
    },
  });
export const useRouter = () => ({ invalidate: outside });
export const useNavigate = () => outside;
export const redirect = block;
export const isRedirect = () => false;
export const defaultStringifySearch = () => "";

export function Link({ className, children, to, search }) {
  const current = trial;
  async function follow(event) {
    event.preventDefault();
    if (trial !== current) return;
    if (to !== "/payments" || search?.locale !== locale ||
        !current.orderId || search.order !== current.orderId) return outside();
    if (!current.receiptId) return current.notify("ارفع الإيصال التجريبي الأول");
    try {
      const state = await current.lab.state();
      if (trial !== current) return;
      if (state.orderId !== search.order || !(state.pending || state.paid)) return outside();
      current.search = { locale, order: search.order };
      await current.go(search.order);
    } catch {
      if (trial === current) current.notify("تعذّر فتح الطلب التجريبي");
    }
  }
  return <a className={className} href="#" onClick={follow}>{children}</a>;
}

// A single buyer, one checkout and no administrative command from the screen.
const actions = new Set(["methods", "quote", "create_order", "order", "my_list"]);
export async function commerceCommand({ data: request }) {
  const current = trial;
  if (!actions.has(request?.action)) return block();
  const { action, data } = parseCommand(request);
  if (Object.keys(request).some((key) => key !== "action" && key !== "data") ||
      Object.keys(request.data ?? {}).some((key) => !Object.hasOwn(data, key))) return block();

  if (action === "quote" || action === "create_order") {
    if (data.package !== "pro" || data.market !== "EG" || data.billing_interval !== "month" ||
        data.code || data.renewal || data.academicAssistant) return block();
  }
  if (action === "create_order" && (data.method !== "instapay" || data.phone !== undefined)) {
    return block();
  }
  if (action === "order" && data.id !== current.search.order) return block();

  const result = await current.lab.command(action, data);
  if (trial !== current) return block();
  if (action === "create_order" && result.id !== current.orderId) {
    current.orderId = result.id;
    current.receiptId = undefined;
    await current.notify();
  }
  return result;
}

export async function uploadCommerceReceipt({ data }) {
  const current = trial;
  if (!current.orderId || data.orderId !== current.orderId ||
      data.mime !== mime || data.base64 !== current.receipt) return block();
  checkedBytes(data.base64);
  const result = await current.lab.upload(data.orderId, current.receipt);
  if (trial !== current || data.orderId !== current.orderId || !result?.id) return block();
  if (current.receiptId !== result.id) {
    current.receiptId = result.id;
    await current.notify();
  }
  return result;
}

export async function readCommerceReceipt({ data }) {
  const current = trial;
  if (!current.receiptId || data.id !== current.receiptId ||
      current.search.order !== current.orderId) return block();
  const file = await current.lab.read(data.id);
  if (trial !== current || file.mime !== mime || file.base64 !== current.receipt) return block();
  checkedBytes(file.base64);
  return { mime, base64: file.base64 };
}

// No hosted clients, outbound checkout, telemetry or account actions.
export const supabase = {
  auth: { getSession: async () => ({ data: { session: { user: trial.auth.user } } }) },
  rpc: block,
};
export const logClientError = block;
export class BillingUnavailableError extends Error {}
export const billingUnavailableMessage = block;
export const resolveCheckoutUrl = block;
export const resolvePortalUrl = block;
export const loadCommercialPurchaseOptions = block;
export const academicCatalogue = block;
export const academicCommand = block;
export const useTechnicalProgress = block;
export const curriculumCatalogue = block;
export const accessNoticeCommand = block;
