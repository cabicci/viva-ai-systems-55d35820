import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";

const pageNonce = new AsyncLocalStorage<string>();

export function withPageNonce<T>(render: (nonce: string) => T): T {
  const nonce = randomBytes(18).toString("base64");
  return pageNonce.run(nonce, render, nonce);
}

export function currentPageNonce() {
  return pageNonce.getStore();
}
