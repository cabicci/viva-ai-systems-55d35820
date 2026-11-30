import { useRef, useState } from "react";
import type { ActivityValues } from "@/lib/course-system/intake/use-activity-draft";
import type { IntakeSection } from "@/lib/course-system/intake/package";

const labels = {
  "ar-EG": ["شغّل تسجيل الاجتماع", "ارجع للمداخلة", "نزّل محضرك", "تعذّر تشغيل الصوت. جرّب تاني.", "المحضر"],
  "ar-MSA": ["شغّل تسجيل الاجتماع", "أعد تشغيل المداخلة", "نزّل محضرك", "تعذّر تشغيل الصوت. حاول مجددًا.", "المحضر"],
  "ar-Gulf": ["شغّل تسجيل الاجتماع", "ارجع للمداخلة", "نزّل محضرك", "ما اشتغل الصوت. جرّب مرّة ثانية.", "المحضر"],
  en: ["Play the meeting", "Replay turn", "Download your minutes", "Audio could not play. Try again.", "Meeting minutes"],
};
type Locale = keyof typeof labels;
const key = (scope: string) => "meeting-minutes:v1:" + scope;

export function storeMinutes(scope: string, values: ActivityValues) {
  try { localStorage.setItem(key(scope), JSON.stringify(values)); } catch { /* Official submission is stored by the reader. */ }
}
export function readMinutes(scope: string): ActivityValues | undefined {
  try {
    const raw = JSON.parse(localStorage.getItem(key(scope)) ?? "null");
    if (raw && typeof raw === "object" && !Array.isArray(raw) && Object.values(raw).every(v => typeof v === "string" || typeof v === "number")) return raw;
  } catch { /* The previous project may be unavailable on this device. */ }
}
export function MeetingAudio({ locale, times, resolve }: {
  locale: Locale; times: string[]; resolve: (id: string) => Promise<string>;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const request = useRef(0);
  const [failed, setFailed] = useState(false);
  const w = labels[locale];
  async function replay(offset: number) {
    const player = audio.current;
    if (!player) return;
    const ticket = ++request.current;
    setFailed(false);
    try {
      if (!player.getAttribute("src") || player.error) {
        const url = await resolve("meeting-wav");
        if (audio.current !== player || ticket !== request.current) return;
        player.src = url;
      }
      player.currentTime = offset;
      await player.play();
    } catch {
      if (audio.current === player && ticket === request.current) setFailed(true);
    }
  }
  return <div className="space-y-3 rounded-xl border p-3">
    <button type="button" onClick={() => void replay(0)} className="min-h-11 rounded border px-3">{w[0]}</button>
    <audio ref={audio} controls preload="metadata" className="block w-full" aria-label={w[0]} onError={() => setFailed(true)} />
    <div className="flex flex-wrap gap-2">{times.map((time, i) => {
      if (!/^\d{2}:\d{2}\.\d{3}$/.test(time)) return null;
      const [min, sec] = time.split(":").map(Number);
      return <button type="button" key={time} className="min-h-11 rounded border px-3" onClick={() => void replay(min * 60 + sec)}>
        {w[1]} {i + 1} · <bdi dir="ltr">{time}</bdi>
      </button>;
    })}</div>
    {failed && <p role="alert">{w[3]}</p>}
  </div>;
}
export function MinutesExport({ scope, locale, section, values }: {
  scope: string; locale: Locale; section: IntakeSection; values?: ActivityValues;
}) {
  const current = values ?? readMinutes(scope);
  if (!current || !section.fields.some(f => String(current[f.id] ?? "").trim())) return null;
  const lines = section.fields.map(f => [f.label, f.options?.find(o => o.id === current[f.id])?.label ?? String(current[f.id] ?? "")]);
  function download() {
    const text = [labels[locale][4], ...lines.map(row => row.join("\n"))].join("\n\n");
    const url = URL.createObjectURL(new Blob([text], {type:"text/plain;charset=utf-8"}));
    const a = document.createElement("a");
    a.href = url;
    a.download = "KAI-11-" + locale + ".txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <div className="space-y-2">{!values && <dl>{lines.map(([title, line]) => <div key={title}><dt className="font-bold">{title}</dt><dd className="whitespace-pre-wrap break-words">{line}</dd></div>)}</dl>}
    <button type="button" className="min-h-11 rounded border px-3" onClick={download}>{labels[locale][2]}</button>
  </div>;
}
