import { supabase } from "@/integrations/supabase/client";
import { paymobStatusSchema, type PaymobCheckoutInput } from "./contracts";

export async function paymobAvailable() {
  try {
    const response = await fetch("/api/billing/paymob/available", { cache: "no-store" });
    return response.ok && (await response.json()).available === true;
  } catch {
    return false;
  }
}
async function post(path: string, body: unknown) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("UNAUTHORIZED");
  const response = await fetch(`/api/billing/paymob/${path}`, {
    method: "POST",
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${data.session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (typeof result.orderId === "string" && /^[0-9a-f-]{36}$/.test(result.orderId)) {
    sessionStorage.setItem(`paymob-order:${data.session.user.id}`, result.orderId);
  }
  if (!response.ok)
    throw new Error(
      result.error === "PAYMOB_REVIEW_REQUIRED" ? result.error : "PAYMOB_UNAVAILABLE",
    );
  return result;
}
export async function startPaymobCheckout(input: PaymobCheckoutInput) {
  const result = await post("checkout", input);
  const url = new URL(result.url);
  if (
    url.origin !== "https://eg.checkout.paymob.com" ||
    url.pathname !== "/" ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new Error("PAYMOB_UNAVAILABLE");
  return url.href;
}
export async function lastPaymobStatus() {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("UNAUTHORIZED");
  const orderId = sessionStorage.getItem(`paymob-order:${data.session.user.id}`);
  if (!orderId) return null;
  return paymobStatusSchema.parse(await post("status", { orderId }));
}
