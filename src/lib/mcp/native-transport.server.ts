import { createClientRpc } from "@tanstack/react-start/client-rpc";
import { runWithStartContext } from "@tanstack/start-storage-context";
import { McpFailure } from "./contracts";

export type NativeFunction = { serverFnMeta: { id: string }; method?: "GET" | "POST" };
export type AppFetch = (request: Request) => Promise<Response>;

/** Use the framework's own serializer and in-process HTTP dispatcher. This runs
 * the existing validator, authentication middleware and handler without copying
 * business logic or modifying global headers. No network self-fetch, URL supplied
 * by the caller, arbitrary function id or service-role substitution is accepted. */
export async function callNative(
  fn: NativeFunction,
  input: unknown,
  token: string,
  origin: string,
  dispatch: AppFetch,
) {
  if (!fn.serverFnMeta?.id || !["GET", "POST"].includes(fn.method ?? ""))
    throw new McpFailure("MCP_NATIVE_CONTRACT", 503);
  const rpc = createClientRpc(fn.serverFnMeta.id);
  // The Worker endpoint is outside TanStack's request context. Give only the
  // client serializer an isolated context, with no middleware/authentication
  // results. dispatch() creates the real request context and runs every native
  // middleware again. Never execute a native handler inside this context.
  const result = await runWithStartContext(
    {
      request: new Request(origin),
      startOptions: {},
      getRouter: () => {
        throw new McpFailure("MCP_NATIVE_CONTRACT", 503);
      },
      contextAfterGlobalMiddlewares: {},
      executedRequestMiddlewares: new Set(),
      handlerType: "serverFn",
    },
    () =>
      rpc({
        data: input,
        method: fn.method,
        headers: { Authorization: `Bearer ${token}`, Origin: origin },
        fetch: async (url: string, init: RequestInit) => {
          const target = new URL(url, origin);
          if (target.origin !== origin || target.pathname !== new URL(rpc.url, origin).pathname)
            throw new McpFailure("MCP_NATIVE_CONTRACT", 503);
          // workerd supports manual redirects, but not the browser's error mode.
          // Reject redirects ourselves so the native bearer never follows one.
          const response = await dispatch(new Request(target, { ...init, redirect: "manual" }));
          if (response.status >= 300 && response.status < 400)
            throw new McpFailure("MCP_NATIVE_CONTRACT", 503);
          return response;
        },
      }),
  );
  if (result?.error) throw new McpFailure("MCP_NATIVE_REJECTED", 409);
  return result?.result;
}
