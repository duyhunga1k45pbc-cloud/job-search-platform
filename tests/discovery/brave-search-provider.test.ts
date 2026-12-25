import { describe, expect, it } from "vitest";
import { generateSearchQueries } from "../../src/domain/query-generator.js";
import type { SearchQuery } from "../../src/domain/models.js";
import {
  createBraveSearchProvider,
  type BraveSearchProviderOptions,
} from "../../src/infrastructure/brave-search-provider.js";

type MockFetch = NonNullable<BraveSearchProviderOptions["fetchImpl"]>;

function vietnameseQuery(): SearchQuery {
  const query = generateSearchQueries().find(
    (candidate) =>
      candidate.intent.language === "vi" &&
      candidate.intent.role === "Backend Developer",
  );
  if (query === undefined) {
    throw new Error("Expected generated Vietnamese query.");
  }
  return query;
}

function jsonResponse(body: unknown, status = 200, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("content-type", "application/json");
  return new Response(JSON.stringify(body), {
    status,
    headers: responseHeaders,
  });
}

describe("Brave Web Search provider", () => {
  it("sends configured parameters and query language, then normalizes result URLs", async () => {
    let requestUrl = "";
    let requestHeaders = new Headers();
    const fetchImpl: MockFetch = async (url, init) => {
      requestUrl = url;
      requestHeaders = new Headers(init.headers);
      return jsonResponse({
        web: {
          results: [
            { title: "Job", url: "HTTPS://Example.COM:443/jobs/1#apply" },
            { title: "Duplicate", url: "https://example.com/jobs/1#details" },
          ],
        },
      });
    };
    const provider = createBraveSearchProvider({
      apiKey: "test-token",
      parameters: {
        country: "US",
        uiLang: "en-US",
        count: 5,
        offset: 2,
        freshness: "pm",
        textDecorations: false,
      },
      fetchImpl,
    });

    const result = await provider.search(vietnameseQuery());
    const url = new URL(requestUrl);

    expect(result.status).toBe("success");
    if (result.status !== "success") {
      return;
    }
    expect(result.results).toEqual([
      { url: "https://example.com/jobs/1", title: "Job" },
      { url: "https://example.com/jobs/1", title: "Duplicate" },
    ]);
    expect(url.origin + url.pathname).toBe(
      "https://api.search.brave.com/res/v1/web/search",
    );
    expect(url.searchParams.get("search_lang")).toBe("vi");
    expect(url.searchParams.get("q")).toContain("intitle:backend");
    expect(url.searchParams.get("q")).not.toMatch(/\b(?:intern|fresher|junior)\b/i);
    expect(url.searchParams.get("q")).toContain("inbody:Python");
    expect(url.searchParams.get("q")).toBe("intitle:backend inbody:Python Hà Nội tuyển dụng");
    expect(url.searchParams.get("q")).not.toContain("-site:");
    expect(url.searchParams.get("country")).toBe("US");
    expect(url.searchParams.get("count")).toBe("5");
    expect(url.searchParams.get("offset")).toBe("2");
    expect(url.searchParams.get("freshness")).toBe("pm");
    expect(url.searchParams.get("operators")).toBe("true");
    expect(url.searchParams.get("operators_fallback")).toBe("false");
    expect(url.searchParams.get("extra_snippets")).toBe("true");
    expect(url.searchParams.get("text_decorations")).toBe("false");
    expect(requestHeaders.get("X-Subscription-Token")).toBe("test-token");
  });

  it.each([
    ["empty results", { web: { results: [] } }],
    ["null results", { web: { results: null } }],
    ["missing results", { web: {} }],
    ["null web section", { web: null }],
    ["missing web section", {}],
  ])("returns an empty outcome for a valid response with %s", async (_label, body) => {
    const provider = createBraveSearchProvider({
      apiKey: "test-token",
      fetchImpl: async () => jsonResponse(body),
    });
    expect((await provider.search(vietnameseQuery())).status).toBe("empty");
  });

  it("uses each query's freshness and allows an unrestricted query to override defaults", async () => {
    const requestFreshness: Array<string | null> = [];
    const provider = createBraveSearchProvider({
      apiKey: "test-token",
      parameters: { freshness: "pm" },
      fetchImpl: async (requestUrl) => {
        requestFreshness.push(new URL(requestUrl).searchParams.get("freshness"));
        return jsonResponse({ web: { results: [] } });
      },
    });

    await provider.search({ ...vietnameseQuery(), freshness: "pd" });
    await provider.search({ ...vietnameseQuery(), freshness: null });

    expect(requestFreshness).toEqual(["pd", null]);
  });

  it("preserves rate-limited, malformed-response, and HTTP failure outcomes", async () => {
    const limitedProvider = createBraveSearchProvider({
      apiKey: "test-token",
      fetchImpl: async () =>
        jsonResponse({ message: "Too many requests" }, 429, {
          "retry-after": "3",
        }),
    });
    const limited = await limitedProvider.search(vietnameseQuery());
    expect(limited).toMatchObject({
      status: "rateLimited",
      retryAfterMs: 3000,
    });

    for (const body of [
      { web: { results: "invalid" } },
      { web: { results: [{ title: "No URL" }] } },
      null,
    ]) {
      const malformedProvider = createBraveSearchProvider({
        apiKey: "test-token",
        fetchImpl: async () => jsonResponse(body),
      });
      expect(await malformedProvider.search(vietnameseQuery())).toMatchObject({
        status: "failure",
        reason: "Brave returned a response with an invalid web-results shape.",
      });
    }

    const providerErrorProvider = createBraveSearchProvider({
      apiKey: "test-token",
      fetchImpl: async () =>
        jsonResponse({ error: { code: "INVALID_API_KEY", message: "Invalid token." } }),
    });
    expect(await providerErrorProvider.search(vietnameseQuery())).toMatchObject({
      status: "failure",
      reason: "Brave Search API error (INVALID_API_KEY): Invalid token.",
    });

    const httpFailureProvider = createBraveSearchProvider({
      apiKey: "test-token",
      fetchImpl: async () => jsonResponse({ message: "Unavailable" }, 503),
    });
    expect(await httpFailureProvider.search(vietnameseQuery())).toMatchObject({
      status: "failure",
      reason: "Brave Search API returned HTTP 503.",
    });
  });

  it("does not make requests after cancellation or beyond its query budget", async () => {
    let requestCount = 0;
    const provider = createBraveSearchProvider({
      apiKey: "test-token",
      maxQueries: 1,
      fetchImpl: async () => {
        requestCount += 1;
        return jsonResponse({ web: { results: [] } });
      },
    });

    const controller = new AbortController();
    controller.abort();
    expect(
      (await provider.search(vietnameseQuery(), controller.signal)).status,
    ).toBe("cancelled");
    expect((await provider.search(vietnameseQuery())).status).toBe("empty");
    expect((await provider.search(vietnameseQuery())).status).toBe("failure");
    expect(requestCount).toBe(1);
  });

  it("returns an explicit timeout failure", async () => {
    const provider = createBraveSearchProvider({
      apiKey: "test-token",
      timeoutMs: 1,
      fetchImpl: async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    });

    expect((await provider.search(vietnameseQuery())).status).toBe("failure");
  });

  it("returns a failure without an API key and validates parameters", async () => {
    const noKeyProvider = createBraveSearchProvider({
      apiKey: "",
      fetchImpl: async () => {
        throw new Error("Fetch must not be called.");
      },
    });
    expect((await noKeyProvider.search(vietnameseQuery())).status).toBe(
      "failure",
    );
    expect(() =>
      createBraveSearchProvider({
        apiKey: "test-token",
        parameters: { count: 21 },
      }),
    ).toThrow();
  });

  it("rejects queries beyond Brave's character or word limits without requesting", async () => {
    let requestCount = 0;
    const provider = createBraveSearchProvider({
      apiKey: "test-token",
      fetchImpl: async () => {
        requestCount += 1;
        return jsonResponse({ web: { results: [] } });
      },
    });
    const query = vietnameseQuery();

    expect(
      await provider.search({ ...query, text: "a".repeat(601) }),
    ).toMatchObject({
      status: "failure",
      reason: expect.stringContaining("600 characters"),
    });
    expect(
      await provider.search({
        ...query,
        text: Array.from({ length: 76 }, () => "term").join(" "),
      }),
    ).toMatchObject({
      status: "failure",
      reason: expect.stringContaining("75 words"),
    });
    expect(requestCount).toBe(0);
  });
});
