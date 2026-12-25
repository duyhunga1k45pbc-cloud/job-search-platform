import { randomUUID } from "node:crypto";
import { generateDiscoveryQueries } from "../domain/discovery-query-generator.js";
import { DEFAULT_PERSONAL_SEARCH_PROFILE } from "../domain/search-profile.js";
import {
  HANOI_CANONICAL_NAME,
  isHanoiName,
} from "../domain/hanoi-location.js";
import type {
  DiscoveryStrategy,
  EmployerSector,
  PersonalSearchProfile,
  SearchQuery,
  SearchRun,
} from "../domain/models.js";
import type { SearchProvider } from "../discovery/search-provider.js";
import { createUrlFrontier } from "../discovery/url-frontier.js";
import {
  assessSearchResult,
  jobSourcePreference,
  searchResultRejectionKey,
  type SearchResultAssessment,
  type SearchResultCategory,
  type SearchResultEvidence,
  type SearchResultRejectionReason,
} from "../discovery/search-result-filter.js";

export interface RunDiscoveryOnlyOptions {
  provider: SearchProvider;
  profile?: PersonalSearchProfile;
  preferredLocation?: string;
  maxUrls?: number;
  signal?: AbortSignal;
  now?: () => Date;
}

export interface DiscoveredUrl {
  url: string;
  title?: string;
  snippet?: string;
  category?: SearchResultCategory;
  priorityScore?: number;
  eligibilityEvidence?: SearchResultEvidence[];
  originatingQueryIds: string[];
  searchObservations: Array<{
    queryId: string;
    sourceUrl?: string;
    query?: SearchQuery;
    title?: string;
    snippet?: string;
  }>;
  linkObservations?: CareerPageLinkObservation[];
}

export interface CareerPageLinkObservation {
  pageUrl: string;
  observedAt: string;
  anchorText?: string;
}

export type EmployerPageKind = "careerPage" | "employerWebsite" | "unknown";

export interface EmployerCandidate extends DiscoveredUrl {
  employerDomain: string;
  candidateType: EmployerPageKind;
  category?: SearchResultCategory;
  sectors: EmployerSector[];
}

export interface RunDiscoveryOnlyResult {
  run: SearchRun;
  profileId: string;
  queries: SearchQuery[];
  queryCoverage: QueryCoverage;
  strategyCoverage: Record<DiscoveryStrategy, DiscoveryStrategyCoverage>;
  freshnessPolicy: {
    window: string | null;
    unrestrictedQueryShare: number;
    unrestricted: QueryCoverageEntry;
    freshnessFiltered: QueryCoverageEntry;
  };
  rejectedCount: number;
  rejectionCounts: Record<SearchResultRejectionReason, number>;
  rejectedUrls: RejectedSearchResult[];
  discoveredUrls: DiscoveredUrl[];
  employerCandidates: EmployerCandidate[];
  reviewCount: number;
  reviewCandidates: ReviewCandidate[];
}

export interface RejectedSearchResult {
  url: string;
  title?: string;
  snippet?: string;
  category?: SearchResultCategory;
  eligibilityEvidence?: SearchResultEvidence[];
  rejectionReasons: SearchResultRejectionReason[];
  originatingQueryIds: string[];
  strategies: DiscoveryStrategy[];
}

export interface ReviewCandidate extends DiscoveredUrl {
  category: SearchResultCategory;
  reviewReason: string;
}

interface CandidateObservation {
  item: { url: string; title?: string; snippet?: string };
  query: SearchQuery;
  assessment: SearchResultAssessment;
}

interface CandidateRecord {
  key: string;
  observations: CandidateObservation[];
  aliases?: string[];
}

export interface QueryCoverageEntry {
  planned: number;
  executed: number;
}

export interface QueryCoverage {
  budget: number;
  planned: number;
  executed: number;
  byIntent: Record<"general" | "technology" | "employer", QueryCoverageEntry>;
  byLanguage: Record<"en" | "vi", QueryCoverageEntry>;
  bySeniority: Record<string, QueryCoverageEntry>;
  byRole: Record<string, QueryCoverageEntry>;
  byTechnology: Record<
    string,
    QueryCoverageEntry & { technologies: string[] }
  >;
}

