import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { markInvitationTime, nextInvitationCheck, timeInvitationRead } from "./invitation-refresh";
import { useInvitationRefresh } from "./use-invitation-refresh";

const start = Date.parse("2026-03-01T10:00:00Z");
function pending(ms: number) {
  return markInvitationTime({
    accept_before: new Date(start + ms).toISOString(), acceptance_expired: false,
  }, start);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  vi.setSystemTime(new Date("2042-01-01T00:00:00Z"));
});
afterEach(() => { vi.useRealTimers(); });

it("subtracts request latency and time in cache, even across the long timer limit", async () => {
  const row = pending(2_592_000_000);
  const stamp = await timeInvitationRead(async () => {
    vi.advanceTimersByTime(4200);
    return [row];
  });
  vi.advanceTimersByTime(800);
  expect(nextInvitationCheck(stamp.value, stamp)).toBe(2_591_995_001);
  expect(nextInvitationCheck(stamp.value, { ...stamp, started: performance.now() + 1 })).toBe(0);
  expect(nextInvitationCheck(stamp.value)).toBe(0);
  const refresh = vi.fn().mockResolvedValue({});
  const view = renderHook(() => useInvitationRefresh(stamp.value, stamp, refresh));
  act(() => { vi.advanceTimersByTime(2_591_995_000); });
  expect(refresh).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(2); });
  expect(refresh).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(nextInvitationCheck([{ ...row, acceptance_expired: true }])).toBe(Infinity);
  expect(nextInvitationCheck([{ ...row, revoked_at: "2026-03-15" }])).toBe(Infinity);
  expect(nextInvitationCheck([{ ...row, accepted_at: "2026-03-15" }])).toBe(Infinity);
  expect(nextInvitationCheck([{ accept_before: null }])).toBe(Infinity);
});

it("coalesces a return from sleep and stops listening after account change", async () => {
  const stamp = await timeInvitationRead(async () => [pending(60_000)]);
  const refresh = vi.fn().mockResolvedValue({});
  const view = renderHook((current: boolean) =>
    useInvitationRefresh(current ? stamp.value : undefined, stamp, refresh),
    { initialProps: true });
  act(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledWith({ cancelRefetch: false, throwOnError: true });
  view.rerender(false);
  act(() => {
    vi.advanceTimersByTime(61_000);
    window.dispatchEvent(new Event("focus"));
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  view.unmount();
});

it("drops an old deadline without a read when the account changes", async () => {
  const stamp = await timeInvitationRead(async () => [pending(60_000)]);
  const refresh = vi.fn();
  const view = renderHook((current: boolean) =>
    useInvitationRefresh(current ? stamp.value : undefined, stamp, refresh),
    { initialProps: true });
  view.rerender(false);
  act(() => { vi.advanceTimersByTime(61_000); });
  expect(refresh).not.toHaveBeenCalled();
  view.unmount();
});

it("backs off on read failure and stops retrying automatically", async () => {
  const stamp = await timeInvitationRead(async () => [pending(3000)]);
  const refresh = vi.fn().mockRejectedValue(new Error("offline"));
  const view = renderHook(() => useInvitationRefresh(stamp.value, stamp, refresh));
  await act(async () => { await vi.advanceTimersByTimeAsync(3001); });
  expect(refresh).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(refresh).toHaveBeenCalledTimes(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  expect(refresh).toHaveBeenCalledTimes(3);
  await act(async () => { await vi.advanceTimersByTimeAsync(600_000); });
  expect(refresh).toHaveBeenCalledTimes(3);
  view.unmount();
});
