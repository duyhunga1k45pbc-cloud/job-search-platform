import { describe, expect, it } from "vitest";
import { createUrlFrontier } from "../../src/discovery/url-frontier.js";

describe("URL frontier", () => {
  it("enforces capacity, deduplicates canonical URLs, and takes highest priority first", () => {
    const frontier = createUrlFrontier(2);
    const first = frontier.enqueue({
      url: "https://example.test/first?utm_source=search",
      discoveredFrom: "query-1",
      priority: 1,
      depth: 0,
    });
    const second = frontier.enqueue({
      url: "https://example.test/second",
      discoveredFrom: "query-2",
      priority: 10,
      depth: 0,
    });

    expect(first.status).toBe("accepted");
    expect(second.status).toBe("accepted");
    expect(
      frontier.enqueue({
        url: "https://example.test/first",
        discoveredFrom: "query-3",
        priority: 5,
        depth: 0,
      }).status,
    ).toBe("duplicate");
    expect(
      frontier.enqueue({
        url: "https://example.test/third",
        discoveredFrom: "query-3",
        priority: 5,
        depth: 0,
      }).status,
    ).toBe("capacityReached");

    const next = frontier.takeNext();
    expect(next?.url).toBe("https://example.test/second");
    expect(next?.status).toBe("fetching");
    expect(frontier.finish(next!.id, "fetched")).toBe(true);
    expect(frontier.takeNext()?.url).toBe(
      "https://example.test/first?utm_source=search",
    );
  });

  it("rejects non-HTTP URLs", () => {
    const frontier = createUrlFrontier(1);
    expect(
      frontier.enqueue({
        url: "file:///etc/passwd",
        discoveredFrom: "test",
        priority: 1,
        depth: 0,
      }).status,
    ).toBe("invalidUrl");
  });
});
