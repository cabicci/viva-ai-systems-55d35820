import "./lib/validation-runtime";
import { QueryClient } from "@tanstack/react-query";
import { createIsomorphicFn } from "@tanstack/react-start";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { RouteError, RouteNotFound } from "@/components/site/route-boundaries";

const getPageNonce = createIsomorphicFn()
  .server(async () => (await import("./lib/page-nonce.server")).currentPageNonce())
  .client(async () => undefined);

export const getRouter = async () => {
  const queryClient = new QueryClient();
  const nonce = await getPageNonce();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    ssr: { nonce },
    defaultPreloadStaleTime: 0,
    defaultErrorComponent: RouteError,
    defaultNotFoundComponent: RouteNotFound,
  });

  return router;
};
