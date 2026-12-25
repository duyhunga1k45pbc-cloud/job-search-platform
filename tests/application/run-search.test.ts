import { describe, expect, it } from "vitest";
import { createMockSearchProvider } from "../../src/discovery/search-provider.js";
import { runSearch } from "../../src/application/run-search.js";
import { generateSearchQueries } from "../../src/domain/query-generator.js";

describe("runSearch outcomes", () => {
  it("distinguishes a successful empty search from provider failure", async () => {
    const emptyResult = await runSearch({
      provider: createMockSearchProvider(),
    });
    expect(emptyResult.run.status).toBe("completed");
    expect(emptyResult.run.leadsExtracted).toBe(0);
    expect(emptyResult.run.providerOutcomes[0]?.status).toBe("empty");
    expect(emptyResult.run.providerOutcomes[0]?.resultCount).toBe(0);

    const failedResult = await runSearch({
      provider: createMockSearchProvider(
        [],
        new Map([[generateSearchQueries()[0]!.id, "mock provider unavailable"]]),
      ),
    });
    expect(failedResult.run.status).toBe("completedWithFailures");
    expect(failedResult.run.providerOutcomes[0]?.status).toBe("failure");
    expect(failedResult.run.failures[0]?.stage).toBe("provider");
  });

  it("reports fetch failures separately from empty pages", async () => {
    const result = await runSearch({
      provider: createMockSearchProvider(["http://127.0.0.1:1/job"]),
      fetchPage: async (url) => ({
        status: "networkFailure",
        requestedUrl: url,
        finalUrl: url,
        observedAt: "2026-12-17T00:00:00.000Z",
        reason: "Connection refused.",
      }),
    });

    expect(result.run.status).toBe("completedWithFailures");
    expect(result.run.failedPages).toBe(1);
    expect(result.run.failures[0]?.stage).toBe("fetch");
    expect(result.leads).toEqual([]);
  });
});
