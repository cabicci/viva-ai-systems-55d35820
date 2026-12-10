import { config } from "zod/v4/core";

// Use Zod's interpreted validator in the browser; it does not need dynamic code generation.
if (typeof window !== "undefined") config({ jitless: true });
