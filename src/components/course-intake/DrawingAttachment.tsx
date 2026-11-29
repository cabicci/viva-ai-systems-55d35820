import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { validateReceipt } from "@/lib/commerce/receipts";

const bucket = "learner-drawings";
const prefix = "drawing:";
export function DrawingAttachment({
  account,
  value,
  english,
  disabled,
  busy,
  onBusy,
  onAttach,
}: {
  account: string;
  value: string;
  english: boolean;
  disabled: boolean;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onAttach: (reference: string) => void;
}) {
  const [error, setError] = useState(false);
  const [preview, setPreview] = useState("");
  const mounted = useRef(false);
  const uploading = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const path = value.startsWith(prefix + account + "/") ? value.slice(prefix.length) : "";
  useEffect(() => {
    let cancelled = false;
    let objectUrl = "";
    setPreview("");
    if (path)
      void supabase.storage
        .from(bucket)
        .download(path)
        .then(({ data, error }) => {
          if (cancelled) return;
          if (error || !data) {
            setError(true);
            return;
          }
          objectUrl = URL.createObjectURL(data);
          setPreview(objectUrl);
        })
        .catch(() => {
          if (!cancelled) setError(true);
        });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);

  async function attach(file: File) {
    if (uploading.current || disabled) return;
    uploading.current = true;
    onBusy(true);
    setError(false);
    try {
      if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 5 * 1024 * 1024)
        throw new Error("image");
      const bytes = new Uint8Array(await file.arrayBuffer());
      validateReceipt(bytes, file.type);
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const digest = Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
      const key = account + "/" + digest + (file.type === "image/png" ? ".png" : ".jpg");
      const store = supabase.storage.from(bucket);
      const { error } = await store.upload(key, file, { upsert: false });
      // A retry can encounter the same immutable upload after a lost response.
      if (error && !(await store.exists(key)).data) throw error;
      if (mounted.current) onAttach(prefix + key);
    } catch {
      if (mounted.current) setError(true);
    } finally {
      uploading.current = false;
      if (mounted.current) onBusy(false);
    }
  }
  return (
    <div className="space-y-2 rounded-xl border p-3">
      <label className="block font-semibold">
        {english
          ? "Attach one photo of your three drawings (JPG or PNG, up to 5 MB)"
          : "أرفق صورة واحدة للرسومات الثلاثة (JPG أو PNG، حتى ٥ ميجابايت)"}
        <input
          className="mt-2 block w-full"
          type="file"
          accept="image/jpeg,image/png"
          disabled={disabled || busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void attach(file);
          }}
        />
      </label>
      {busy && <p role="status">{english ? "Uploading photo…" : "جارٍ رفع الصورة…"}</p>}
      {preview && (
        <img
          src={preview}
          className="max-h-52 rounded-lg"
          alt={english ? "Attached drawing sheet" : "صورة الرسومات المرفقة"}
        />
      )}
      {path ? (
        <>
          <p role="status">
            {english
              ? "Photo attached. Save the activity when ready."
              : "الصورة مرفقة. اضغط زر حفظ التطبيق بعد إكمال إجابتك."}
          </p>
          <button
            type="button"
            disabled={disabled || busy}
            className="underline"
            onClick={() => onAttach("")}
          >
            {english ? "Remove from this answer" : "إزالة الصورة من الإجابة"}
          </button>
        </>
      ) : (
        <label className="block">
          {english ? "Or describe the three poses" : "أو اكتب وصف الوضعيات الثلاث"}
          <textarea
            className="mt-2 block w-full rounded-xl border p-3"
            rows={3}
            maxLength={5000}
            disabled={disabled || busy}
            value={value}
            onChange={(e) => onAttach(e.target.value)}
          />
        </label>
      )}
      {error && (
        <p role="alert">
          {english
            ? "Could not load the photo. Check the format, size and connection, then try again."
            : "تعذّر تحميل الصورة. راجع الصيغة والحجم والاتصال ثم جرّب مرة أخرى."}
        </p>
      )}
    </div>
  );
}
