import { useRef } from "react";
/** Reuse the same key after an uncertain network outcome or duplicate click. */
export function useCommandKey() {
  const keys = useRef(new Map<string, string>());
  const requestKey = (payload: unknown) => {
    const signature = JSON.stringify(payload);
    let key = keys.current.get(signature);
    if (!key) {
      key = crypto.randomUUID();
      keys.current.set(signature, key);
    }
    return key;
  };
  // Forget just the attempt whose success the caller has acknowledged.
  // Uncertain requests, including other pending allocations, keep their keys.
  return Object.assign(requestKey, {
    settle(payload: unknown, key: string) {
      const signature = JSON.stringify(payload);
      if (keys.current.get(signature) === key) keys.current.delete(signature);
    },
  });
}
