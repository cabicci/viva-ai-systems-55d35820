// Keep the Node realm for PostgreSQL's WebAssembly, fetch, crypto and byte arrays.
// Only the rendered React tree needs a DOM. Nothing external is loaded.
import { createRequire } from "node:module";
import { afterAll, vi } from "vitest";

const { JSDOM } = createRequire(import.meta.url)("jsdom");
const dom = new JSDOM("<!doctype html><html lang='ar' dir='rtl'><body></body></html>", {
  url: "https://student.example.test/pricing?locale=ar-EG",
  pretendToBeVisual: true,
});
const view = dom.window;
for (const name of [
  "window",
  "document",
  "navigator",
  "location",
  "history",
  "localStorage",
  "sessionStorage",
  "Element",
  "Node",
  "NodeFilter",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLSelectElement",
  "HTMLButtonElement",
  "HTMLFormElement",
  "HTMLAnchorElement",
  "SVGElement",
  "Document",
  "DocumentFragment",
  "Event",
  "CustomEvent",
  "EventTarget",
  "MouseEvent",
  "KeyboardEvent",
  "FocusEvent",
  "PointerEvent",
  "MutationObserver",
  "FileReader",
  "DOMParser",
  "File",
  "Blob",
])
  vi.stubGlobal(name, view[name]);
for (const name of ["getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"]) {
  vi.stubGlobal(name, view[name].bind(view));
}
view.matchMedia = (media: string) => ({
  media,
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent: () => true,
});
vi.stubGlobal("matchMedia", view.matchMedia);
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
afterAll(() => {
  view.close();
  vi.unstubAllGlobals();
});
