import { useState } from "react";
import type { SupportedLocale } from "@/lib/locale/types";
import words from "./schedule-words.json";

const required = ["AB", "AC", "AD", "BC", "BD", "CD"];
const pairs = [...required, ...required.map(p => p[1] + p[0])];
type Row = { pair: string; round: string; court: string };
type Copy = typeof words.en;

export function readSchedule(lines: string[]): Row[] {
  if (lines.length !== 6) return [];
  const rows = lines.map(line => {
    const match = /^([ABCD]{2}) ([123])([XY])$/.exec(line);
    if (!match || !pairs.includes(match[1])) return null;
    return { pair: match[1], round: match[2], court: match[3] };
  });
  return rows.every((r): r is Row => r !== null) ? rows : [];
}

const format = (r: Row) => r.pair + " " + r.round + r.court;

export function checkBookings(rows: Row[], w: Copy) {
  const issues: string[] = [];
  rows.forEach((r, i) => {
    for (const other of rows.slice(i + 1)) {
      if (r.round !== other.round) continue;
      const evidence = format(r) + " ↔ " + format(other);
      for (const team of r.pair) {
        if (other.pair.includes(team)) issues.push(w.teamConflict + " · " + team + " · " + evidence);
      }
      if (r.court === other.court) issues.push(w.courtConflict + " · " + r.court + " · " + evidence);
    }
  });
  for (const pair of required) {
    const matches = rows.filter(r => r.pair.split("").sort().join("") === pair);
    if (!matches.length) issues.push(w.missing + " · " + pair);
    if (matches.length > 1) issues.push(w.repeated + " · " + matches.map(format).join(" / "));
  }
  return issues;
}

export function ScheduleLab({ scope, locale, initial, drafts }: {
  scope: string; locale: SupportedLocale; initial: string[]; drafts: { title: string; paragraphs: string[] }[];
}) {
  const w = words[locale];
  const key = scope + ":schedule-v1";
  const [rows, setRows] = useState(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
      if (Array.isArray(stored) && stored.every(v => typeof v === "string")) {
        const restored = readSchedule(stored);
        if (restored.length) return restored;
      }
    } catch { /* Start from the published table. */ }
    return readSchedule(initial);
  });
  if (!rows.length) return null;
  function save(next: Row[]) {
    setRows(next);
    try { localStorage.setItem(key, JSON.stringify(next.map(format))); } catch { /* Keep editing in memory. */ }
  }
  const issues = checkBookings(rows, w);
  const controls = [
    { field: "pair", options: pairs }, { field: "round", options: ["1", "2", "3"] },
    { field: "court", options: ["X", "Y"] },
  ] as const;
  function download() {
    const blob = new Blob([rows.map(format).join("\n") + "\n\n" + (issues.join("\n") || w.pass)], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = "KAI-07-" + locale + ".txt"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section className="space-y-3 rounded-xl border p-3">
    {drafts.map(draft => <details key={draft.title}><summary className="cursor-pointer font-semibold">{draft.title}</summary>
      {draft.paragraphs.map((p,i) => <p className="whitespace-pre-wrap py-2" key={i}>{p}</p>)}</details>)}
    <table className="w-full"><thead><tr>{controls.map(c => <th key={c.field}>{w[c.field]}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i}>{controls.map(({field,options}) => <td key={field} className="text-center">
        <select className="min-h-11 rounded border px-2" aria-label={w[field] + " " + (i+1)} value={row[field]}
          onChange={e => save(rows.map((r,n) => n === i ? {...r,[field]:e.target.value} : r))}>
          {options.map(o => <option key={o}>{o}</option>)}</select></td>)}</tr>)}</tbody></table>
    <div aria-live="polite"><strong>{w.check}</strong>{issues.length ? <ul>{issues.map((v,i) => <li key={i}>{v}</li>)}</ul> : <p>{w.pass}</p>}</div>
    <p>{w.saved}</p><div className="flex flex-wrap gap-3">
      <button type="button" className="min-h-11 rounded border px-3" onClick={download}>{w.download}</button>
      <button type="button" className="min-h-11 underline" onClick={() => save(readSchedule(initial))}>{w.reset}</button></div>
  </section>;
}