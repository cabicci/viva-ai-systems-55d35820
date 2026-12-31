import { z } from "zod";
import { transferCodes } from "../payment-catalog";

// A tab remembers only the opaque IDs and method needed to recover a lost
// response. The server checks all of them against the current buyer.
export const packageAttempt = z
  .object({
    buyer: z.string().uuid(),
    quoteId: z.string().uuid(),
    requestId: z.string().uuid(),
    method: z.enum(["stripe", ...transferCodes]),
  })
  .strict();
export type PackageAttempt = z.infer<typeof packageAttempt>;
const slot = (buyer: string) => "masaarat.package.pending.v1." + buyer;

export function forgetAttempt(buyer?: string, requestId?: string) {
  try {
    if (!buyer) return;
    if (requestId && readAttempt(buyer)?.requestId !== requestId) return;
    sessionStorage.removeItem(slot(buyer));
  } catch {
    // A browser with storage disabled must not stop sign-out.
  }
}
export function readAttempt(buyer: string): PackageAttempt | null {
  try {
    const raw = sessionStorage.getItem(slot(buyer));
    if (!raw) return null;
    const item = packageAttempt.safeParse(JSON.parse(raw));
    return item.success && item.data.buyer === buyer ? item.data : null;
  } catch {
    return null;
  }
}
export function rememberAttempt(attempt: PackageAttempt) {
  try {
    if (readAttempt(attempt.buyer)) return false;
    const value = JSON.stringify(packageAttempt.parse(attempt));
    sessionStorage.setItem(slot(attempt.buyer), value);
    return sessionStorage.getItem(slot(attempt.buyer)) === value;
  } catch {
    return false;
  }
}
