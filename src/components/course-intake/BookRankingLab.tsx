import { useEffect, useRef, useState } from "react";
import { projectWeight, rankBooks } from "./book-ranking";
import copy from "./book-labels.json";

type Values = Record<string, string | number>;
type Locale = keyof typeof copy;
const projectKey = (scope: string) => "book-ranking:v1:" + scope;

export function rememberBookProject(scope: string, values: Values) {
  try { localStorage.setItem(projectKey(scope), JSON.stringify(values)); }
  catch { /* The platform retains the official submission in the learning record. */ }
}

export function BookRankingLab({ locale, values, scope }: { locale: Locale; values?: Values; scope: string }) {
  const w = copy[locale];
  const [saved, setSaved] = useState<Values | null>(null);
  const record = useRef<HTMLElement>(null);
  useEffect(() => {
    try { setSaved(JSON.parse(localStorage.getItem(projectKey(scope)) ?? "null")); }
    catch { setSaved(null); }
  }, [scope, values === undefined]);
  const current = values ?? saved;
  const weight = projectWeight(current?.weight);
  if (weight === null) return values ? <p>{w.choose}</p> : null;
  function download() {
    if (!record.current) return;
    const doc = document.implementation.createHTMLDocument(w.title);
    doc.documentElement.lang = locale === "en" ? "en" : "ar";
    doc.documentElement.dir = locale === "en" ? "ltr" : "rtl";
    const meta = doc.createElement("meta");
    meta.setAttribute("charset", "utf-8");
    doc.head.append(meta);
    const style = doc.createElement("style");
    style.textContent = "body{font:18px/1.6 system-ui;max-width:50rem;padding:1rem;margin:auto}td,th{border:1px solid #999;padding:.4rem}table{border-collapse:collapse}p{white-space:pre-wrap;overflow-wrap:anywhere}";
    doc.head.append(style);
    doc.body.append(record.current.cloneNode(true));
    const href = URL.createObjectURL(new Blob(["<!doctype html>", doc.documentElement.outerHTML], { type: "text/html;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = "KAI-10-" + locale + ".html";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  return <div className="space-y-3">
    <section ref={record} aria-label={w.rank} className="space-y-3 rounded-xl border p-4">
      <h3 className="font-bold">{values ? w.rank : w.submitted}</h3>
      <p>{w.tie}</p>
      {[1, weight].map((n, index) => {
        const { rows, counts } = rankBooks(n);
        return <div key={n} className="space-y-2">
          <h4 className="font-bold">{index ? w.after : w.before} · {w.weight} {n}</h4>
          <table className="w-full text-start">
            <thead><tr><th scope="col">{w.profile}</th><th scope="col">{w.rank}</th></tr></thead>
            <tbody>{rows.map(row => <tr key={row.profile}><th scope="row">{row.profile}</th>
              <td dir="ltr" className="text-center">{row.order.map(book => book.id + " (" + book.score + ")").join(" → ")}</td></tr>)}</tbody>
          </table>
          <p>{w.counts} · <bdi dir="ltr">A = {counts.A} · B = {counts.B} · C = {counts.C}</bdi></p>
        </div>;
      })}
      {!values && <><h4>{w.prediction}</h4><p className="whitespace-pre-wrap break-words">{current?.prediction}</p><h4>{w.reason}</h4><p className="whitespace-pre-wrap break-words">{current?.reason}</p></>}
    </section>
    {!values && <button type="button" className="min-h-11 rounded border px-4" onClick={download}>{w.download}</button>}
  </div>;
}

