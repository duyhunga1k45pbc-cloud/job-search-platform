import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import type {
  DiscoveredUrl,
  EmployerCandidate,
} from "../../src/application/run-discovery-only.js";
import {
  parseDiscoveryBundle,
  parseDiscoveryFile,
  runBatchExtraction,
} from "../../src/application/run-batch-extraction.js";
import { generateDiscoveryQueries } from "../../src/domain/discovery-query-generator.js";
import { generateSearchQueries } from "../../src/domain/query-generator.js";
import { DEFAULT_PERSONAL_SEARCH_PROFILE } from "../../src/domain/search-profile.js";
import { createLocalFixtureRequestPolicy } from "../fixtures/test-only-request-policy.js";

const pages: Record<
  string,
  { validThrough?: string; body?: string; location?: string | null; locationType?: string }
> = {
  "/open": { validThrough: "2999-12-31" },
  "/expired": { validThrough: "2000-01-01" },
  "/closed": {
    validThrough: "2999-12-31",
    body: "<p>Applications are closed.</p>",
  },
  "/unknown": { location: null },
  "/outside": { location: "Da Nang, Vietnam" },
  "/remote": { location: "Hanoi, Vietnam", locationType: "TELECOMMUTE" },
};

function jobPage(fields: {
  validThrough?: string;
  body?: string;
  location?: string | null;
  locationType?: string;
}): string {
  const posting = {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: "Software Engineer",
    description: "Responsibilities include building software.",
    ...(fields.location === null
      ? {}
      : { jobLocation: fields.location ?? "Hanoi, Vietnam" }),
    ...(fields.locationType === undefined
      ? {}
      : { jobLocationType: fields.locationType }),
    ...(fields.validThrough === undefined
      ? {}
      : { validThrough: fields.validThrough }),
  };
  return `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify(posting)}</script></head><body><h1>Software Engineer</h1>${fields.body ?? ""}</body></html>`;
}

async function startServer(): Promise<{
  origin: string;
  close: () => Promise<void>;
}> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/careers") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(`<!doctype html><html><head><title>Careers | Example</title></head><body><main><h1>Careers</h1><p>Browse open positions</p><a href="/jobs/backend-intern">Backend Developer Intern</a><a href="https://jobs.lever.co/example/123">Software Engineer Intern</a></main></body></html>`);
      return;
    }
    if (url.pathname === "/gone") {
      response.writeHead(410, { "content-type": "text/plain" });
      response.end("Gone");
      return;
    }
    const fields = pages[url.pathname];
    if (url.pathname === "/jobs/backend-intern") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(jobPage({ validThrough: "2999-12-31" }));
      return;
    }
    if (fields === undefined) {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("Not found");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(jobPage(fields));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Batch test server did not start.");
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) =>
          error === undefined ? resolve() : reject(error),
        );
      }),
  };
}

function discovered(
  url: string,
  queryId: string,
  snippet = "Job search result",
): DiscoveredUrl {
  return {
    url,
    title: "Software Engineer",
    snippet,
    originatingQueryIds: [queryId],
    searchObservations: [{ queryId }],
  };
}

function employerCandidate(
  url: string,
  queryId: string,
  candidateType: EmployerCandidate["candidateType"] = "careerPage",
): EmployerCandidate {
  const query = generateDiscoveryQueries({
    ...DEFAULT_PERSONAL_SEARCH_PROFILE,
    queryBudget: 12,
    discoveryStrategyAllocation: {
      jobDiscoveryShare: 0,
      employerDiscoveryShare: 1,
    },
  }).employerQueries[0]!;
  return {
    url,
    title: "Careers",
    employerDomain: new URL(url).hostname,
    candidateType,
    sectors: ["software", "technology"],
    originatingQueryIds: [queryId],
    searchObservations: [{ queryId, query }],
  };
}

