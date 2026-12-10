import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { searchAdminLessons } from "./lesson-diagnostics.functions";
import type { RetrievalResult, SearchOptions } from "./platform-search.server";
export type { MatchType, RetrievalChunk, RetrievalResult, SearchOptions } from "./platform-search.server";

export async function searchPlatformContent(query: string, opts: SearchOptions = {}) {
  return (await searchAdminLessons({ data: { query, ...opts } })).results;
}

export type PlatformRetrievalState = {
  results: RetrievalResult[];
  corpusSize: number;
  isLoading: boolean;
  error: Error | null;
};

export function usePlatformRetrieval(query: string, opts: SearchOptions = {}): PlatformRetrievalState {
  const { user, loading, authGeneration } = useAuth();
  const request = useQuery({
    queryKey: ["admin-lesson-search", user?.id, authGeneration?.value, query, opts],
    enabled: !!user && !loading,
    gcTime: 0,
    retry: false,
    queryFn: () => searchAdminLessons({ data: { query, ...opts } }),
  });
  return {
    results: request.data?.results ?? [],
    corpusSize: request.data?.corpusSize ?? 0,
    isLoading: loading || request.isLoading,
    error: request.error,
  };
}
