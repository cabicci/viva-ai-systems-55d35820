import { useEffect, useState } from "react";
import copy from "./stage-copy.json";

type Props = {
  locale: keyof typeof copy;
  scope: string;
  source: string[];
  drafts: string[][];
};
type Performance = { choice: number; lines: string[]; quote: string; reason: string };

function validLines(lines: unknown): lines is string[] {
  return Array.isArray(lines) && lines.length === 3 &&
    lines.every(line => typeof line === "string" && line.trim() && line.length <= 500);
}

function quoteTokens(text: string) {
  return text.normalize("NFC").replace(/[\u064B-\u065F\u0670\u0640]/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function matchesStageQuote(source: string[], quote: string) {
  const tokens = quoteTokens(quote);
  return tokens.length > 0 && source.some(line => {
    const words = quoteTokens(line.slice(line.indexOf(":") + 1));
    return words.some((_, start) => tokens.every((word, index) => word === words[start + index]));
  });
}

export function StageTranslationLab(props: Props) {
  if (props.source.length !== 3 || props.drafts.length !== 2 ||
      props.drafts.some(draft => draft.length !== 4 || !validLines(draft.slice(1)))) return null;
  return <Rehearsal key={props.scope} {...props} />;
}

function Rehearsal({ locale, scope, source, drafts }: Props) {
  const w = copy[locale];
  const names = [w.salma, w.ziad, w.salma];
  const storageKey = "stage-translation:v1:" + scope;
  const originals = drafts.map(draft => draft.slice(1));
  const [choice, choose] = useState(0);
  const [versions, setVersions] = useState(originals);
  const [shown, show] = useState<Performance | null>(null);
  const [saved, setSaved] = useState<Performance | null>(null);
  const [quote, setQuote] = useState("");
  const [reason, setReason] = useState("");
  const [storageOK, setStorageOK] = useState(true);
  const lines = versions[choice];

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (!p || ![0, 1].includes(p.choice) || !validLines(p.lines) ||
          typeof p.quote !== "string" || typeof p.reason !== "string") return;
      setSaved(p);
      setVersions(prev => prev.map((row, i) => i === p.choice ? p.lines : row));
      choose(p.choice);
      setQuote(p.quote);
      setReason(p.reason);
      show(p);
    } catch { setStorageOK(false); }
  }, [storageKey]);

  function edit(index: number, value: string) {
    setVersions(prev => prev.map((row, i) => i === choice ? row.map((line, j) => j === index ? value : line) : row));
    show(null);
  }
  const snippet = quote.trim();
  const hasSource = matchesStageQuote(source, snippet);
  const revised = lines.some((line, i) => line.trim() !== originals[choice][i]);
  function save() {
    if (!shown || !hasSource || !reason.trim() || !revised) return;
    const performance = { choice, lines: lines.map(line => line.trim()), quote: snippet, reason: reason.trim() };
    setSaved(performance);
    try {
      localStorage.setItem(storageKey, JSON.stringify(performance));
      setStorageOK(true);
    } catch { setStorageOK(false); }
  }
  function download(p: Performance) {
    const text = [w.saved, p.choice ? w.stage : w.close, ...source, "",
      ...p.lines.map((line, i) => names[i] + " · " + line),
      "", w.quote, p.quote, w.reason, p.reason].join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "KAI-06-" + locale + ".txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const field = "block w-full rounded border p-2";
  const button = "my-2 rounded border px-4 py-2 disabled:opacity-50";
  return <section aria-label={w.studio} className="space-y-4 rounded-xl border p-4" dir={locale === "en" ? "ltr" : "rtl"}>
    <h3 className="font-bold">{w.studio}</h3>
    <p>{w.help}</p>
    <h4>{w.source}</h4><ol lang="ar-EG" dir="rtl">{source.map(line => <li key={line}>{line}</li>)}</ol>
    <label>{w.choose}<select className={field} value={choice} onChange={e => { choose(Number(e.target.value)); show(null); }}>
      <option value={0}>{w.close}</option><option value={1}>{w.stage}</option>
    </select></label>
    <details><summary>{w.prompt}</summary><p dir="auto" className="whitespace-pre-line">{drafts[choice][0]}</p></details>
    <fieldset className="space-y-2"><legend>{w.edit}</legend>
      {lines.map((line, i) => <label className="block" key={i}>{names[i]} · {i + 1}
        <small className="block">{w.original} · <bdi lang="en">{originals[choice][i]}</bdi></small>
        <textarea className={field} lang="en" dir="ltr" maxLength={500} value={line} onChange={e => edit(i, e.target.value)} />
      </label>)}
    </fieldset>
    <button type="button" className={button} disabled={!validLines(lines)} onClick={() => show({ choice, lines: [...lines], quote, reason })}>{w.play}</button>
    {shown && <section aria-label={w.performance} aria-live="polite" className="rounded-md bg-muted p-3"><h4>{w.performance}</h4>
      {shown.lines.map((line, i) => <p key={i}><b>{names[i]}</b> · <bdi lang="en">{line}</bdi></p>)}</section>}
    <label className="block">{w.quote}<input className={field} dir="auto" lang="ar-EG" value={quote} maxLength={250} onChange={e => setQuote(e.target.value)} /></label>
    {snippet && <p role="status">{hasSource ? w.match : w.mismatch}</p>}
    <label className="block">{w.reason}<textarea className={field} value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} /></label>
    <button className={button} type="button" disabled={!revised || !shown || !hasSource || !reason.trim()} onClick={save}>{w.save}</button>
    {!storageOK && <p role="status">{w.failure}</p>}
    {saved && <section aria-label={w.saved}><h4>{w.saved}</h4>
      <p>{saved.choice ? w.stage : w.close}</p>
      {saved.lines.map((line, i) => <p key={i}>{names[i]} · <bdi lang="en">{line}</bdi></p>)}
      <blockquote lang="ar-EG" dir="rtl">{saved.quote}</blockquote><p>{saved.reason}</p>
      {storageOK && <p role="status">{w.stored}</p>}
      <button type="button" className={button} onClick={() => download(saved)}>{w.download}</button>
    </section>}
  </section>;
}
