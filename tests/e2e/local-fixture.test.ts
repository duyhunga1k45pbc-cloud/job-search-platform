import { afterEach, describe, expect, it } from "vitest";
import { runSearch } from "../../src/application/run-search.js";
import { createMockSearchProvider } from "../../src/discovery/search-provider.js";
import { startLocalFixtureServer } from "../../src/infrastructure/local-fixture-server.js";
import { fetchLocalFixturePage } from "../../src/infrastructure/native-fetch.js";

describe("local HTTP fixture vertical slice", () => {
  let closeServer: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await closeServer?.();
    closeServer = undefined;
  });

  it("searches, fetches with native fetch, extracts, and classifies a JobPosting", async () => {
    const fixture = await startLocalFixtureServer();
    closeServer = fixture.close;

    const result = await runSearch({
      provider: createMockSearchProvider([fixture.url]),
      fetchPage: fetchLocalFixturePage,
      now: () => new Date("2026-12-17T00:00:00.000Z"),
    });

    expect(result.run.status).toBe("completed");
    expect(result.run.queryCount).toBe(12);
    expect(result.run.pagesAttempted).toBe(1);
    expect(result.run.pagesFetched).toBe(1);
    expect(result.run.leadsExtracted).toBe(1);
    expect(result.leads[0]).toMatchObject({
      sourceUrl: fixture.url,
      roleClassification: { outcome: "supported" },
      seniorityClassification: { outcome: "intern" },
      title: { status: "observed", value: "Software Engineering Intern" },
      employer: { status: "observed", value: "Example Vietnam" },
    });
    expect(JSON.stringify(result)).not.toContain('"html"');
  });
});
