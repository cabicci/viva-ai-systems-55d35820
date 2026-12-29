import { describe, expect, it, vi } from "vitest";
import { handleLiveCheckout } from "../live/endpoints.server";

const runtime = vi.hoisted(() => ({
  authenticateBearer: vi.fn(async () => ({ id: "fixture" })),
  trustedLiveOriginFor: () => "https://masaarat.ai",
  liveRuntime: vi.fn(() => {
    throw new Error("Unexpected provider or reservation");
  }),
}));
vi.mock("../live/runtime.server", () => runtime);

const requestId = "00000000-0000-4000-8000-000000000001";
const request = (selection: Record<string, unknown>) =>
  new Request("https://masaarat.ai/api/stripe-live/checkout", {
    method: "POST",
    body: JSON.stringify({ marketCode: "EG", ...selection }),
  });

describe("paid starts during the temporary purchase pause", () => {
  it.each([
    { product: "core", planKey: "pro", billingInterval: "month" },
    { product: "kids", billingInterval: "year" },
    { product: "technical", billingInterval: "month" },
    { product: "academic", billingInterval: "year", academicAssistant: true },
    { product: "curriculum_lifetime", area: "ai", course: "ai", requestId },
    { product: "question_topup", walletScope: "account", requestId },
  ])("stops a valid $product request from an old tab before any reservation", async (body) => {
    const result = await handleLiveCheckout(request(body));
    expect(result.status).toBe(503);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({ error: "STRIPE_LIVE_CHECKOUT_DISABLED" });
    expect(runtime.liveRuntime).not.toHaveBeenCalled();
  });

  it("still rejects malformed selections before evaluating the pause", async () => {
    expect((await handleLiveCheckout(request({ product: "kids" }))).status).toBe(400);
    expect(runtime.liveRuntime).not.toHaveBeenCalled();
  });
});
