import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { SearchResultItem } from "../../src/domain/models.js";
import { runDiscoveryOnly } from "../../src/application/run-discovery-only.js";
import { generateDiscoveryQueries } from "../../src/domain/discovery-query-generator.js";
import { DEFAULT_PERSONAL_SEARCH_PROFILE } from "../../src/domain/search-profile.js";
import { createMockSearchProvider } from "../../src/discovery/search-provider.js";
import {
  assessSearchResult,
  type SearchResultCategory,
} from "../../src/discovery/search-result-filter.js";

const precisionFixture = JSON.parse(
  readFileSync(
    new URL("../fixtures/discovery-precision-v7.json", import.meta.url),
    "utf8",
  ),
) as {
  jobResults: SearchResultItem[];
  employerResults: SearchResultItem[];
};

describe("runDiscoveryOnly", () => {
  it("keeps ambiguous results for review without fetching result destinations", async () => {
    const result = await runDiscoveryOnly({
      provider: createMockSearchProvider(["https://example.test/jobs#top"]),
    });

    expect(result.run.status).toBe("completed");
    expect(result.run.pagesAttempted).toBe(0);
    expect(result.run.pagesFetched).toBe(0);
    expect(result.queries).toHaveLength(12);
    expect(result.freshnessPolicy).toEqual({
      window: "pm",
      unrestrictedQueryShare: 0.25,
      unrestricted: { planned: 3, executed: 3 },
      freshnessFiltered: { planned: 9, executed: 9 },
    });
    expect(result.profileId).toBe("personal-vietnam-engineering");
    expect(result.discoveredUrls).toHaveLength(0);
    expect(result.reviewCandidates).toHaveLength(1);
    expect(result.reviewCandidates[0]).toMatchObject({
      url: "https://example.test/jobs#top",
      category: "careerPage",
      originatingQueryIds: result.queries.map((query) => query.id),
    });
    expect(result.reviewCandidates[0]?.searchObservations[0]?.query).toEqual(
      result.queries[0],
    );
  });

  it("preserves result snippets and every query that produced a duplicate URL", async () => {
    const result = await runDiscoveryOnly({
      provider: {
        name: "multi-query",
        async search(query) {
          return {
            status: "success",
            observedAt: "2026-12-17T00:00:00.000Z",
            results: [
              {
                url: "https://example.test/jobs/1",
                title: `Backend Developer Intern - ${query.id}`,
                snippet: `Location: Hanoi. Snippet for ${query.id}`,
              },
            ],
          };
        },
      },
    });

    expect(result.discoveredUrls).toHaveLength(1);
    expect(result.discoveredUrls[0]?.originatingQueryIds).toEqual(
      result.queries.map((query) => query.id),
    );
    expect(result.discoveredUrls[0]?.searchObservations[1]).toMatchObject({
      query: {
        intent: {
          role: "Backend Developer",
          language: "vi",
          kind: "technology",
        },
      },
      title: `Backend Developer Intern - ${result.queries[1]?.id}`,
      snippet: `Location: Hanoi. Snippet for ${result.queries[1]?.id}`,
    });
  });

  it("preserves rate-limit outcomes and retry delays in the run report", async () => {
    const result = await runDiscoveryOnly({
      provider: {
        name: "rate-limited",
        async search() {
          return {
            status: "rateLimited",
            reason: "Too many requests.",
            retryAfterMs: 3000,
          };
        },
      },
    });

    expect(result.run.providerOutcomes[0]).toMatchObject({
      status: "rateLimited",
      retryAfterMs: 3000,
    });
    expect(result.run.status).toBe("failed");
  });

  it("filters irrelevant results before frontier capacity and preserves employer and ATS postings", async () => {
    const profile = {
      ...DEFAULT_PERSONAL_SEARCH_PROFILE,
      queryBudget: 1,
    };
    const results = [
      {
        url: "https://www.linkedin.com/jobs/view/1",
        title: "Backend Developer Intern",
        snippet: "Location: Hanoi. Apply now.",
      },
      {
        url: "https://company.example/blog/hiring",
        title: "How to hire software developers in Vietnam",
      },
      {
        url: "https://company.example/research/salary",
        title: "Vietnam IT salary report 2026",
      },
      {
        url: "https://baomoi.com/it-market",
        title: "Ngành IT thất thế",
        snippet: "Industry report discusses fewer entry-level positions.",
      },
      {
        url: "https://news.example/it-market",
        title: "Ngành IT thất thế",
        snippet: "Industry report discusses fewer entry-level positions.",
      },
      {
        url: "https://company.example/jobs/2",
        title: "Senior Backend Engineer",
      },
      {
        url: "https://company.example/jobs/3",
        title: "Backend Engineer tại Nairobi, Kenya",
      },
      {
        url: "https://company.example/jobs/remote",
        title: "Fully Remote Backend Developer Intern",
      },
      {
        url: "https://jobs.elevolt.co.ke/careers/1",
        title: "Software Engineer Intern",
      },
      {
        url: "https://company.example/jobs/frontend",
        title: "Frontend Developer",
      },
      {
        url: "javascript:alert(1)",
        title: "Software Engineer",
      },
      {
        url: "https://careers.example.com/jobs/1",
        title: "Software Engineering Intern",
        snippet: "Location: Hanoi. Collaborate with senior backend engineers on the platform.",
      },
      {
        url: "https://job-boards.greenhouse.io/enterpret/jobs/1",
        title: "[Backend] Software Engineering Intern at Enterpret",
        snippet: "Location: Hanoi. Apply now.",
      },
      {
        url: "https://jobs.lever.co/fampay/1",
        title: "Backend Engineering Intern",
        snippet: "Location: Hanoi. Apply now.",
      },
      {
        url: "https://snapchat.wd1.myworkdayjobs.com/jobs/1",
        title: "Software Engineer Intern",
        snippet: "Location: Hanoi. Apply now.",
      },
      {
        url: "https://careers.example.com/jobs/unknown",
        title: "Software Engineer",
        snippet: "Location: Hanoi. Apply now.",
      },
    ];
    const result = await runDiscoveryOnly({
      profile,
      maxUrls: 5,
      provider: {
        name: "precision-test",
        async search() {
          return {
            status: "success",
            observedAt: "2026-12-17T00:00:00.000Z",
            results,
          };
        },
      },
    });
    expect(result.discoveredUrls.map(({ url }) => url)).toEqual([
      "https://job-boards.greenhouse.io/enterpret/jobs/1",
      "https://jobs.lever.co/fampay/1",
      "https://www.linkedin.com/jobs/view/1",
      "https://careers.example.com/jobs/1",
      "https://snapchat.wd1.myworkdayjobs.com/jobs/1",
    ]);
    expect(result.rejectedCount).toBeGreaterThan(0);
    expect(result.rejectionCounts).toMatchObject({
      invalidUrl: 1,
      domainDenylist: 1,
      irrelevantArticle: 0,
      newsArticle: 3,
      seniorityMismatch: 1,
      locationMismatch: 0,
      remoteOnly: 0,
      unrelatedRole: 1,
    });
    expect(result.rejectedUrls.find(({ url }) => url.includes("baomoi.com")))
      .toMatchObject({ rejectionReasons: ["domainDenylist"] });
    expect(result.reviewCandidates.map(({ url }) => url).sort()).toEqual([
      "https://company.example/jobs/3",
      "https://company.example/jobs/remote",
      "https://jobs.elevolt.co.ke/careers/1",
    ].sort());
  });

  it("accepts individual job-board postings while separating listings and non-job pages", () => {
    const postingUrls = [
      "https://www.linkedin.com/jobs/view/123",
      "https://www.topcv.vn/viec-lam/backend-developer-intern/691343.html",
      "https://itviec.com/it-jobs/backend-developer-intern-at-acme",
      "https://vn.indeed.com/viewjob?jk=abc123",
      "https://www.glassdoor.com/job-listing/backend-developer-intern-JV123.htm",
      "https://vn.joboko.com/viec-lam-backend-developer-intern-xvi6084813",
      "https://www.vietnamworks.com/backend-developer-intern--1990946-jv",
      "https://viecoi.vn/viec-lam/backend-developer-intern/123.html",
    ];
    for (const url of postingUrls) {
      expect(
        assessSearchResult(
          {
            url,
            title: "Backend Developer Intern at Acme",
            snippet: "Location: Hanoi. Apply now.",
          },
          "jobDiscovery",
          DEFAULT_PERSONAL_SEARCH_PROFILE,
          "board-posting-query",
        ),
      ).toMatchObject({
        category: "jobBoardPosting",
        eligibility: "eligible",
        target: "job",
      });
    }

    const listings = [
      {
        url: "https://itviec.com/it-jobs/full-stack-developer",
        title: "full stack developer Jobs in Viet Nam | ITviec",
      },
      {
        url: "https://itviec.com/viec-lam-it/backend/ha-noi",
        title: "Tuyển dụng backend, việc làm IT chất nhất tại Ha Noi | ITviec",
      },
      {
        url: "https://www.vietnamworks.com/web-developer-kv",
        title: "Tuyển dụng 118 việc làm Web Developer lương cao, phúc lợi tốt",
      },
      {
        url: "https://www.topcv.vn/tim-viec-lam-fresher-backend-tai-ha-noi-kl1",
        title: "Tuyển dụng 99 việc làm Fresher Backend tại Hà Nội",
      },
      {
        url: "https://www.glassdoor.com/Job/hanoi-python-backend-developer-jobs-SRCH_123.htm",
        title: "34 Python Backend Developer Jobs in Hanoi | Glassdoor",
      },
      {
        url: "https://vn.indeed.com/q-backend-golang-jobs.html",
        title: "400+ Backend Golang Jobs, Employment in Hanoi | Indeed",
      },
    ];
    for (const item of listings) {
      expect(
        assessSearchResult(
          item,
          "jobDiscovery",
          DEFAULT_PERSONAL_SEARCH_PROFILE,
          "board-list-query",
        ),
      ).toMatchObject({
        category: "jobListing",
        eligibility: "rejected",
        rejectionReason: "jobListing",
      });
    }

    expect(
      assessSearchResult(
        {
          url: "https://www.glassdoor.com/Salaries/hanoi-junior-software-engineer-salary.htm",
          title: "Salary: Junior Software Engineer in Hanoi",
        },
        "jobDiscovery",
        DEFAULT_PERSONAL_SEARCH_PROFILE,
        "non-job-query",
      ),
    ).toMatchObject({
      category: "newsArticle",
      rejectionReason: "newsArticle",
    });
    expect(
      assessSearchResult(
        {
          url: "https://www.topcv.vn/viec-lam/frontend-intern/123.html",
          title: "Frontend Developer Intern at Acme",
          snippet: "Location: Hanoi. Apply now.",
        },
        "jobDiscovery",
        DEFAULT_PERSONAL_SEARCH_PROFILE,
        "unrelated-job-query",
      ),
    ).toMatchObject({
      category: "jobBoardPosting",
      rejectionReason: "unrelatedRole",
    });
  });

  it("scores equally relevant postings equally across employer, ATS and job board sources", async () => {
    const results = [
      { url: "https://acme.example/jobs/backend-intern", category: "jobDetail" },
      { url: "https://jobs.lever.co/acme/123", category: "companySpecificATS" },
      { url: "https://www.topcv.vn/viec-lam/backend-intern/123.html", category: "jobBoardPosting" },
    ].map(({ url, category }) => ({
      url,
      category,
      title: "Backend Developer Intern",
      snippet: "Location: Hanoi. Build Python APIs.",
    }));

    const assessments = results.map((result) =>
      assessSearchResult(result, "jobDiscovery", DEFAULT_PERSONAL_SEARCH_PROFILE, "equal-sources"),
    );
    expect(assessments.map(({ category }) => category)).toEqual(
      results.map(({ category }) => category),
    );
    expect(assessments.every(({ eligibility }) => eligibility === "eligible")).toBe(true);
    expect(new Set(assessments.map(({ priorityScore }) => priorityScore)).size).toBe(1);

    // With only one frontier slot, more relevant content must beat source type.
    const discovered = await runDiscoveryOnly({
      profile: { ...DEFAULT_PERSONAL_SEARCH_PROFILE, queryBudget: 1 },
      maxUrls: 1,
      provider: {
        name: "equal-source-ranking",
        async search() {
          return {
            status: "success",
            observedAt: "2026-12-17T00:00:00Z",
            results: [
              { ...results[0]!, title: "Backend Developer Junior", snippet: "Location: Hanoi. Apply now." },
              { ...results[1]!, title: "Backend Developer Junior", snippet: "Location: Hanoi. Apply now." },
              results[2]!,
            ],
          };
        },
      },
    });
    expect(discovered.discoveredUrls.map(({ url }) => url)).toEqual([results[2]!.url]);
  });

  it("deduplicates equivalent postings across sources and prefers the employer URL", async () => {
    const boardUrl =
      "https://www.topcv.vn/viec-lam/backend-developer-intern-at-acme/123.html";
    const employerUrl = "https://acme.example/jobs/backend-developer-intern";
    const result = await runDiscoveryOnly({
      profile: {
        ...DEFAULT_PERSONAL_SEARCH_PROFILE,
        queryBudget: 1,
      },
      provider: {
        name: "cross-source-deduplication",
        async search() {
          return {
            status: "success",
            observedAt: "2026-12-17T00:00:00.000Z",
            results: [
              {
                url: boardUrl,
                title: "Backend Developer Intern at Acme | TopCV",
                snippet: "Location: Hanoi. Build Python services.",
              },
              {
                url: employerUrl,
                title: "Backend Developer Intern at Acme",
                snippet: "Location: Hanoi. Build Python services.",
              },
              {
                url: "https://other.example/jobs/backend-developer-intern",
                title: "Backend Developer Intern at Other Company",
                snippet: "Location: Hanoi. Build Python services.",
              },
            ],
          };
        },
      },
    });

    expect(result.discoveredUrls).toHaveLength(2);
    const acme = result.discoveredUrls.find(({ url }) => url === employerUrl);
    expect(acme).toMatchObject({
      category: "jobDetail",
      originatingQueryIds: [result.queries[0]?.id],
    });
    expect(acme?.searchObservations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceUrl: boardUrl, queryId: result.queries[0]?.id }),
        expect.objectContaining({ sourceUrl: employerUrl, queryId: result.queries[0]?.id }),
      ]),
    );
    expect(acme?.eligibilityEvidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceUrl: boardUrl }),
        expect.objectContaining({ sourceUrl: employerUrl }),
      ]),
    );
    expect(result.discoveredUrls.some(({ url }) => url === boardUrl)).toBe(
      false,
    );
  });

  it("does not merge ambiguous jobs across employers or distinct requisitions", async () => {
    const results = [
      {
        url: "https://alpha.example/jobs/backend-1",
        title: "Backend Developer Intern",
        snippet: "Location: Hanoi. Build Python services.",
      },
      {
        url: "https://beta.example/jobs/backend-1",
        title: "Backend Developer Intern",
        snippet: "Location: Hanoi. Build Python services.",
      },
      {
        url: "https://acme.example/jobs/backend-1",
        title: "Backend Developer Intern at Acme",
        snippet: "Location: Hanoi. Build Python services.",
      },
      {
        url: "https://acme.example/jobs/backend-2",
        title: "Backend Developer Intern at Acme",
        snippet: "Location: Hanoi. Build Python services.",
      },
      {
        url: "https://www.topcv.vn/viec-lam/acme-backend/123.html",
        title: "Backend Developer Intern at Acme | TopCV",
        snippet: "Location: Hanoi. Build Python services.",
      },
      {
        url: "https://www.linkedin.com/jobs/view/456",
        title: "Backend Developer Intern at Acme",
        snippet: "Location: Hanoi. Build Go services.",
      },
    ];
    const report = await runDiscoveryOnly({
      profile: { ...DEFAULT_PERSONAL_SEARCH_PROFILE, queryBudget: 1 },
      provider: {
        name: "distinct-job-fixture",
        async search() {
          return { status: "success", observedAt: "2026-12-17T00:00:00Z", results };
        },
      },
    });
    expect(report.discoveredUrls.map(({ url }) => url).sort()).toEqual(
      results.map(({ url }) => url).sort(),
    );
  });

  it("does not mistake job-board descriptions about careers and salary for listings or articles", () => {
    const posting = {
      url: "https://www.topcv.vn/viec-lam/backend-fresher-java-golang-ha-noi/691343.html",
      title: "Backend Fresher (Java/Golang) at One Mount Group",
      snippet: "Location: Hanoi. Salary negotiable, training and career opportunities.",
    };
    expect(assessSearchResult(posting, "jobDiscovery", DEFAULT_PERSONAL_SEARCH_PROFILE, "v12")).toMatchObject({
      category: "jobBoardPosting",
      eligibility: "eligible",
      target: "job",
    });
    expect(assessSearchResult({
      url: "https://vn.joboko.com/viec-lam-backend-developer-fresher-golang-blockchain-xvi6084813",
      title: "Backend Developer Fresher Golang at RBX | Joboko",
      snippet: "Location: Hanoi. Apply now.",
    }, "jobDiscovery", DEFAULT_PERSONAL_SEARCH_PROFILE, "v12")).toMatchObject({
      category: "jobBoardPosting",
      eligibility: "eligible",
    });
    expect(assessSearchResult({
      ...posting,
      url: "https://www.topcv.vn/tim-viec-lam-fresher-backend-tai-ha-noi-kl1",
    }, "jobDiscovery", DEFAULT_PERSONAL_SEARCH_PROFILE, "v12")).toMatchObject({
      category: "jobListing",
      eligibility: "rejected",
    });
  });

  it("reclassifies individual postings from the saved v12 discovery report", () => {
    const results = [
      {
        "url": "https://www.topcv.vn/viec-lam/backend-fresher-java-golang-ha-noi/691343.html",
        "title": "Tuyển Backend Fresher (Java/ Golang) - Ha Noi làm việc tại CÔNG TY CỔ PHẦN ONE MOUNT GROUP",
        "snippet": "Công ty CÔNG TY CỔ PHẦN ONE MOUNT GROUP tuyển Backend Fresher (Java/ Golang) - Ha Noi tại Hà Nội, Hai Bà Trưng - Hà Nội, lương Thoả thuận, kinh nghiệm…"
      },
      {
        "url": "https://vn.joboko.com/viec-lam-backend-developer-fresher-golang-blockchain-xvi6084813",
        "title": "Tuyển Backend Developer Fresher Golang, Blockchain tại CÔNG TY TNHH CÔNG NGHỆ RBX, Việc làm - Joboko",
        "snippet": "Việc làm Backend Developer Fresher Golang, Blockchain tại CÔNG TY TNHH CÔNG NGHỆ RBX, CÔNG TY TNHH CÔNG NGHỆ RBX tuyển Backend Developer Fresher Golang, Blockchain làm việc tại Hà Nội mức…"
      }
    ];
    expect(assessSearchResult(results[0]!, "jobDiscovery", DEFAULT_PERSONAL_SEARCH_PROFILE, "v12")).toMatchObject({
      category: "jobBoardPosting",
      eligibility: "eligible",
    });
    expect(assessSearchResult(results[1]!, "jobDiscovery", DEFAULT_PERSONAL_SEARCH_PROFILE, "v12")).toMatchObject({
      category: "jobBoardPosting",
      eligibility: "eligible",
      evidence: expect.arrayContaining([
        expect.objectContaining({
          field: "snippet",
          signal: "Hanoi keyword match; job location is not yet verified.",
        }),
      ]),
    });
  });

  it("admits a visible Hanoi keyword for discovery without confirming the workplace", () => {
    const title = "Fresher/Junior Backend (Java/C++/Go) at HCL";
    const url = "https://itnavi.com.vn/job-detail/fresherjunior-backend-javacgo-21138";
    const assess = (snippet: string) => assessSearchResult(
      { url, title, snippet }, "jobDiscovery", DEFAULT_PERSONAL_SEARCH_PROFILE, "keyword-hanoi",
    );
    expect(assess("Address: Leadvisors Tower, Pham Van Dong Street, Ha Noi.")).toMatchObject({
      eligibility: "eligible",
      target: "job",
      evidence: expect.arrayContaining([
        expect.objectContaining({
          field: "snippet",
          signal: "Hanoi keyword match; job location is not yet verified.",
        }),
      ]),
    });
    expect(assess("Company has a Hanoi office. Job location: Chicago.")).toMatchObject({
      eligibility: "eligible",
      target: "job",
    });
    expect(assess("Company has a Hanoi office. Fully remote position.")).toMatchObject({
      eligibility: "eligible",
      target: "job",
    });
    expect(assess("Company has offices in Vietnam.")).toMatchObject({
      eligibility: "review",
    });
  });

  it("reviews all results without a visible Hanoi keyword rather than inferring locations", async () => {
    const profile = {
      ...DEFAULT_PERSONAL_SEARCH_PROFILE,
      queryBudget: 1,
    };
    const foreignCities = ["Warsaw", "Chicago", "Pittsburgh"];
    const result = await runDiscoveryOnly({
      profile,
      provider: {
        name: "location-evidence-test",
        async search() {
          return {
            status: "success",
            observedAt: "2026-12-17T00:00:00.000Z",
            results: [
              ...foreignCities.map((city) => ({
                url: `https://careers.example.com/jobs/backend-${city.toLowerCase()}`,
                title: `Backend Developer Intern - ${city}`,
                snippet: `Job location: ${city}. Apply now.`,
              })),
              {
                url: "https://careers.example.com/jobs/backend-unknown",
                title: "Backend Developer Intern",
                snippet: "Apply now.",
              },
            ],
          };
        },
      },
    });

    expect(result.rejectionCounts.locationMismatch).toBe(0);
    expect(result.rejectionCounts.remoteOnly).toBe(0);
    expect(result.discoveredUrls).toHaveLength(0);
    expect(result.reviewCandidates).toHaveLength(4);
    for (const city of [...foreignCities.map((city) => city.toLowerCase()), "unknown"]) {
      const candidate = result.reviewCandidates.find(
        ({ url }) => url === `https://careers.example.com/jobs/backend-${city}`,
      );
      expect(candidate).toMatchObject({
        reviewReason: "The result does not mention Hanoi in its title or snippet.",
      });
      expect(candidate?.searchObservations[0]?.query?.text).toMatch(/Hanoi|Hà Nội/i);
    }
  });

  it("reports selected and executed query coverage across all profile facets", async () => {
    const profile = {
      ...DEFAULT_PERSONAL_SEARCH_PROFILE,
      queryBudget: 12,
    };
    const result = await runDiscoveryOnly({
      profile,
      provider: {
        name: "coverage-test",
        async search() {
          return {
            status: "success",
            observedAt: "2026-12-17T00:00:00.000Z",
            results: [{
              url: "https://freshness.example.test/jobs/software-engineer-intern",
              title: "Software Engineer Intern",
              snippet: "Location: Hanoi. Apply now.",
            }],
          };
        },
      },
    });

    expect(result.queryCoverage).toMatchObject({
      budget: 12,
      planned: 12,
      executed: 12,
      byIntent: {
        general: { planned: 0, executed: 0 },
        technology: { planned: 12, executed: 12 },
        employer: { planned: 0, executed: 0 },
      },
      byLanguage: {
        en: { planned: 6, executed: 6 },
        vi: { planned: 6, executed: 6 },
      },
      bySeniority: {
        intern: { planned: 0, executed: 0 },
        fresher: { planned: 0, executed: 0 },
        junior: { planned: 0, executed: 0 },
      },
      byRole: {
        "Backend Developer": { planned: 6, executed: 6 },
        "Software Engineer": { planned: 4, executed: 4 },
        "Full-stack Developer": { planned: 2, executed: 2 },
      },
      byTechnology: {
        Python: {
          technologies: ["Python"],
          planned: 4,
          executed: 4,
        },
        "Go/Golang": {
          technologies: ["Go", "Golang"],
          planned: 4,
          executed: 4,
        },
        "Node.js/TypeScript": {
          technologies: ["Node.js", "TypeScript"],
          planned: 4,
          executed: 4,
        },
        FastAPI: {
          technologies: ["FastAPI"],
          planned: 0,
          executed: 0,
        },
      },
    });
    expect(result.freshnessPolicy).toEqual({
      window: "pm",
      unrestrictedQueryShare: 0.25,
      unrestricted: { planned: 3, executed: 3 },
      freshnessFiltered: { planned: 9, executed: 9 },
    });
    expect(
      result.discoveredUrls[0]?.searchObservations[0]?.query?.freshness,
    ).toBeDefined();
  });

  it("allocates a custom 12-query discovery budget eight-to-four and reports strategy outcomes", async () => {
    const profile = {
      ...DEFAULT_PERSONAL_SEARCH_PROFILE,
      queryBudget: 12,
      discoveryStrategyAllocation: {
        jobDiscoveryShare: 2 / 3,
        employerDiscoveryShare: 1 / 3,
      },
    };
    const plan = generateDiscoveryQueries(profile);
    expect(plan.allocation).toEqual({
      totalBudget: 12,
      jobBudget: 8,
      employerBudget: 4,
    });
    expect(plan.jobQueries).toHaveLength(8);
    expect(plan.employerQueries).toHaveLength(4);
    expect(
      plan.jobQueries.every(
        (query) =>
          query.intent.preferredLocation === "Hanoi" &&
          query.text.endsWith(query.intent.language === "en" ? "Hanoi jobs" : "Hà Nội tuyển dụng"),
      ),
    ).toBe(true);
    expect(
      plan.employerQueries.every(
        (query) =>
          query.intent.preferredLocation === "Hanoi" &&
          (query.text.endsWith("Hanoi") || query.text.endsWith("Hà Nội")),
      ),
    ).toBe(true);
    expect(
      plan.jobQueries.filter(
        (query) =>
          query.intent.role === "Backend Developer",
      ),
    ).toHaveLength(5);
    expect(
      plan.jobQueries.filter(
        (query) =>
          query.intent.technology === "Python",
      ),
    ).toHaveLength(3);
    expect(
      plan.jobQueries.filter(
        (query) =>
          query.intent.technology === "Go/Golang",
      ),
    ).toHaveLength(3);
    expect(
      plan.jobQueries.filter(
        (query) =>
          query.intent.technology === "Node.js/TypeScript",
      ),
    ).toHaveLength(2);
    expect(
      plan.jobQueries.filter(
        (query) =>
          query.intent.role === "Software Engineer",
      ),
    ).toHaveLength(2);
    expect(
      plan.jobQueries.filter(
        (query) =>
          query.intent.role === "Full-stack Developer",
      ),
    ).toHaveLength(1);
    expect(
      new Set(plan.jobQueries.map((query) => query.intent.language)),
    ).toEqual(new Set(["en", "vi"]));
    expect(
      new Set(plan.employerQueries.map((query) => query.intent.language)),
    ).toEqual(new Set(["en", "vi"]));
    const coveredSectors = new Set(
      plan.employerQueries.flatMap((query) => query.intent.sectors),
    );
    expect(coveredSectors).toEqual(
      new Set(["software", "saas", "fintech", "cybersecurity", "technology"]),
    );

    const result = await runDiscoveryOnly({
      profile,
      provider: {
        name: "dual-strategy-test",
        async search(query) {
          return {
            status: "success",
            observedAt: "2026-12-17T00:00:00.000Z",
            results: [
              query.strategy === "jobDiscovery"
                ? {
                    url: "https://company.example/jobs/engineer-intern",
                    title: "Software Engineer Intern",
                    snippet: "Location: Hanoi. Apply now.",
                  }
                : {
                    url: "https://unknown-saas.example/careers",
                    title: "Careers",
                  },
            ],
          };
        },
      },
    });

    expect(result.strategyCoverage).toEqual({
      jobDiscovery: {
        urlCapacity: 67,
        queries: { planned: 8, executed: 8 },
        outcomes: {
          success: 8,
          empty: 0,
          failure: 0,
          rateLimited: 0,
          cancelled: 0,
        },
        resultsReceived: 8,
        acceptedCandidates: 1,
        rejectedCandidates: 0,
      },
      employerDiscovery: {
        urlCapacity: 33,
        queries: { planned: 4, executed: 4 },
        outcomes: {
          success: 4,
          empty: 0,
          failure: 0,
          rateLimited: 0,
          cancelled: 0,
        },
        resultsReceived: 4,
        acceptedCandidates: 1,
        rejectedCandidates: 0,
      },
    });
    expect(result.discoveredUrls).toHaveLength(1);
    expect(result.employerCandidates).toMatchObject([
      {
        employerDomain: "unknown-saas.example",
        candidateType: "careerPage",
        sectors: expect.arrayContaining(["software", "saas"]),
      },
    ]);
  });

  it("filters employer search results before frontier capacity and retains unknown domains", async () => {
    const result = await runDiscoveryOnly({
      profile: {
        ...DEFAULT_PERSONAL_SEARCH_PROFILE,
        queryBudget: 12,
        discoveryStrategyAllocation: {
          jobDiscoveryShare: 0,
          employerDiscoveryShare: 1,
        },
      },
      maxUrls: 2,
      provider: {
        name: "employer-filter-test",
        async search(query) {
          if (query.strategy !== "employerDiscovery") {
            return { status: "empty", observedAt: "2026-12-17T00:00:00.000Z" };
          }
          return {
            status: "success",
            observedAt: "2026-12-17T00:00:00.000Z",
            results: [
              { url: "https://topcv.vn/careers", title: "Careers" },
              {
                url: "https://hire.example/services",
                title: "How to hire software developers",
              },
              {
                url: "https://newco.example/blog/companies",
                title: "Technology companies in Hanoi",
              },
              {
                url: "https://newco.example/careers",
                title: "Careers",
              },
            ],
          };
        },
      },
    });

    expect(result.employerCandidates).toHaveLength(1);
    expect(result.employerCandidates[0]?.employerDomain).toBe("newco.example");
    expect(result.rejectedCount).toBe(3);
    expect(result.rejectionCounts).toMatchObject({
      jobListing: 1,
      developerHiringService: 1,
      directory: 1,
    });
    expect(result.strategyCoverage.employerDiscovery).toMatchObject({
      acceptedCandidates: 1,
      rejectedCandidates: 3,
    });
  });

  it("classifies report examples and applies positive evidence by discovery strategy", () => {
    const categoryByUrl = new Map<string, SearchResultCategory>([
      [precisionFixture.jobResults[0]!.url, "forum"],
      [precisionFixture.jobResults[1]!.url, "jobBoardPosting"],
      [precisionFixture.jobResults[2]!.url, "encyclopedia"],
      [precisionFixture.jobResults[3]!.url, "newsArticle"],
      [precisionFixture.jobResults[4]!.url, "jobBoardPosting"],
      [precisionFixture.jobResults[5]!.url, "companySpecificATS"],
      [precisionFixture.jobResults[6]!.url, "companySpecificATS"],
      [precisionFixture.jobResults[7]!.url, "jobDetail"],
      [precisionFixture.jobResults[8]!.url, "jobDetail"],
      [precisionFixture.jobResults[9]!.url, "jobDetail"],
      [precisionFixture.jobResults[10]!.url, "unknown"],
      [precisionFixture.employerResults[0]!.url, "careerPage"],
      [precisionFixture.employerResults[1]!.url, "newsArticle"],
      [precisionFixture.employerResults[2]!.url, "directory"],
      [precisionFixture.employerResults[3]!.url, "employerWebsite"],
      [precisionFixture.employerResults[4]!.url, "jobDetail"],
    ]);

    for (const item of [
      ...precisionFixture.jobResults,
      ...precisionFixture.employerResults,
    ]) {
      const strategy = precisionFixture.employerResults.includes(item)
        ? "employerDiscovery"
        : "jobDiscovery";
      const assessment = assessSearchResult(
        item,
        strategy,
        DEFAULT_PERSONAL_SEARCH_PROFILE,
        "report-fixture-query",
      );
      expect(assessment.category).toBe(categoryByUrl.get(item.url));
    }

    const vexere = assessSearchResult(
      precisionFixture.employerResults[0]!,
      "employerDiscovery",
      DEFAULT_PERSONAL_SEARCH_PROFILE,
      "employer:vietnam",
    );
    expect(vexere).toMatchObject({
      category: "careerPage",
      eligibility: "eligible",
      target: "employer",
    });
    expect(vexere.evidence).toContainEqual(
      expect.objectContaining({
        field: "url",
        sourceUrl: precisionFixture.employerResults[0]!.url,
        queryId: "employer:vietnam",
      }),
    );

    expect(
      assessSearchResult(
        precisionFixture.employerResults[1]!,
        "employerDiscovery",
        DEFAULT_PERSONAL_SEARCH_PROFILE,
        "employer:vietnam",
      ),
    ).toMatchObject({
      category: "newsArticle",
      eligibility: "rejected",
      rejectionReason: "newsArticle",
    });
    expect(
      assessSearchResult(
        precisionFixture.employerResults[4]!,
        "employerDiscovery",
        DEFAULT_PERSONAL_SEARCH_PROFILE,
        "employer:vietnam",
      ),
    ).toMatchObject({
      category: "jobDetail",
      eligibility: "rejected",
      rejectionReason: "unrelatedRole",
    });
  });

  it("ranks Hanoi backend intern and fresher postings before applying capacity", async () => {
    const result = await runDiscoveryOnly({
      profile: {
        ...DEFAULT_PERSONAL_SEARCH_PROFILE,
        queryBudget: 12,
        discoveryStrategyAllocation: {
          jobDiscoveryShare: 2 / 3,
          employerDiscoveryShare: 1 / 3,
        },
      },
      maxUrls: 2,
      provider: {
        name: "precision-v7-report-fixture",
        async search(query) {
          return {
            status: "success",
            observedAt: "2026-12-17T00:00:00.000Z",
            results:
              query.strategy === "jobDiscovery"
                ? precisionFixture.jobResults
                : precisionFixture.employerResults,
          };
        },
      },
    });

    expect(result.discoveredUrls).toHaveLength(1);
    expect(result.discoveredUrls[0]).toMatchObject({
      url: "https://careers.example.com/jobs/backend-intern-hanoi",
      category: "jobDetail",
      priorityScore: expect.any(Number),
      originatingQueryIds: expect.arrayContaining([
        expect.stringContaining("backend-developer"),
      ]),
    });
    expect(result.employerCandidates).toMatchObject([
      {
        url: "https://careers.vexere.com/job-location/ha-noi/",
        category: "careerPage",
        candidateType: "careerPage",
      },
    ]);
    expect(result.reviewCandidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          url: "https://unknown.example/engineering",
          category: "unknown",
          reviewReason: expect.any(String),
        }),
        expect.objectContaining({
          url: "https://ats.sphinxhireai.com/careers/gravitix-technologies/jobs/4-full-stack-developer-intern",
          category: "companySpecificATS",
          reviewReason:
            "The result does not mention Hanoi in its title or snippet.",
        }),
      ]),
    );
    // The board exclusion was removed. Convin is now a posting to review,
    // not a rejected aggregator; its location is not explicit.
    expect(result.reviewCandidates).toContainEqual(expect.objectContaining({
      url: "https://careersat.tech/jobs/convin-backend-intern",
      category: "jobBoardPosting",
      reviewReason: "The result does not mention Hanoi in its title or snippet.",
    }));
    expect(result.reviewCount).toBe(3);
    expect(result.rejectionCounts).toMatchObject({
      jobListing: 0,
      jobAggregator: 0,
      forum: 1,
      encyclopedia: 1,
      directory: 1,
      newsArticle: 2,
      unrelatedRole: 2,
    });
  });

  it("keeps the query cap effective for an employer-only profile", () => {
    const plan = generateDiscoveryQueries({
      ...DEFAULT_PERSONAL_SEARCH_PROFILE,
      queryBudget: 100,
      discoveryStrategyAllocation: {
        jobDiscoveryShare: 0,
        employerDiscoveryShare: 1,
      },
    });

    expect(plan.queries).toHaveLength(100);
    expect(plan.jobQueries).toHaveLength(0);
    expect(plan.employerQueries).toHaveLength(100);
    expect(new Set(plan.queries.map((query) => query.id)).size).toBe(100);
    expect(new Set(plan.queries.map((query) => query.text)).size).toBe(100);
  });
});
