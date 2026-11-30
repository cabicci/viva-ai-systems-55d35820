import { useEffect, useState } from "react";
import labels from "./museum-labels.json";

type Locale = keyof typeof labels;
export type MuseumCard = { id: string; title: string; paragraphs: string[] };
type Values = Record<string, string | number>;
type Stop = { card: MuseumCard; description: string; story: string };

function tour(values: Values, cards: MuseumCard[]): Stop[] | null {
  if (cards.length !== 2 || cards.some(card => card.paragraphs.length < 2)) return null;
  const first = values.order;
  if (first !== "key" && first !== "bell") return null;
  const order = first === "key" ? ["key", "bell"] : ["bell", "key"];
  const stops: Stop[] = [];
  for (const id of order) {
    const card = cards.find(c => c.id === "card-" + id);
    const description = values[id + "-description"];
    const story = values[id + "-story"];
    if (!card || typeof description !== "string" || typeof story !== "string" ||
      !description.trim() || !story.trim() || description.length > 5000 || story.length > 5000) return null;
    stops.push({ card, description: description.trim(), story: story.trim() });
  }
  return stops;
}

export function MuseumTour({ values, cards, locale, scope, notice, savedOnly = false }: {
  savedOnly?: boolean;
  values: Values; cards: MuseumCard[]; locale: Locale; scope: string; notice: string;
}) {
  const w = labels[locale];
  const storageKey = "museum-tour:v1:" + scope;
  const [preview, setPreview] = useState<Values | null>(null);
  const [storageOK, setStorageOK] = useState(true);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      setPreview(raw ? JSON.parse(raw) : null);
    } catch { setPreview(null); setStorageOK(false); }
  }, [storageKey]);
  const candidate = tour(values, cards);
  const shown = preview && typeof preview === "object" ? tour(preview, cards) : null;
  function publishPreview() {
    if (!candidate) return;
    const snapshot = { ...values };
    setPreview(snapshot);
    try { localStorage.setItem(storageKey, JSON.stringify(snapshot)); setStorageOK(true); }
    catch { setStorageOK(false); }
  }
  function download(stops: Stop[]) {
    const doc = document.implementation.createHTMLDocument(w.visitor);
    doc.documentElement.lang = locale === "en" ? "en" : "ar";
    doc.documentElement.dir = locale === "en" ? "ltr" : "rtl";
    const charset = doc.createElement("meta");
    charset.setAttribute("charset", "utf-8");
    const viewport = doc.createElement("meta");
    viewport.name = "viewport";
    viewport.content = "width=device-width, initial-scale=1";
    const style = doc.createElement("style");
    style.textContent = "body{font:18px/1.65 system-ui;color:#213b42;background:#fffcf3;max-width:48rem;margin:auto;padding:1rem}article{padding:1rem 0;border-top:1px solid #aca494}p{white-space:pre-wrap;overflow-wrap:anywhere}";
    doc.head.append(charset, viewport, style);
    const add = (parent: HTMLElement, tag: string, text: string) => {
      const element = doc.createElement(tag);
      element.textContent = text;
      parent.append(element);
    };
    add(doc.body, "h1", w.visitor);
    add(doc.body, "p", notice);
    for (const { card, description, story } of stops) {
      const article = doc.createElement("article");
      doc.body.append(article);
      add(article, "h2", card.title);
      for (const [heading, body] of [[w.desc, description], [w.ref, card.paragraphs.join("\n")], [w.story, story]]) {
        add(article, "h3", heading);
        add(article, "p", body);
      }
    }
    const url = URL.createObjectURL(new Blob(["<!doctype html>", doc.documentElement.outerHTML], { type: "text/html;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "KAI-08-" + locale + ".html";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (cards.length !== 2 || (savedOnly && !shown)) return null;
  const button = "min-h-11 rounded border px-4 py-2 disabled:opacity-50";
  return <div className="space-y-3">
    {!savedOnly && !candidate && <p>{w.complete}</p>}
    {!savedOnly && <button type="button" className={button} disabled={!candidate} onClick={publishPreview}>{w.preview}</button>}
    {shown && <section aria-label={w.visitor} className="space-y-3 rounded-xl border p-4">
      <h3 className="font-bold">{w.visitor}</h3><p>{notice}</p>
      {shown.map(({card, description, story}, i) => <article key={card.id} className="space-y-2 border-t py-3">
        <h4 className="font-bold">{i + 1} · {card.title}</h4>
        <h5>{w.desc}</h5><p className="whitespace-pre-wrap break-words">{description}</p>
        <h5>{w.ref}</h5>{card.paragraphs.map(line => <p key={line}>{line}</p>)}
        <h5>{w.story}</h5><p className="whitespace-pre-wrap break-words">{story}</p>
      </article>)}
      <p role="status">{storageOK ? w.saved : w.error}</p>
      <button type="button" className={button} onClick={() => download(shown)}>{w.download}</button>
    </section>}
  </div>;
}

