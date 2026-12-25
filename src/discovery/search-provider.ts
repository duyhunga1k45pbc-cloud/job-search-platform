import type { SearchProviderResult, SearchQuery } from "../domain/models.js";

export interface SearchProvider {
  readonly name: string;
  search(query: SearchQuery, signal?: AbortSignal): Promise<SearchProviderResult>;
}

export function createMockSearchProvider(
  urls: readonly string[] = [],
  failuresByQueryId: ReadonlyMap<string, string> = new Map(),
): SearchProvider {
  return {
    name: "deterministic-mock",
    async search(query, signal) {
      if (signal?.aborted) {
        return { status: "cancelled", reason: "Search was cancelled." };
      }

      const failure = failuresByQueryId.get(query.id);
      if (failure !== undefined) {
        return { status: "failure", reason: failure };
      }

      if (urls.length === 0) {
        return {
          status: "empty",
          observedAt: "2000-01-01T00:00:00.000Z",
        };
      }

      return {
        status: "success",
        results: urls.map((url) => ({ url })),
        observedAt: "2000-01-01T00:00:00.000Z",
      };
    },
  };
}
