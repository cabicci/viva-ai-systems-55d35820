import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { createCourseOrderReads } from "@/lib/commerce/catalog/course-order-read";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";
import {
  OpenCourseOrders,
  type OpenCourseOrder,
  type OpenCourseOrdersHidden,
  type OpenCourseOrdersRead,
} from "./OpenCourseOrders";

/** What the parent's read of the list of earlier orders brought. */
export type CourseOrderInboxLoad =
  | { kind: "orders"; orders: ReadonlyArray<OpenCourseOrder | OpenCourseOrdersHidden> }
  | { kind: "failed" };
/** What the parent's fresh read of one chosen order brought. */
export type CourseOrderInboxLookup =
  | { kind: "found"; order: OpenCourseOrder }
  /** The server could not confirm it now; this says nothing about why. */
  | { kind: "unconfirmed" };

const copy: Record<SupportedLocale, { opening: string; notOpened: string; retry: string }> = {
  "ar-EG": {
    opening: "بنفتح الطلب، استنى لحظة.",
    notOpened: "معرفناش نفتح الطلب ده. راجع طلباتك المتاحة.",
    retry: "حاول تاني",
  },
  "ar-MSA": {
    opening: "نفتح الطلب، يُرجى الانتظار.",
    notOpened: "تعذّر فتح هذا الطلب. راجع طلباتك المتاحة.",
    retry: "حاول مرة أخرى",
  },
  "ar-Gulf": {
    opening: "نفتح الطلب، انتظر لحظة.",
    notOpened: "ما قدرنا نفتح هالطلب. راجع طلباتك المتاحة.",
    retry: "جرّب مرة ثانية",
  },
  en: {
    opening: "Opening the order, one moment.",
    notOpened: "We could not open this order. Check your available orders.",
    retry: "Try again",
  },
};

type Orders = ReadonlyArray<OpenCourseOrder | OpenCourseOrdersHidden>;
type Screen = {
  identity: string;
  /** "selected": the parent has the order; nothing of the list is shown any more. */
  phase: "list" | "opening" | "selected";
  listReadNumber: number;
  read?: OpenCourseOrdersRead;
  /** The chosen order did not open; said once, above the refreshed list. */
  hasNotOpened: boolean;
};

/**
 * Binds the list of earlier orders to the parent's reads of the server. It loads the list, and
 * when the learner opens an order it reads that one order again and hands it to the parent only
 * if that read confirms it. It chooses nothing by itself, makes no payment permit, and calls and
 * stores nothing of its own.
 */
