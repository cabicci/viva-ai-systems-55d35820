// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, cloudflare (build-only),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... } }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { loadEnv, type ConfigEnv } from "vite";
import { publicBuildSettings } from "./scripts/vite-public-backend";
import { packedUiCatalogs } from "./scripts/vite-ui-catalogs";
import path from "node:path";
import { computeAssistantBuildIdentities } from "./scripts/assistant/indexer-build.mjs";

// Public browser settings from the pre-475 build. Never use a server key here.
const SUPABASE_URL_FALLBACK = "https://abyqqeboyrkkwhjpwmtd.supabase.co";
const SUPABASE_PUBLISHABLE_KEY_FALLBACK = "sb_publishable_3MyGQEicwQZylzNYIufi8g_fzNWmwgX";

// Queue receipts track the algorithm; readiness also binds compiled sources and protected routes.
const { indexerBuild: assistantIndexerBuild, deploymentFingerprint: assistantDeploymentFingerprint } =
  computeAssistantBuildIdentities(__dirname);

export default function configure(env: ConfigEnv) {
  const settings = loadEnv(env.mode, process.cwd(), "");
  const fallback =
    env.command === "build"
      ? {
          VITE_SUPABASE_URL: SUPABASE_URL_FALLBACK,
          VITE_SUPABASE_PUBLISHABLE_KEY: SUPABASE_PUBLISHABLE_KEY_FALLBACK,
        }
      : undefined;
  const backend = publicBuildSettings(env.mode, process.env, settings, undefined, fallback);
  // Do not turn a file's client settings into process overrides for a later build.
  Object.assign(process.env, backend.server);
  const signedPlayback = backend.signedPlayback;

  // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
  // @cloudflare/vite-plugin builds from this — wrangler.jsonc main alone is insufficient.
  return defineConfig({
    vite: {
      plugins: [
        packedUiCatalogs(__dirname),
        {
          name: "keep-lesson-packages-server-only",
          apply: "build",
          generateBundle(_options, bundle) {
            if (this.environment.config.consumer !== "client") return;
            for (const entry of Object.values(bundle)) {
              if (entry.type !== "chunk") continue;
              for (const moduleId of entry.moduleIds) {
                const id = moduleId.replaceAll("\\", "/").split("?")[0];
                const isLocalizedBody = /\/locale-lessons\/[^/]+\/lessons\/[^/]+\.json$/.test(id);
                const isNativeBody =
                  /\/components\/intro\/lessons\/(?!index\.ts$|lesson-registry\.ts$)[^/]+\.ts$/.test(
                    id,
                  );
                if (isLocalizedBody || isNativeBody)
                  this.error("Learner lesson packages must only be bundled on the server.");
              }
            }
          },
        },
      ],
      resolve: {
        alias: [
          { find: "entities/lib/decode.js", replacement: path.resolve(__dirname, "node_modules/entities/lib/decode.js") },
          { find: "entities/lib/encode.js", replacement: path.resolve(__dirname, "node_modules/entities/lib/encode.js") },
          // Bind the bare legacy entry only. Modern htmlparser2 must resolve its
          // own entities/decode export instead of being redirected to entities 4.
          { find: /^entities$/, replacement: path.resolve(__dirname, "node_modules/entities") },
        ],
      },
      define: {
        "import.meta.env.VITE_SIGNED_COURSE_PLAYBACK": JSON.stringify(String(signedPlayback)),
        __ASSISTANT_INDEXER_BUILD__: JSON.stringify(assistantIndexerBuild),
        __ASSISTANT_INDEXER_DEPLOYMENT__: JSON.stringify(assistantDeploymentFingerprint),
        "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(backend.url),
        "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(backend.key),
      },
    },
    tanstackStart: {
      server: { entry: "server" },
    },
  })(env);
}