describe("bounded batch extraction", () => {
  let closeServer: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await closeServer?.();
    closeServer = undefined;
  });

  it("reuses safe fetching and extraction, reporting availability and failures", async () => {
    const server = await startServer();
    closeServer = server.close;
    const discoveries = [
      discovered(`${server.origin}/open`, "query-open"),
      discovered(`${server.origin}/expired`, "query-expired"),
      discovered(`${server.origin}/closed`, "query-closed"),
      discovered(
        `${server.origin}/unknown`,
        "query-unknown",
        "Cached result: applications are open, apply now.",
      ),
      discovered(`${server.origin}/missing`, "query-missing"),
      discovered(`${server.origin}/gone`, "query-gone"),
      discovered("https://unreviewed.example/jobs/1", "query-blocked"),
    ];
    const parsed = parseDiscoveryFile(
      JSON.stringify({ run: { status: "completed" }, discoveredUrls: discoveries }),
    );

    const report = await runBatchExtraction({
      discoveredUrls: parsed,
      fetcher: {
        policy: createLocalFixtureRequestPolicy([server.origin]),
        minRequestIntervalMs: 0,
      },
    });

    expect(report.counts).toEqual({
      discovered: 7,
      blocked: 1,
      fetched: 4,
      jobDetail: 4,
      extracted: 4,
      expired: 1,
      open: 1,
      closed: 1,
      unknown: 1,
      failed: 0,
      skipped: 0,
      sourceAvailability: {
        available: 4,
        notFound: 1,
        gone: 1,
        unavailable: 0,
        blocked: 1,
        unverified: 0,
      },
      extractionOutcomes: {
        notAttempted: 3,
        success: 4,
        empty: 0,
        failure: 0,
      },
      locations: {
        confirmedHanoi: 3,
        unknown: 1,
        outsideHanoi: 0,
        remoteOnly: 0,
      },
      locationRejections: {
        outsideHanoi: 0,
        remoteOnly: 0,
      },
    });
    expect(report.jobs.map((lead) => lead.availability)).toMatchObject([
      { status: "observed", value: "open" },
      { status: "observed", value: "expired" },
      { status: "observed", value: "closed" },
    ]);
    expect(report.matches).toHaveLength(3);
    const title = report.jobs[0]?.title;
    expect(title?.status).toBe("observed");
    if (title?.status === "observed") {
      expect(title.provenance.sourceUrl).toBe(`${server.origin}/open`);
    }
    expect(report.blocked[0]).toMatchObject({
      url: "https://unreviewed.example/jobs/1",
      stage: "policy",
    });
    expect(report.urls.find((url) => url.url.endsWith("/missing"))).toMatchObject({
      status: "notFound",
      sourceAvailability: "notFound",
      applicationAvailability: "unknown",
      extractionStatus: "notAttempted",
    });
    expect(report.urls.find((url) => url.url.endsWith("/gone"))).toMatchObject({
      status: "gone",
      sourceAvailability: "gone",
      applicationAvailability: "unknown",
      extractionStatus: "notAttempted",
    });
    expect(report.urls.find((url) => url.url.endsWith("/unknown"))).toMatchObject({
      sourceAvailability: "available",
      applicationAvailability: "unknown",
      extractionStatus: "success",
    });
    expect(report.urls.find((url) => url.url.endsWith("/open"))).toMatchObject({
      sourceAvailability: "available",
      applicationAvailability: "open",
    });
    expect(report.unverifiedLocationJobs).toHaveLength(1);
    expect(report.unverifiedLocationJobs[0]?.locationVerification.status).toBe(
      "unknown",
    );
    expect(report.unverifiedLocationJobs[0]?.lead.availability).toMatchObject({
      status: "unknown",
    });
    expect(report).not.toHaveProperty("jobs.0.html");
  });

  it("keeps unknown locations separate and rejects outside-Hanoi and remote postings", async () => {
    const server = await startServer();
    closeServer = server.close;
    const report = await runBatchExtraction({
      discoveredUrls: [
        discovered(`${server.origin}/unknown`, "unknown"),
        discovered(`${server.origin}/outside`, "outside"),
        discovered(`${server.origin}/remote`, "remote"),
      ],
      fetcher: {
        policy: createLocalFixtureRequestPolicy([server.origin]),
        minRequestIntervalMs: 0,
      },
    });

    expect(report.jobs).toHaveLength(0);
    expect(report.matches).toHaveLength(0);
    expect(report.unverifiedLocationJobs).toHaveLength(1);
    expect(report.locationRejectedJobs.map(
      (entry) => entry.locationVerification.status,
    )).toEqual(["outsideHanoi", "remoteOnly"]);
    expect(report.counts.locations).toEqual({
      confirmedHanoi: 0,
      unknown: 1,
      outsideHanoi: 1,
      remoteOnly: 1,
    });
    expect(report.counts.locationRejections).toEqual({
      outsideHanoi: 1,
      remoteOnly: 1,
    });
  });

  it("never processes more than the configured maximum of 10 pages", async () => {
    const server = await startServer();
    closeServer = server.close;
    const discoveries = Array.from({ length: 11 }, (_, index) =>
      discovered(`${server.origin}/open?variant=${index}`, `query-${index}`),
    );

    const report = await runBatchExtraction({
      discoveredUrls: discoveries,
      fetcher: {
        policy: createLocalFixtureRequestPolicy([server.origin]),
        minRequestIntervalMs: 0,
      },
      maxPages: 2,
    });

    expect(report.counts).toMatchObject({
      discovered: 11,
      fetched: 2,
      extracted: 2,
      open: 2,
      skipped: 9,
    });
    expect(report.urls.filter((url) => url.status === "extracted")).toHaveLength(2);
    expect(report.urls.filter((url) => url.status === "skipped")).toHaveLength(9);
    await expect(
      runBatchExtraction({
        discoveredUrls: discoveries,
        fetcher: {
          policy: createLocalFixtureRequestPolicy([server.origin]),
          minRequestIntervalMs: 0,
        },
        maxPages: 11,
      }),
    ).rejects.toThrow("between 1 and 10");
  });

  it("rejects malformed or incomplete discovery files", () => {
    expect(() => parseDiscoveryFile("{broken")).toThrow(
      "Discovery file is not valid JSON",
    );
    expect(() => parseDiscoveryFile('{"discoveredUrls":[{"url":"not a URL"}]}'))
      .toThrow("Discovery file has an invalid shape");
  });

  it("preserves generated query provenance when loading discovery results", () => {
    const query = generateSearchQueries().find(
      (candidate) => candidate.intent.kind === "technology",
    )!;
    const discoveredUrls = parseDiscoveryFile(JSON.stringify({
      discoveredUrls: [{
        url: "https://jobs.example.test/1",
        category: "companySpecificATS",
        priorityScore: 130,
        eligibilityEvidence: [{
          field: "title",
          value: "Backend Developer Intern",
          signal: "target role and recruitment evidence",
          sourceUrl: "https://jobs.example.test/1",
          queryId: query.id,
        }],
        originatingQueryIds: [query.id],
        searchObservations: [{ queryId: query.id, query, sourceUrl: "https://www.topcv.vn/viec-lam/backend-intern/123.html" }],
      }],
    }));

    expect(discoveredUrls[0]?.searchObservations[0]?.query).toEqual(query);
    expect(discoveredUrls[0]?.searchObservations[0]?.sourceUrl).toBe(
      "https://www.topcv.vn/viec-lam/backend-intern/123.html",
    );
    expect(discoveredUrls[0]).toMatchObject({
      category: "companySpecificATS",
      priorityScore: 130,
      eligibilityEvidence: [{
        field: "title",
        sourceUrl: "https://jobs.example.test/1",
        queryId: query.id,
      }],
    });
  });

  it("reads legacy saved job-query provenance without a strategy field", () => {
    const discoveredUrls = parseDiscoveryFile(JSON.stringify({
      discoveredUrls: [{
        url: "https://jobs.example.test/1",
        originatingQueryIds: ["legacy-query"],
        searchObservations: [{
          queryId: "legacy-query",
          query: {
            id: "legacy-query",
            intent: {
              seniority: "intern",
              language: "en",
              country: "Vietnam",
              preferredLocation: "Hanoi",
              kind: "general",
            },
            text: "software engineer intern Hanoi",
          },
        }],
      }],
    }));

    expect(discoveredUrls[0]?.searchObservations[0]?.query).toMatchObject({
      strategy: "jobDiscovery",
      id: "legacy-query",
      intent: { seniority: "intern", kind: "general" },
    });
  });

  it("parses employer query provenance and traverses reviewed career pages within one shared page budget", async () => {
    const server = await startServer();
    closeServer = server.close;
    const employer = employerCandidate(
      `${server.origin}/careers`,
      "employer:software:career:en",
    );
    const query = employer.searchObservations[0]!.query!;
    const parsed = parseDiscoveryBundle(
      JSON.stringify({
        discoveredUrls: [discovered(`${server.origin}/open`, "job-query")],
        employerCandidates: [employer],
      }),
    );

    expect(parsed.employerCandidates[0]?.searchObservations[0]?.query).toMatchObject({
      strategy: "employerDiscovery",
      intent: { kind: "employer", language: "en" },
    });
    expect(query.strategy).toBe("employerDiscovery");

    const report = await runBatchExtraction({
      ...parsed,
      fetcher: {
        policy: createLocalFixtureRequestPolicy([server.origin]),
        minRequestIntervalMs: 0,
      },
      maxPages: 4,
    });

    expect(report.careerTraversal).toEqual({
      employerCandidates: 1,
      careerPagesEligible: 1,
      careerPagesAttempted: 1,
      careerPagesFetched: 1,
      jobLinksDiscovered: 2,
      jobLinksQueued: 2,
      jobLinksSkipped: 0,
      candidatesNotTraversed: 0,
    });
    expect(report.urls.map((url) => url.discoveryKind)).toEqual([
      "employerCareerPage",
      "jobCandidate",
      "careerPageJobLink",
      "careerPageJobLink",
    ]);
    expect(report.urls.find((url) => url.url.endsWith("/jobs/backend-intern")))
      .toMatchObject({
        status: "extracted",
        originatingQueryIds: ["employer:software:career:en"],
        linkObservations: [
          {
            pageUrl: `${server.origin}/careers`,
            anchorText: "Backend Developer Intern",
          },
        ],
      });
    expect(report.urls.find((url) => url.url.includes("jobs.lever.co"))).toMatchObject({
      status: "blocked",
      sourceAvailability: "blocked",
    });
    expect(report.counts.fetched).toBe(3);
    expect(report.counts.extracted).toBe(2);
    expect(report.counts.blocked).toBe(1);
    expect(report.counts.discovered).toBe(4);
    expect(report.urls).toHaveLength(4);

    const boundedReport = await runBatchExtraction({
      discoveredUrls: [discovered(`${server.origin}/open`, "job-query")],
      employerCandidates: [employer],
      fetcher: {
        policy: createLocalFixtureRequestPolicy([server.origin]),
        minRequestIntervalMs: 0,
      },
      maxPages: 2,
    });
    expect(boundedReport.counts.fetched).toBe(2);
    expect(boundedReport.careerTraversal).toMatchObject({
      careerPagesAttempted: 1,
      careerPagesFetched: 1,
      jobLinksDiscovered: 2,
      jobLinksQueued: 1,
      jobLinksSkipped: 1,
    });
    expect(boundedReport.urls.filter((url) =>
      url.status === "extracted" || url.sourceAvailability === "available",
    )).toHaveLength(2);
  });

  it("keeps unknown employer domains eligible but does not traverse them as career pages", async () => {
    const report = await runBatchExtraction({
      discoveredUrls: [],
      employerCandidates: [
        employerCandidate(
          "https://unknown-employer.example/about/team",
          "employer-query",
          "unknown",
        ),
      ],
      fetcher: {
        policy: createLocalFixtureRequestPolicy([]),
        minRequestIntervalMs: 0,
      },
    });

    expect(report.careerTraversal).toMatchObject({
      employerCandidates: 1,
      careerPagesEligible: 0,
      candidatesNotTraversed: 1,
    });
    expect(report.urls).toEqual([]);
    expect(report.counts.discovered).toBe(1);
  });
});
