import { config } from "zod/v4/core";
import { StrictMode, startTransition } from "react";
import { hydrateRoot } from "react-dom/client";

// Set this before importing application schemas: Zod caches the result of its first JIT probe.
config({ jitless: true });
void import("@tanstack/react-start/client").then(({ StartClient }) => {
  startTransition(() => {
    hydrateRoot(document, <StrictMode><StartClient /></StrictMode>);
  });
});
