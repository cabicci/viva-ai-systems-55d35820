import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogTitle,
  DialogDescription,
  DialogContent,
  DialogFooter,
} from "@/components/ui/dialog";
import { useLocale } from "@/lib/locale/locale-context";
import { setAccountBlock } from "@/lib/account-block.functions";
import type { AdminUserRow } from "@/lib/admin.functions";
const ar = {
  ban: "حظر الحساب",
  unban: "فك الحظر",
  confirm: "تأكيد",
  cancel: "إلغاء",
  saving: "جاري الحفظ…",
  banEffect:
    "هيخرج من المنصة ومش هيقدر يدخل تاني لحد ما تفك الحظر. بياناته واشتراكه هيفضلوا زي ما هم.",
  unbanEffect: "هيقدر يسجّل دخول من جديد. الصفحات القديمة مش هتفتح تلقائيًا.",
  failed: "مش قادرين نأكد التغيير. حدّث القائمة وراجع حالة الحساب قبل أي محاولة تانية.",
  locked: "محظور",
};
const msa = {
  ...ar,
  banEffect: "سيخرج من المنصة ولن يستطيع الدخول حتى رفع الحظر. تبقى بياناته واشتراكه دون تغيير.",
  unbanEffect: "يمكنه تسجيل الدخول من جديد. لن تُستعاد الجلسات السابقة.",
  failed: "تعذر تأكيد التغيير. حدّث القائمة وراجع حالة الحساب قبل المحاولة مجددًا.",
};
const copy = {
  "ar-EG": ar,
  "ar-Gulf": {
    ...msa,
    banEffect: "بيطلع من المنصة وما يقدر يدخل لين تفك الحظر. بياناته واشتراكه ما يتغيّرون.",
  },
  "ar-MSA": msa,
  en: {
    ban: "Block account",
    unban: "Unblock account",
    confirm: "Confirm",
    cancel: "Cancel",
    saving: "Saving…",
    banEffect:
      "The learner will be signed out and cannot sign in until unblocked. Their data and subscription stay unchanged.",
    unbanEffect: "The learner can sign in again. Previous sessions will stay closed.",
    failed:
      "We could not confirm the change. Refresh the list and check the account before trying again.",
    locked: "Blocked",
  },
};

export function AccountBlockControl({
  row,
  refresh,
}: {
  row: AdminUserRow;
  refresh: () => Promise<unknown>;
}) {
  const { locale } = useLocale();
  const t = copy[locale];
  const run = useServerFn(setAccountBlock);
  const lock = useRef(false);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"ready" | "busy" | "failed" | "done">("ready");
  const until = row.bannedUntil ?? null;
  const blocked = !!until && Date.parse(until) > Date.now();
  const label = blocked ? t.unban : t.ban;
  const busy = state === "busy";
  const apply = async () => {
    if (lock.current || !open) return;
    lock.current = true;
    setState("busy");
    try {
      const result = await run({
        data: { target: row.id, action: blocked ? "unban" : "ban", expectedUntil: until },
      });
      if (result.blocked === blocked) throw new Error();
      setState("done");
    } catch {
      setState("failed");
    } finally {
      setOpen(false);
      await refresh().catch(() => undefined);
      lock.current = false;
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2" dir={locale === "en" ? "ltr" : "rtl"}>
      {blocked && <span className="text-sm font-semibold text-destructive">{t.locked}</span>}
      {state === "failed" && (
        <span role="alert" className="text-sm text-destructive">
          {t.failed}
        </span>
      )}
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => {
          setState("ready");
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!lock.current) setOpen(next);
        }}
      >
        <DialogContent
          dir={locale === "en" ? "ltr" : "rtl"}
          className="max-w-[min(92vw,28rem)] rounded-2xl"
        >
          <DialogTitle className="pr-8">{label}</DialogTitle>
          <DialogDescription className="break-words">
            <bdi dir="ltr" className="block break-all font-semibold text-foreground mb-3">
              {row.email || row.id}
            </bdi>
            {blocked ? t.unbanEffect : t.banEffect}
          </DialogDescription>
          <DialogFooter className="gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              {t.cancel}
            </Button>
            <Button
              variant={blocked ? "default" : "destructive"}
              disabled={busy}
              onClick={() => void apply()}
            >
              {busy ? t.saving : t.confirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
