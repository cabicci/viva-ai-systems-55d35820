// Server only. The route supplies its authenticated adult session, approved plan and clock.
// Displaying a prior purchase does not request a quote or authorize a payment.
import type postgres from "postgres";
import { readPlanReturn } from "./plan-return";
import { makeClosedOffer } from "./closed-offer";

type Session = Readonly<{ accountId: string; adult: boolean }>;
type Command = { type: "view" } | { type: "request" } |
  { type: "accept"; code: string; confirmed: true };

function command(value: unknown): Command | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  const keys = Reflect.ownKeys(value);
  const field = (name: string): unknown => Object.getOwnPropertyDescriptor(value, name)?.value;
  const type = field("type");
  if ((type === "view" || type === "request") && keys.length === 1) return { type };
  if (type !== "accept" || keys.length !== 3 || field("confirmed") !== true) return null;
  const code = field("code");
  if (typeof code !== "string" || !code || code.length > 160 || /[\s\0]/u.test(code)) return null;
  return { type, code, confirmed: true };
}

export function makeReturnCheckout(
  db: ReturnType<typeof postgres>,
  clock: () => number,
  emit: (code: string) => void = code => console.error(code),
) {
  const reject = (code: "PLAN_READ_UNAVAILABLE" | "CHECKOUT_UNAVAILABLE") => {
    try { emit(code); } catch { /* a logging failure cannot change the response */ }
    return null;
  };

  return {
    async handle(session: Session, planId: string, input: unknown) {
      try {
        if (arguments.length !== 3 || session?.adult !== true) return null;
        const accountId = session.accountId;
        if (![accountId, planId].every(id =>
          typeof id === "string" && id.length > 0 && id.length <= 120 && !/[\s\0]/u.test(id)
        )) return null;
        const owner = Object.freeze({ accountId, adult: true });
        const intent = command(input);
        if (!intent) return null;
        if (intent.type === "view") {
          const current = await readPlanReturn(db, owner, planId, clock);
          if (!current) return reject("PLAN_READ_UNAVAILABLE");
          const { action, covered, accessUntilMs } = current;
          return { kind: "view" as const, action, covered, accessUntilMs };
        }

        const service = makeClosedOffer(db, clock);
        if (intent.type === "accept") {
          const ok = await service.accept(owner, planId, intent.code);
          return ok === true ? { kind: "accepted" as const } : null;
        }

        // A fresh one-time purchase does not switch a prior renewal on or off.
        const state = await readPlanReturn(db, owner, planId, clock);
        if (!state) return reject("PLAN_READ_UNAVAILABLE");
        if (state.action !== "price" || state.open !== null) return null;
        // The service proves unpaid closure again under the purchase lock.
        const result = await service.request(owner, planId);
        if (!result || typeof result.renewalEnabled !== "boolean") return null;
        const { code, estimate, renewalEnabled } = result;
        if (estimate.kind !== "estimate" || estimate.plan !== planId) return null;
        const { plan, interval, market, amountMinor, currency, startsAtMs, endsAtMs,
          basis, timeZone, expiresAtMs } = estimate;
        return { kind: "offer" as const, code, plan, interval, market, amountMinor,
          currency, startsAtMs, endsAtMs, basis, timeZone, expiresAtMs,
          oneTime: true as const, renewalEnabled };
      } catch {
        return reject("CHECKOUT_UNAVAILABLE");
      }
    },
  };
}