export interface DiscoveryStrategyCoverage {
  urlCapacity: number;
  queries: QueryCoverageEntry;
  outcomes: Record<
    "success" | "empty" | "failure" | "rateLimited" | "cancelled",
    number
  >;
  resultsReceived: number;
  acceptedCandidates: number;
  rejectedCandidates: number;
}

function createCoverage(
  profile: PersonalSearchProfile,
  queries: readonly SearchQuery[],
  executedQueryIds: ReadonlySet<string>,
): QueryCoverage {
  const entry = (): QueryCoverageEntry => ({ planned: 0, executed: 0 });
  const coverage: QueryCoverage = {
    budget: profile.queryBudget,
    planned: queries.length,
    executed: 0,
    byIntent: { general: entry(), technology: entry(), employer: entry() },
    byLanguage: { en: entry(), vi: entry() },
    bySeniority: Object.fromEntries(
      profile.seniorities.map((seniority) => [seniority, entry()]),
    ),
    byRole: Object.fromEntries(profile.roles.map((role) => [role, entry()])),
    byTechnology: Object.fromEntries(
      profile.technologyGroups.map((group) => [
        group.label,
        { ...entry(), technologies: group.technologies },
      ]),
    ),
  };
  for (const query of queries) {
    const executed = executedQueryIds.has(query.id);
    const facets: QueryCoverageEntry[] = [
      query.strategy === "employerDiscovery"
        ? coverage.byIntent.employer
        : coverage.byIntent[query.intent.kind ?? "general"],
      coverage.byLanguage[query.intent.language],
    ];
    if (query.strategy === "jobDiscovery") {
      if (query.intent.seniority !== undefined) {
        facets.push(coverage.bySeniority[query.intent.seniority]!);
      }
      if (query.intent.role !== undefined) {
        facets.push(coverage.byRole[query.intent.role]!);
      }
      if (query.intent.technology !== undefined) {
        facets.push(coverage.byTechnology[query.intent.technology]!);
      }
    }
    for (const facet of facets) {
      facet.planned += 1;
      if (executed) facet.executed += 1;
    }
    if (executed) coverage.executed += 1;
  }
  return coverage;
}

function appendDiscoveryObservation(
  existing: DiscoveredUrl,
  item: { url: string; title?: string; snippet?: string },
  query: SearchQuery,
): void {
  if (!existing.originatingQueryIds.includes(query.id)) {
    existing.originatingQueryIds.push(query.id);
  }
  existing.searchObservations.push({
    queryId: query.id,
    sourceUrl: item.url,
    query,
    ...(item.title === undefined ? {} : { title: item.title }),
    ...(item.snippet === undefined ? {} : { snippet: item.snippet }),
  });
  if (existing.title === undefined && item.title !== undefined) {
    existing.title = item.title;
  }
  if (existing.snippet === undefined && item.snippet !== undefined) {
    existing.snippet = item.snippet;
  }
}

// Search snippets are partial evidence, not canonical requisition IDs.
function equivalentJobKey(item: { title?: string; snippet?: string }): string | undefined {
  const normalize = (value: string): string =>
    value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  const title = normalize(item.title ?? "").replace(
    /\s*[-|–—]\s*(?:linkedin|topcv|itviec|indeed|glassdoor|joboko|vietnamworks|viecoi|careersat\.tech|hirebase)\s*$/,
    "",
  ).trim();
  const snippet = normalize(item.snippet ?? "");
  // Require explicit employer attribution AND matching content. A generic
  // job title or a location-only snippet is not sufficient across websites.
  const match = /^(.+?)\s+(?:at|by|tại|tai)\s+(.+)$/.exec(title);
  if (match === null || snippet.length < 24 ||
      /^(?:location:\s*)?(?:hanoi|ha noi|hà nội|vietnam)(?:[.,!]?\s*(?:apply now[.!]?|))?$/i.test(snippet)) {
    return undefined;
  }
  const employer = match[2]!.trim();
  if (/^(?:hanoi|ha noi|hà nội|vietnam|hn)$/.test(employer)) return undefined;
  return JSON.stringify([match[1]!.trim(), employer, snippet]);
}

