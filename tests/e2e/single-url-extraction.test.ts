import { afterEach, describe, expect, it } from "vitest";
import { createSingleUrlExtractor } from "../../src/application/extract-single-url.js";
import { startLocalFixtureServer } from "../../src/infrastructure/local-fixture-server.js";
import { createLocalFixtureRequestPolicy } from "../fixtures/test-only-request-policy.js";

describe("single-URL extraction", () => {
  let closeServer: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await closeServer?.();
    closeServer = undefined;
  });

  it("uses a test-only loopback policy to fetch and extract a fixture posting", async () => {
    const fixture = await startLocalFixtureServer();
    closeServer = fixture.close;
    const extractor = createSingleUrlExtractor({
      policy: createLocalFixtureRequestPolicy([
        new URL(fixture.url).origin,
      ]),
      minRequestIntervalMs: 0,
    });

    const result = await extractor(fixture.url);
    expect(result.fetch).toMatchObject({ status: "fetched" });
    expect(result.fetch).not.toHaveProperty("html");
    expect(result.classification?.category).toBe("jobDetail");
    expect(result.extraction).toMatchObject({
      status: "success",
      method: "json-ld",
      leads: [{
        title: { status: "observed", value: "Software Engineering Intern" },
        sourceUrl: fixture.url,
      }],
    });
    expect(result.locationVerification).toEqual([
      expect.objectContaining({ status: "confirmedHanoi" }),
    ]);
  });
});