export function CourseOrderInbox({
  sessionKey,
  context,
  load,
  lookup,
  onSelected,
  onHelp,
}: {
  /** The outside session; a new value starts over and drops every answer still out. */
  sessionKey: string;
  /** Changes with the family or the account; a new value starts over the same way. */
  context: string;
  /** Reads the list of earlier orders from the server. A rejection counts as `failed`. */
  load: () => Promise<CourseOrderInboxLoad>;
  /** Reads one order again by its reference. A rejection counts as `unconfirmed`. */
  lookup: (reference: string) => Promise<CourseOrderInboxLookup>;
  /**
   * Gets the order the learner chose, once the fresh read has confirmed it, and nothing else. The
   * list is not shown again after it; mount this again to come back to the list. If it throws or
   * rejects, the order counts as not opened.
   */
  onSelected: (order: OpenCourseOrder) => void | Promise<void>;
  /** The parent's own way to help, offered beside the notice of an order that cannot be shown. */
  onHelp: () => void;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const identity = JSON.stringify([sessionKey, context]);

  const [reads] = useState(() => createCourseOrderReads({ sessionKey, context }));
  const fresh = (): Screen => ({
    identity,
    phase: "list",
    listReadNumber: reads.view().listReadNumber,
    hasNotOpened: false,
  });
  const [screen, setScreen] = useState<Screen>(fresh);
  // Another account or family: nothing of before stays, whatever is still on its way.
  if (screen.identity !== identity) setScreen(fresh());
  const shown = screen.identity === identity ? screen : fresh();

  // Raised whenever answers still out must stop counting here too.
  const run = useRef(0);
  const isOpening = useRef(false);
  const isLoading = useRef(false);
  const calls = useRef({ load, lookup, onSelected });
  useEffect(() => {
    calls.current = { load, lookup, onSelected };
  });

  const refresh = async () => {
    const mine = run.current;
    const ticket = reads.beginListRead();
    isLoading.current = true;
    setScreen((now) => ({ ...now, listReadNumber: ticket.readNumber, read: undefined }));
    let answer: CourseOrderInboxLoad;
    try {
      answer = await calls.current.load();
    } catch {
      answer = { kind: "failed" };
    }
    if (run.current !== mine) return;
    isLoading.current = false;
    const read = reads.acceptListRead<Orders>(ticket, answer);
    if (read) setScreen((now) => ({ ...now, listReadNumber: read.readNumber, read }));
  };

  useEffect(() => {
    reads.setScope({ sessionKey, context });
    isOpening.current = false;
    void refresh();
    return () => {
      run.current += 1;
    };
    // Only a change of whose page this is starts over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity]);

  const open = async (reference: string) => {
    // One choice at a time, and none while the list itself is being read again.
    if (isOpening.current || isLoading.current) return;
    const mine = run.current;
    const ticket = reads.selectOrder(reference) ? reads.beginOrderRead() : null;
    if (ticket === null) return;
    isOpening.current = true;
    // The details go at once; they come back only from a new read of the list.
    setScreen((now) => ({ ...now, phase: "opening", read: undefined, hasNotOpened: false }));

    let answer: CourseOrderInboxLookup | undefined;
    try {
      answer = await calls.current.lookup(reference);
    } catch {
      answer = undefined;
    }
    if (run.current !== mine) return;
    const order = answer?.kind === "found" ? answer.order : undefined;
    // The read has to be about the very order that was chosen, and still be the newest one.
    const confirmed =
      typeof order === "object" && order !== null && order.reference === reference
        ? reads.acceptOrderRead(ticket, {
            kind: "order",
            orderReference: order.reference,
            state: order,
          })
        : null;
    if (confirmed?.kind === "order") {
      try {
        await calls.current.onSelected(confirmed.state);
        if (run.current === mine) setScreen((now) => ({ ...now, phase: "selected" }));
        return;
      } catch {
        if (run.current !== mine) return;
      }
    }
    // Not opened, for whatever reason: say only that, and read the list once more.
    reads.leaveOrder();
    isOpening.current = false;
    setScreen((now) => ({ ...now, phase: "list", hasNotOpened: true }));
    await refresh();
  };
  const retry = () => {
    if (isLoading.current || isOpening.current) return;
    setScreen((now) => ({ ...now, hasNotOpened: false }));
    void refresh();
  };

  const dir = LOCALE_META[locale].dir;
  if (shown.phase === "selected") return null;
  const hasFailed = shown.read?.kind === "failed";
  return (
    <div dir={dir} className="min-w-0 space-y-3 text-start text-sm [overflow-wrap:anywhere]">
      {shown.phase === "opening" ? (
        <p role="status" className="rounded-xl border bg-muted/30 p-3">
          {text.opening}
        </p>
      ) : (
        <>
          {/* A list that could not be read has its own message; this one is not added to it. */}
          {shown.hasNotOpened && !hasFailed && (
            <p role="alert" className="rounded-xl border bg-muted/30 p-3">
              {text.notOpened}
            </p>
          )}
          <OpenCourseOrders
            sessionKey={sessionKey}
            context={context}
            readNumber={shown.listReadNumber}
            read={shown.read}
            onOpen={open}
            onHelp={onHelp}
          />
          {hasFailed && (
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 w-full whitespace-normal"
              onClick={retry}
            >
              {text.retry}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
