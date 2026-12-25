import { useLayoutEffect, useSyncExternalStore } from "react";

// The shared boundaries can appear without a URL change, including on retry.
// Track mounted views only. Never read router internals or change consent state.
let mounted = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify() {
  for (const listener of listeners) listener();
}

export function useMarkRouteBoundaryShown() {
  useLayoutEffect(() => {
    mounted += 1;
    if (mounted === 1) notify();
    return () => {
      mounted -= 1;
      if (mounted === 0) notify();
    };
  }, []);
}

export function useRouteBoundaryShown() {
  return useSyncExternalStore(subscribe, () => mounted > 0, () => false);
}
