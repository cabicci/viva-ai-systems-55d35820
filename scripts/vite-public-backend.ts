/// <reference types="node" />
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

type Environment = Readonly<Record<string, string | undefined>>;
type ReadLayer = (name: string) => Environment;

function readLayer(name: string): Environment {
  try {
    return parseEnv(readFileSync(join(process.cwd(), name), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error("Could not read public build settings.");
  }
}

function hasEither(source: Environment) {
  return source.VITE_SUPABASE_URL !== undefined || source.VITE_SUPABASE_PUBLISHABLE_KEY !== undefined;
}

// The highest-priority source that sets either field must supply both.
// Check the unmerged pair against Vite's result. Never expand a server secret into the pair.
export function publicBuildSettings(
  mode: string,
  inherited: Environment,
  loaded: Environment,
  read: ReadLayer = readLayer,
  buildFallback?: Environment,
) {
  let source = inherited;
  if (!hasEither(source)) {
    for (const name of [".env." + mode + ".local", ".env." + mode, ".env.local", ".env"]) {
      source = read(name);
      if (hasEither(source)) break;
    }
  }
  // Never fill just one field, override loaded values, or write the fallback to process.env.
  const useFallback = buildFallback && (mode === "production" || mode === "development") &&
    !hasEither(source) && !hasEither(loaded) && !inherited.GITHUB_ACTIONS && !loaded.GITHUB_ACTIONS;
  const { url, key } = requirePublicBackend(useFallback ? buildFallback : source);
  if (useFallback) {
    for (const serverUrl of [inherited.SUPABASE_URL, loaded.SUPABASE_URL]) {
      if (serverUrl !== undefined && serverUrl.trim().replace(/\/$/, "") !== url) {
        throw new Error("Server origin does not match the public build fallback.");
      }
    }
    console.warn("Using the built-in public browser settings for this build.");
  } else if (source.VITE_SUPABASE_URL !== loaded.VITE_SUPABASE_URL ||
      source.VITE_SUPABASE_PUBLISHABLE_KEY !== loaded.VITE_SUPABASE_PUBLISHABLE_KEY) {
    throw new Error("Ambiguous public build settings. Supply both values explicitly in the same source.");
  }
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;
  const local = isLocal.test(url) && isLocal.test(source.VITE_SUPABASE_URL ?? "");
  const signedPlayback = !!useFallback || !local || loaded.VITE_SIGNED_COURSE_PLAYBACK === "true";
  const server = Object.fromEntries(Object.entries(loaded).filter(([name]) => !name.startsWith("VITE_")));
  return { url, key, signedPlayback, server };
}

export function requirePublicBackend(source: Environment) {
  const url = source.VITE_SUPABASE_URL?.trim();
  const key = source.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key) {
    const reason = !hasEither(source) ? "Both absent" :
      source.VITE_SUPABASE_URL === undefined ? "Missing VITE_SUPABASE_URL" :
      source.VITE_SUPABASE_PUBLISHABLE_KEY === undefined ? "Missing VITE_SUPABASE_PUBLISHABLE_KEY" :
      !url ? "Empty VITE_SUPABASE_URL" : "Empty VITE_SUPABASE_PUBLISHABLE_KEY";
    throw new Error("Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY together. " + reason + ".");
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid VITE_SUPABASE_URL.");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (
    (parsed.protocol !== "https:" && !(loopback && parsed.protocol === "http:")) ||
    !/^https?:\/\/[^/]+\/?$/i.test(url) || parsed.username || parsed.password || parsed.pathname !== "/" || /[?#\\\s]/.test(url)
  ) {
    throw new Error("Expected an HTTPS Supabase origin or a local HTTP origin.");
  }
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key) && !isLegacyAnonKey(key)) {
    throw new Error("Expected a public Supabase key.");
  }
  return { url: parsed.origin, key };
}

// A format check only. An untrusted claim never grants any permission.
function isLegacyAnonKey(key: string) {
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) return false;
  try {
    return JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8"))?.role === "anon";
  } catch {
    return false;
  }
}
