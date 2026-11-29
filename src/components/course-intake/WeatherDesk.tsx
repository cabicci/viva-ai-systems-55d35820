import { useId, useState } from "react";
import words from "./weather-words.json";

export function WeatherDesk({locale, scope, examples, review}: {
  locale: string; scope: string; examples: string[][]; review?: {title: string; paragraphs: string[]};
}) {
  const w = words[locale as keyof typeof words] ?? words.en;
  const storageKey = scope + ":" + locale + ":weather-b-v1";
  const fieldId = useId();
  const [temperature, setTemperature] = useState(() => {
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored !== null && /^\d+$/.test(stored)) {
        const value = Number(stored);
        if (value >= 8 && value <= 32) return value;
      }
    } catch { /* Storage may be unavailable on a shared browser. */ }
    return 24;
  });
  const [tab, setTab] = useState(0);
  function edit(next: number) {
    setTemperature(next);
    try { localStorage.setItem(storageKey, String(next)); } catch { /* Keep the current edit in memory. */ }
  }
  const describe = (value: number) => {
    const change = value - 18;
    const trend = change === 0 ? w.same : [change > 0 ? w.rose : w.fell, Math.abs(change), w.unit].join(" ");
    return w.span + " " + trend + ".";
  };
  const current = examples[tab];
  return <section className="space-y-4 rounded-xl border p-4" aria-label={w.title}>
    <h3 className="font-bold">{w.title}</h3>
    <p><strong>{w.original}</strong> · {describe(24)}</p>
    <div>
      <label htmlFor={fieldId}>{w.input}</label>{" "}
      <select className="rounded border p-2" id={fieldId} value={temperature} onChange={e => edit(Number(e.target.value))}>
        {Array.from({length:25}, (_, i) => <option key={i} value={i+8}>{i+8}</option>)}
      </select>{" "}<button type="button" className="underline" onClick={() => edit(24)}>{w.reset}</button>
    </div>
    <div aria-live="polite">
      <p><strong>{w.edited}</strong> · {describe(temperature)}</p>
      <p>{w.difference} · <bdi dir="ltr">{temperature} − 18 = {temperature - 18}</bdi> {w.unit}</p>
      <p>{w.rain}</p>
    </div>
    {examples.length === 2 && <div>
      <h4 className="font-semibold">{w.archive}</h4>
      <div className="flex flex-wrap gap-2">{[w.before,w.after].map((label,i) =>
        <button type="button" key={label} aria-pressed={tab===i} onClick={() => setTab(i)}
          className={tab===i ? "rounded border-2 p-2 font-bold" : "rounded border p-2"}>{label}</button>)}</div>
      <div aria-live="polite"><p><strong>{w.request}</strong> · {current?.[0]}</p>
        <p><strong>{w.reply}</strong> · {current?.[1]}</p></div>
    </div>}
    <p>{w.note}</p>
    {review && <details><summary className="cursor-pointer underline">{review.title}</summary>
      {review.paragraphs.map((line,i) => <p key={i}>{line}</p>)}</details>}
  </section>;
}


