import { describe, expect, it } from "vitest";
import { Response as UndiciResponse } from "undici";
import {
  createPublicRequestPolicy,
  type ResolvedAddress,
} from "../../src/infrastructure/public-request-policy.js";
import {
  createPublicPageFetcher,
  type PublicPageFetcherOptions,
} from "../../src/infrastructure/public-page-fetcher.js";

type MockFetch = NonNullable<PublicPageFetcherOptions["fetchImpl"]>;

const publicAddress: ResolvedAddress = {
  address: "93.184.216.34",
  family: 4,
};

function response(
  status: number,
  body = "",
  headers: Record<string, string> = {},
): UndiciResponse {
  return new UndiciResponse(body, { status, headers });
}

function makeFetcher(
  fetchImpl: MockFetch,
  options: Omit<PublicPageFetcherOptions, "policy" | "fetchImpl"> = {},
  hosts = ["jobs.example.test"],
  resolve: (hostname: string) => Promise<ResolvedAddress[]> = async () => [
    publicAddress,
  ],
) {
  return createPublicPageFetcher({
    policy: createPublicRequestPolicy(hosts, resolve),
    fetchImpl,
    minRequestIntervalMs: 0,
    ...options,
  });
}

describe("public page fetch policy", () => {
  it("blocks unapproved hosts before making a request", async () => {
    let calls = 0;
    const fetchPage = makeFetcher(async () => {
      calls += 1;
      return response(200, "<html></html>", { "content-type": "text/html" });
    });
    const result = await fetchPage("https://other.example.test/job");

    expect(result.status).toBe("policyBlocked");
    expect(calls).toBe(0);
  });

  it("obeys robots disallow rules and crawl-delay", async () => {
    const calls: Array<{ url: string; at: number }> = [];
    const fetchImpl: MockFetch = async (url) => {
      calls.push({ url, at: Date.now() });
      if (url.endsWith("/robots.txt")) {
        return response(
          200,
          "User-agent: *\nDisallow: /jobs\nCrawl-delay: 0.01",
          { "content-type": "text/plain" },
        );
      }
      return response(200, "<html>Job</html>", {
        "content-type": "text/html",
      });
    };
    const fetchPage = makeFetcher(fetchImpl, { maxRobotsDelayMs: 1000 });
    const disallowed = await fetchPage("https://jobs.example.test/jobs/1");

    expect(disallowed.status).toBe("policyBlocked");
    expect(calls).toHaveLength(1);

    const allowedFetcher = makeFetcher(
      async (url) => {
        calls.push({ url, at: Date.now() });
        if (url.endsWith("/robots.txt")) {
          return response(200, "User-agent: *\nCrawl-delay: 0.01", {
            "content-type": "text/plain",
          });
        }
        return response(200, "<html>Job</html>", {
          "content-type": "text/html",
        });
      },
      { maxRobotsDelayMs: 1000 },
    );
    calls.length = 0;
    const allowed = await allowedFetcher("https://jobs.example.test/jobs/1");
    expect(allowed.status).toBe("fetched");
    expect(calls).toHaveLength(2);
    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(8);
  });

  it("revalidates redirects and blocks redirects resolving to private addresses", async () => {
    const calls: string[] = [];
    const fetchImpl: MockFetch = async (url) => {
      calls.push(url);
      if (url.endsWith("/robots.txt")) {
        return response(404);
      }
      return response(302, "", { location: "http://internal.example.test/private" });
    };
    const fetchPage = makeFetcher(
      fetchImpl,
      {},
      ["jobs.example.test", "internal.example.test"],
      async (hostname) =>
        hostname === "internal.example.test"
          ? [{ address: "127.0.0.1", family: 4 }]
          : [publicAddress],
    );
    const result = await fetchPage("https://jobs.example.test/job");

    expect(result.status).toBe("policyBlocked");
    expect(calls).toHaveLength(2);
  });

  it("returns an explicit policy block for malformed redirect locations", async () => {
    const fetchPage = makeFetcher(async (url) =>
      url.endsWith("/robots.txt")
        ? response(404)
        : response(302, "", { location: "http://[" }),
    );

    await expect(fetchPage("https://jobs.example.test/job")).resolves.toMatchObject({
      status: "policyBlocked",
      reason: "Redirect target is not a valid HTTP(S) URL.",
    });
  });

  it("distinguishes HTTP errors, unsupported content, rate limits, and oversized bodies", async () => {
    const cases: Array<{
      name: string;
      result: UndiciResponse;
      expected: string;
    }> = [
      { name: "HTTP not found", result: response(404), expected: "notFound" },
      { name: "HTTP gone", result: response(410), expected: "gone" },
      { name: "HTTP error", result: response(500), expected: "httpError" },
      {
        name: "unsupported content",
        result: response(200, "not html", { "content-type": "application/pdf" }),
        expected: "unsupportedContent",
      },
      {
        name: "rate limited",
        result: response(429, "", { "retry-after": "2" }),
        expected: "rateLimited",
      },
      {
        name: "oversized response",
        result: response(200, "123456", { "content-type": "text/html" }),
        expected: "responseTooLarge",
      },
    ];

    for (const testCase of cases) {
      const fetchPage = makeFetcher(async (url) =>
        url.endsWith("/robots.txt") ? response(404) : testCase.result,
      { maxResponseBytes: 5 });
      const result = await fetchPage("https://jobs.example.test/job");
      expect(result.status, testCase.name).toBe(testCase.expected);
    }
  });

  it("enforces request budget, redirect count, and request timeouts", async () => {
    const budgetFetcher = makeFetcher(
      async (url) =>
        url.endsWith("/robots.txt")
          ? response(404)
          : response(200, "<html></html>", { "content-type": "text/html" }),
      { requestBudget: 1 },
    );
    expect(
      (await budgetFetcher("https://jobs.example.test/job")).status,
    ).toBe("requestBudgetExceeded");

    const redirectFetcher = makeFetcher(async (url) =>
      url.endsWith("/robots.txt")
        ? response(404)
        : response(302, "", { location: "/next" }),
    { maxRedirects: 0 });
    expect(
      (await redirectFetcher("https://jobs.example.test/job")).status,
    ).toBe("redirectLimit");

    const timeoutFetcher = makeFetcher(
      async (_url, init) =>
        new Promise<UndiciResponse>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
      { timeoutMs: 1 },
    );
    expect(
      (await timeoutFetcher("https://jobs.example.test/job")).status,
    ).toBe("timeout");
  });
});