function createStrategyCoverage(
  queries: readonly SearchQuery[],
  maxUrls: number,
): Record<DiscoveryStrategy, DiscoveryStrategyCoverage> {
  const jobQueryCount = queries.filter(
    (query) => query.strategy === "jobDiscovery",
  ).length;
  const employerQueryCount = queries.length - jobQueryCount;
  const jobUrlCapacity =
    employerQueryCount === 0
      ? maxUrls
      : jobQueryCount === 0
        ? 0
        : Math.round((maxUrls * jobQueryCount) / queries.length);
  const create = (
    strategy: DiscoveryStrategy,
    urlCapacity: number,
  ): DiscoveryStrategyCoverage => ({
    urlCapacity,
    queries: {
      planned: queries.filter((query) => query.strategy === strategy).length,
      executed: 0,
    },
    outcomes: {
      success: 0,
      empty: 0,
      failure: 0,
      rateLimited: 0,
      cancelled: 0,
    },
    resultsReceived: 0,
    acceptedCandidates: 0,
    rejectedCandidates: 0,
  });
  return {
    jobDiscovery: create("jobDiscovery", jobUrlCapacity),
    employerDiscovery: create(
      "employerDiscovery",
      maxUrls - jobUrlCapacity,
    ),
  };
}

export async function runDiscoveryOnly(
  options: RunDiscoveryOnlyOptions,
): Promise<RunDiscoveryOnlyResult> {
  if (
    options.preferredLocation !== undefined &&
    !isHanoiName(options.preferredLocation)
  ) {
    throw new RangeError("Strict location scope only accepts Hanoi aliases.");
  }
  const now = options.now ?? (() => new Date());
  const startedAt = now().toISOString();
  const profile = options.profile ?? {
    ...DEFAULT_PERSONAL_SEARCH_PROFILE,
    ...(options.preferredLocation === undefined
      ? {}
      : { preferredLocation: {
          ...DEFAULT_PERSONAL_SEARCH_PROFILE.preferredLocation,
          city: HANOI_CANONICAL_NAME,
        } }),
  };
  const queryPlan = generateDiscoveryQueries(profile);
  const queries = queryPlan.queries;
  const maxUrls = options.maxUrls ?? 100;
  const strategyCoverage = createStrategyCoverage(queries, maxUrls);
  const freshnessPolicy = {
    window: profile.querySelection.freshnessWindow,
    unrestrictedQueryShare:
      profile.querySelection.unrestrictedQueryShare,
    unrestricted: {
      planned: queries.filter((query) => query.freshness === null).length,
      executed: 0,
    },
    freshnessFiltered: {
      planned: queries.filter((query) => query.freshness !== null).length,
      executed: 0,
    },
  };
  const frontier = createUrlFrontier(maxUrls);
  const discoveredByUrl = new Map<string, DiscoveredUrl>();
  const employerByUrl = new Map<string, EmployerCandidate>();
  const rejectedByUrl = new Map<string, RejectedSearchResult>();
  const reviewByUrl = new Map<string, ReviewCandidate>();
  const candidatesByUrl = new Map<string, CandidateRecord>();
  const acceptedKeysByStrategy: Record<DiscoveryStrategy, Set<string>> = {
    jobDiscovery: new Set(),
    employerDiscovery: new Set(),
  };
  const rejectedKeysByStrategy: Record<DiscoveryStrategy, Set<string>> = {
    jobDiscovery: new Set(),
    employerDiscovery: new Set(),
  };
  const providerOutcomes: SearchRun["providerOutcomes"] = [];
  const failures: SearchRun["failures"] = [];
  const executedQueryIds = new Set<string>();
  let successfulQueries = 0;

  for (const query of queries) {
    const strategyStats = strategyCoverage[query.strategy];
    if (options.signal?.aborted) {
      providerOutcomes.push({
        queryId: query.id,
        strategy: query.strategy,
        status: "cancelled",
        resultCount: 0,
        reason: "Search was cancelled before this query ran.",
      });
      strategyStats.outcomes.cancelled += 1;
      continue;
    }

    let result;
    try {
      executedQueryIds.add(query.id);
      result = await options.provider.search(query, options.signal);
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "The provider request failed.";
      result = { status: "failure" as const, reason };
    }
    strategyStats.queries.executed += 1;
    strategyStats.outcomes[result.status] += 1;

    if (query.freshness === null) {
      freshnessPolicy.unrestricted.executed += 1;
    } else {
      freshnessPolicy.freshnessFiltered.executed += 1;
    }
    if (
      result.status === "failure" ||
      result.status === "rateLimited" ||
      result.status === "cancelled"
    ) {
      providerOutcomes.push({
        queryId: query.id,
        strategy: query.strategy,
        status: result.status,
        resultCount: 0,
        reason: result.reason,
        ...(result.status === "rateLimited" &&
        result.retryAfterMs !== undefined
          ? { retryAfterMs: result.retryAfterMs }
          : {}),
      });
      if (result.status === "failure" || result.status === "rateLimited") {
        failures.push({
          stage: "provider",
          reason: `${query.id}: ${result.reason}`,
        });
      }

      continue;
    }

    successfulQueries += 1;
    const results = result.status === "success" ? result.results : [];
    strategyStats.resultsReceived += results.length;
    providerOutcomes.push({
      queryId: query.id,
      strategy: query.strategy,
      status: result.status,
      resultCount: results.length,
    });

    for (const item of results) {
      const key = searchResultRejectionKey(item.url);
      let candidate = candidatesByUrl.get(key);
      if (candidate === undefined) {
        candidate = { key, observations: [] };
        candidatesByUrl.set(key, candidate);
      }
      candidate.observations.push({
        item,
        query,
        assessment: assessSearchResult(item, query.strategy, profile, query.id),
      });
    }
  }

  const eligibleCandidates: Array<{
    record: CandidateRecord;
    selected: CandidateObservation;
    target: "job" | "employer";
  }> = [];
  for (const record of candidatesByUrl.values()) {
    const assessments = record.observations;
    const eligible = assessments.filter(
      (
        observation,
      ): observation is CandidateObservation & {
        assessment: SearchResultAssessment & {
          eligibility: "eligible";
          target: "job" | "employer";
        };
      } =>
        observation.assessment.eligibility === "eligible" &&
        (observation.assessment.target === "job" ||
          observation.assessment.target === "employer"),
    );
    const jobObservations = eligible.filter(
      (observation) => observation.assessment.target === "job",
    );
    const jobDiscoveryObservations = jobObservations.filter(
      (observation) => observation.query.strategy === "jobDiscovery",
    );
    const employerObservations = eligible.filter(
      (observation) => observation.assessment.target === "employer",
    );
    const selectedPool =
      jobDiscoveryObservations.length > 0
        ? jobDiscoveryObservations
        : jobObservations.length > 0
          ? jobObservations
          : employerObservations;
    if (selectedPool.length > 0) {
      const selected = [...selectedPool].sort(
        (left, right) =>
          right.assessment.priorityScore - left.assessment.priorityScore ||
          left.query.id.localeCompare(right.query.id),
      )[0]!;
      eligibleCandidates.push({
        record,
        selected,
        target: selected.assessment.target,
      });
      continue;
    }

    const reviewObservations = assessments.filter(
      (observation) => observation.assessment.eligibility === "review",
    );
    if (reviewObservations.length > 0) {
      const selected = [...reviewObservations].sort(
        (left, right) =>
          right.assessment.priorityScore - left.assessment.priorityScore ||
          left.query.id.localeCompare(right.query.id),
      )[0]!;
      const allEvidence = assessments.flatMap(
        (observation) => observation.assessment.evidence,
      );
      const review: ReviewCandidate = {
        url: selected.item.url,
        ...(selected.item.title === undefined
          ? {}
          : { title: selected.item.title }),
        ...(selected.item.snippet === undefined
          ? {}
          : { snippet: selected.item.snippet }),
        category: selected.assessment.category,
        priorityScore: selected.assessment.priorityScore,
        eligibilityEvidence: [
          ...new Map(
            allEvidence.map((item) => [
              `${item.queryId}\n${item.field}\n${item.signal}`,
              item,
            ]),
          ).values(),
        ],
        reviewReason:
          selected.assessment.reviewReason ??
          "Positive eligibility evidence is insufficient.",
        originatingQueryIds: [],
        searchObservations: [],
      };
      for (const observation of assessments) {
        appendDiscoveryObservation(
          review,
          observation.item,
          observation.query,
        );
      }
      reviewByUrl.set(record.key, review);
      continue;
    }

    const rejectedObservations = assessments.filter(
      (observation) =>
        observation.assessment.eligibility === "rejected" &&
        observation.assessment.rejectionReason !== undefined,
    );
    if (rejectedObservations.length === 0) continue;
    const selected = rejectedObservations[0]!;
    const allEvidence = assessments.flatMap(
      (observation) => observation.assessment.evidence,
    );
    const reasons = [
      ...new Set(
        rejectedObservations.map(
          (observation) => observation.assessment.rejectionReason!,
        ),
      ),
    ];
    const rejected: RejectedSearchResult = {
      url: selected.item.url,
      ...(selected.item.title === undefined
        ? {}
        : { title: selected.item.title }),
      ...(selected.item.snippet === undefined
        ? {}
        : { snippet: selected.item.snippet }),
      category: selected.assessment.category,
      eligibilityEvidence: [
        ...new Map(
          allEvidence.map((item) => [
            `${item.queryId}\n${item.field}\n${item.signal}`,
            item,
          ]),
        ).values(),
      ],
      rejectionReasons: reasons,
      originatingQueryIds: [],
      strategies: [],
    };
    for (const observation of assessments) {
      if (!rejected.originatingQueryIds.includes(observation.query.id)) {
        rejected.originatingQueryIds.push(observation.query.id);
      }
      if (!rejected.strategies.includes(observation.query.strategy)) {
        rejected.strategies.push(observation.query.strategy);
      }
      if (observation.assessment.eligibility === "rejected") {
        rejectedKeysByStrategy[observation.query.strategy].add(record.key);
      }
    }
    rejectedByUrl.set(record.key, rejected);
  }

  const groupedCandidates = new Map<string, typeof eligibleCandidates>();
  for (const candidate of eligibleCandidates) {
    const identity =
      candidate.target === "job"
        ? equivalentJobKey(candidate.selected.item)
        : undefined;
    const groupKey =
      identity === undefined
        ? `url:${candidate.record.key}`
        : `job:${identity}`;
    const group = groupedCandidates.get(groupKey) ?? [];
    group.push(candidate);
    groupedCandidates.set(groupKey, group);
  }
  const deduplicatedCandidates = [...groupedCandidates.values()].flatMap((group) => {
    if (group.length === 1) return group;
    const hosts = new Set(group.map(({ selected }) =>
      new URL(selected.item.url).hostname.toLowerCase().replace(/^www\./, ""),
    ));
    if (hosts.size !== group.length ||
        group.filter(({ selected }) => selected.assessment.category === "jobDetail").length > 1) {
      return group;
    }
    const ranked = [...group].sort(
      (left, right) =>
        jobSourcePreference(right.selected.assessment.category) -
          jobSourcePreference(left.selected.assessment.category) ||
        right.selected.assessment.priorityScore -
          left.selected.assessment.priorityScore ||
        left.selected.item.url.localeCompare(right.selected.item.url),
    );
    const winner = ranked[0]!;
    const observations = [
      ...new Map(
        group
          .flatMap((candidate) => candidate.record.observations)
          .map((observation) => [
            JSON.stringify([observation.item.url, observation.query.id, observation.item.title, observation.item.snippet]),
            observation,
          ]),
      ).values(),
    ];
    const aliases = [
      ...new Set(
        group.flatMap((candidate) =>
          candidate.record.aliases ?? [candidate.record.key],
        ),
      ),
    ];
    return [{
      ...winner,
      record: {
        key: winner.record.key,
        aliases,
        observations,
      },
    }];
  });

  deduplicatedCandidates.sort(
    (left, right) =>
      right.selected.assessment.priorityScore -
        left.selected.assessment.priorityScore ||
      left.record.key.localeCompare(right.record.key),
  );
  for (const candidate of deduplicatedCandidates) {
    const { record, selected, target } = candidate;
    const strategy = selected.query.strategy;
    const strategyStats = strategyCoverage[strategy];
    if (
      acceptedKeysByStrategy[strategy].size >= strategyStats.urlCapacity
    ) {
      failures.push({
        stage: "discovery",
        reason: `${selected.item.url}: ${strategy} URL capacity was reached after relevance ranking.`,
      });
      continue;
    }
    const enqueue = frontier.enqueue({
      url: selected.item.url,
      discoveredFrom: selected.query.id,
      priority: selected.assessment.priorityScore,
      depth: 0,
    });
    if (enqueue.status !== "accepted") {
      failures.push({
        stage: "discovery",
        reason: `${selected.item.url}: URL task ${enqueue.status}.`,
      });
      continue;
    }

    const observations = record.observations;
    const evidence = observations.flatMap(
      (observation) => observation.assessment.evidence,
    );
    const base: DiscoveredUrl = {
      url: selected.item.url,
      ...(selected.item.title === undefined
        ? {}
        : { title: selected.item.title }),
      ...(selected.item.snippet === undefined
        ? {}
        : { snippet: selected.item.snippet }),
      category: selected.assessment.category,
      priorityScore: selected.assessment.priorityScore,
      eligibilityEvidence: [
        ...new Map(
          evidence.map((item) => [
            `${item.sourceUrl}\n${item.queryId}\n${item.field}\n${item.signal}`,
            item,
          ]),
        ).values(),
      ],
      originatingQueryIds: [],
      searchObservations: [],
    };
    for (const observation of observations) {
      appendDiscoveryObservation(base, observation.item, observation.query);
    }

    if (target === "job") {
      discoveredByUrl.set(enqueue.canonicalUrl, base);
    } else {
      let employerDomain: string;
      try {
        employerDomain = new URL(selected.item.url).hostname.toLowerCase();
      } catch {
        continue;
      }
      const sectors = [
        ...new Set(
          observations.flatMap((observation) =>
            observation.query.strategy === "employerDiscovery"
              ? observation.query.intent.sectors
              : [],
          ),
        ),
      ];
      employerByUrl.set(enqueue.canonicalUrl, {
        ...base,
        employerDomain,
        candidateType:
          selected.assessment.category === "careerPage"
            ? "careerPage"
            : "employerWebsite",
        sectors,
      });
    }
    acceptedKeysByStrategy[strategy].add(enqueue.canonicalUrl);
    for (const key of record.aliases ?? [record.key]) {
      rejectedByUrl.delete(key);
      reviewByUrl.delete(key);
      rejectedKeysByStrategy.jobDiscovery.delete(key);
      rejectedKeysByStrategy.employerDiscovery.delete(key);
    }
  }

  const cancelled =
    options.signal?.aborted ||
    providerOutcomes.some((outcome) => outcome.status === "cancelled");
  if (options.signal?.aborted) {
    failures.push({ stage: "run", reason: "Search was cancelled." });
  }

  const status: SearchRun["status"] = cancelled
    ? "cancelled"
    : successfulQueries === 0
      ? "failed"
      : failures.length > 0
        ? "completedWithFailures"
        : "completed";
  const rejectedUrls = [...rejectedByUrl.values()];
  const rejectionCounts: Record<SearchResultRejectionReason, number> = {
    invalidUrl: 0,
    domainDenylist: 0,
    developerHiringService: 0,
    irrelevantArticle: 0,
    seniorityMismatch: 0,
    locationMismatch: 0,
    remoteOnly: 0,
    unrelatedRole: 0,
    jobListing: 0,
    jobAggregator: 0,
    newsArticle: 0,
    forum: 0,
    encyclopedia: 0,
    directory: 0,
  };
  for (const rejected of rejectedUrls) {
    for (const reason of rejected.rejectionReasons) {
      rejectionCounts[reason] += 1;
    }
  }
  for (const strategy of ["jobDiscovery", "employerDiscovery"] as const) {
    strategyCoverage[strategy].acceptedCandidates =
      acceptedKeysByStrategy[strategy].size;
    strategyCoverage[strategy].rejectedCandidates =
      rejectedKeysByStrategy[strategy].size;
  }

  return {
    profileId: profile.id,
    queries,
    queryCoverage: createCoverage(profile, queries, executedQueryIds),
    strategyCoverage,
    freshnessPolicy,
    rejectedCount: rejectedUrls.length,
    rejectionCounts,
    rejectedUrls,
    run: {
      id: randomUUID(),
      startedAt,
      finishedAt: now().toISOString(),
      status,
      queryCount: queries.length,
      providerOutcomes,
      pagesAttempted: 0,
      pagesFetched: 0,
      failedPages: 0,
      leadsExtracted: 0,
      failures,
    },
    discoveredUrls: [...discoveredByUrl.values()],
    employerCandidates: [...employerByUrl.values()],
    reviewCount: reviewByUrl.size,
    reviewCandidates: [...reviewByUrl.values()].sort(
      (left, right) =>
        (right.priorityScore ?? 0) - (left.priorityScore ?? 0) ||
        left.url.localeCompare(right.url),
    ),
  };
}
