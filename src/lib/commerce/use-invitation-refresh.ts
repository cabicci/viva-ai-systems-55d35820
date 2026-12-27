import { useEffect, useRef } from "react";
import { nextInvitationCheck } from "./invitation-refresh";

export function useInvitationRefresh(
  rows: Parameters<typeof nextInvitationCheck>[0],
  stamp: Parameters<typeof nextInvitationCheck>[1],
  refetch: (options: { cancelRefetch: false; throwOnError: true }) => Promise<unknown>,
) {
  const lastWake = useRef(-Infinity);
  useEffect(() => {
    if (!Number.isFinite(nextInvitationCheck(rows, stamp))) return;
    let disposed = false;
    let reading = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      if (disposed || reading) return;
      reading = true;
      clearTimeout(timer);
      try {
        // Join an existing read. Never submit a grant, accept or send mail here.
        await refetch({ cancelRefetch: false, throwOnError: true });
      } catch {
        // Failed reads keep the old cache identity, so the effect won't restart.
        if (!disposed && retry < 2) {
          timer = setTimeout(read, 2000 * 2 ** retry);
          retry += 1;
        }
      } finally {
        reading = false;
      }
    }
    function schedule() {
      const remaining = nextInvitationCheck(rows, stamp);
      if (!Number.isFinite(remaining)) return;
      // A month can exceed a browser timer. Recompute after every long chunk.
      timer = remaining > 2_000_000_000
        ? setTimeout(schedule, 2_000_000_000)
        : setTimeout(read, remaining);
    }
    function wake() {
      if (document.visibilityState === "hidden") return;
      const now = performance.now();
      if (now - lastWake.current < 250) return;
      lastWake.current = now;
      void read();
    }
    schedule();
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [rows, stamp, refetch]);
}
