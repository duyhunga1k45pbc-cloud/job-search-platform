import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  ApplicationAvailability,
  JobLead,
  PersonalSearchProfile,
  SearchQuery,
  SourceAvailability,
} from "../domain/models.js";
import { createUrlFrontier } from "../discovery/url-frontier.js";
import type { PublicPageFetcherOptions } from "../infrastructure/public-page-fetcher.js";
import type { PageCategory } from "../extraction/page-classification.js";
import {
  DEFAULT_PERSONAL_SEARCH_PROFILE,
} from "../domain/search-profile.js";
import {
  verifyJobLeadLocation,
  type JobLocationVerification,
} from "../domain/hanoi-location.js";
import {
  matchProfileAgainstJob,
  type ProfileJobMatch,
} from "../matching/match-profile.js";
import {
  createSingleUrlExtractor,
  type SingleUrlExtractionResult,
} from "./extract-single-url.js";
import type {
  DiscoveredUrl,
  EmployerCandidate,
} from "./run-discovery-only.js";

const jobSearchQuerySchema = z
  .object({
    strategy: z.literal("jobDiscovery"),
    id: z.string(),
    intent: z
      .object({
        seniority: z.enum(["intern", "fresher", "junior"]).optional(),
        language: z.enum(["en", "vi"]),
        country: z.literal("Vietnam"),
        preferredLocation: z.string(),
        role: z.string().optional(),
        technology: z.string().optional(),
        technologies: z.array(z.string()).optional(),
        kind: z.enum(["general", "technology"]).optional(),
      })
      .strict(),
    text: z.string(),
    freshness: z.string().nullable().optional(),
  })
  .strict();

const employerSearchQuerySchema = z
  .object({
    strategy: z.literal("employerDiscovery"),
    id: z.string(),
    intent: z
      .object({
        kind: z.literal("employer"),
        language: z.enum(["en", "vi"]),
        country: z.literal("Vietnam"),
        preferredLocation: z.string(),
        sectors: z
          .array(
            z.enum([
              "software",
              "saas",
              "fintech",
              "cybersecurity",
              "technology",
            ]),
          )
          .min(1),
      })
      .strict(),
    text: z.string(),
    freshness: z.string().nullable().optional(),
  })
  .strict();

const searchQuerySchema = z.preprocess(
  (value: unknown) =>
    typeof value === "object" &&
    value !== null &&
    !("strategy" in value) &&
    "intent" in value &&
    typeof value.intent === "object" &&
    value.intent !== null &&
    "seniority" in value.intent
      ? { ...value, strategy: "jobDiscovery" }
      : value,
  z.union([jobSearchQuerySchema, employerSearchQuerySchema]),
);

const searchObservationSchema = z
  .object({
    queryId: z.string(),
    sourceUrl: z.string().url().optional(),
    query: searchQuerySchema.optional(),
    title: z.string().optional(),
    snippet: z.string().optional(),
    strategy: z.enum(["jobDiscovery", "employerDiscovery"]).optional(),
  })
  .strict();

const linkObservationSchema = z
  .object({
    pageUrl: z.string().url(),
    observedAt: z.string(),
    anchorText: z.string().optional(),
  })
  .strict();

const searchResultCategorySchema = z.enum([
  "jobDetail",
  "careerPage",
  "employerWebsite",
  "companySpecificATS",
  "jobBoardPosting",
  "jobListing",
  "jobAggregator",
  "newsArticle",
  "forum",
  "encyclopedia",
  "directory",
  "unknown",
]);

const searchResultEvidenceSchema = z
  .object({
    field: z.enum(["url", "title", "snippet"]),
    value: z.string(),
    signal: z.string(),
    sourceUrl: z.string().url(),
    queryId: z.string(),
  })
  .strict();

const discoveredUrlSchema = z
  .object({
    url: z.string().url(),
    title: z.string().optional(),
    snippet: z.string().optional(),
    category: searchResultCategorySchema.optional(),
    priorityScore: z.number().optional(),
    eligibilityEvidence: z.array(searchResultEvidenceSchema).optional(),
    originatingQueryIds: z.array(z.string()).default([]),
    searchObservations: z.array(searchObservationSchema).default([]),
    linkObservations: z.array(linkObservationSchema).optional(),
  })
  .strict();

const employerCandidateSchema = discoveredUrlSchema
  .extend({
    employerDomain: z.string(),
    candidateType: z.enum(["careerPage", "employerWebsite", "unknown"]),
    sectors: z
      .array(
        z.enum([
          "software",
          "saas",
          "fintech",
          "cybersecurity",
          "technology",
        ]),
      )
      .min(1),
  })
  .strict();

const discoveryFileSchema = z
  .object({
    discoveredUrls: z.array(discoveredUrlSchema).default([]),
    employerCandidates: z.array(employerCandidateSchema).default([]),
  })
  .passthrough();

const maxPagesSchema = z.number().int().min(1).max(10);

function normalizeSearchQuery(
  query: z.infer<typeof searchObservationSchema>["query"],
): SearchQuery | undefined {
  if (query === undefined) return undefined;
  if (query.strategy === "jobDiscovery") {
    return {
      strategy: "jobDiscovery",
      id: query.id,
      text: query.text,
      ...(query.freshness === undefined
        ? {}
        : { freshness: query.freshness }),
      intent: {
        ...(query.intent.seniority === undefined
          ? {}
          : { seniority: query.intent.seniority }),
        language: query.intent.language,
        country: query.intent.country,
        preferredLocation: query.intent.preferredLocation,
        ...(query.intent.role === undefined ? {} : { role: query.intent.role }),
        ...(query.intent.technology === undefined
          ? {}
          : { technology: query.intent.technology }),
        ...(query.intent.technologies === undefined
          ? {}
          : { technologies: query.intent.technologies }),
        ...(query.intent.kind === undefined ? {} : { kind: query.intent.kind }),
      },
    };
  }
  return {
    strategy: "employerDiscovery",
    id: query.id,
    text: query.text,
    ...(query.freshness === undefined
      ? {}
      : { freshness: query.freshness }),
    intent: {
      kind: "employer",
      language: query.intent.language,
      country: query.intent.country,
      preferredLocation: query.intent.preferredLocation,
      sectors: [...query.intent.sectors],
    },
  };
}

export interface DiscoveryFileBundle {
  discoveredUrls: DiscoveredUrl[];
  employerCandidates: EmployerCandidate[];
}

function normalizeDiscoveredUrl(item: z.infer<typeof discoveredUrlSchema>): DiscoveredUrl {
  return {
    url: item.url,
    ...(item.title === undefined ? {} : { title: item.title }),
    ...(item.snippet === undefined ? {} : { snippet: item.snippet }),
    ...(item.category === undefined ? {} : { category: item.category }),
    ...(item.priorityScore === undefined
      ? {}
      : { priorityScore: item.priorityScore }),
    ...(item.eligibilityEvidence === undefined
      ? {}
      : {
          eligibilityEvidence: item.eligibilityEvidence.map((evidence) => ({
            ...evidence,
          })),
        }),
    originatingQueryIds: item.originatingQueryIds,
    searchObservations: item.searchObservations.map((observation) => {
      const query = normalizeSearchQuery(observation.query);
      return {
        queryId: observation.queryId,
        ...(observation.sourceUrl === undefined ? {} : { sourceUrl: observation.sourceUrl }),
        ...(query === undefined ? {} : { query }),
        ...(observation.title === undefined ? {} : { title: observation.title }),
        ...(observation.snippet === undefined
          ? {}
          : { snippet: observation.snippet }),
      };
    }),
    ...(item.linkObservations === undefined
      ? {}
      : {
          linkObservations: item.linkObservations.map((observation) => ({
            pageUrl: observation.pageUrl,
            observedAt: observation.observedAt,
            ...(observation.anchorText === undefined
              ? {}
              : { anchorText: observation.anchorText }),
          })),
        }),
  };
}

export function parseDiscoveryBundle(text: string): DiscoveryFileBundle {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : "Invalid JSON syntax.";
    throw new Error(`Discovery file is not valid JSON: ${reason}`);
  }

  const parsed = discoveryFileSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Discovery file has an invalid shape: ${parsed.error.message}`);
  }
  return {
    discoveredUrls: parsed.data.discoveredUrls.map(normalizeDiscoveredUrl),
    employerCandidates: parsed.data.employerCandidates.map((item) => ({
      ...normalizeDiscoveredUrl(item),
      employerDomain: item.employerDomain,
      candidateType: item.candidateType,
      sectors: item.sectors,
    })),
  };
}

export function parseDiscoveryFile(text: string): DiscoveredUrl[] {
  return parseDiscoveryBundle(text).discoveredUrls;
}

export type BatchUrlStatus =
  | "queued"
  | "extracted"
  | "notFound"
  | "gone"
  | "blocked"
  | "failed"
  | "skipped"
  | "cancelled";

export interface BatchUrlResult {
  url: string;
  discoveryKind:
    | "jobCandidate"
    | "employerCareerPage"
    | "careerPageJobLink";
  status: BatchUrlStatus;
  sourceAvailability: SourceAvailability;
  applicationAvailability: ApplicationAvailability | "unknown";
  extractionStatus: "notAttempted" | "success" | "empty" | "failure";
  title?: string;
  snippet?: string;
  originatingQueryIds: string[];
  searchObservations: DiscoveredUrl["searchObservations"];
  linkObservations?: DiscoveredUrl["linkObservations"];
  finalUrl?: string;
  classification?: PageCategory;
  leadCount?: number;
  locationVerification?: JobLocationVerification[];
  reason?: string;
}

export interface LocationQualifiedJob {
  lead: JobLead;
  locationVerification: JobLocationVerification;
}

export interface BatchUrlIssue {
  url: string;
  stage: "policy" | "fetch" | "extraction" | "input";
  status: string;
  reason: string;
}

export interface BatchExtractionReport {
  id: string;
  profileId: string;
  startedAt: string;
  finishedAt: string;
  status: "completed" | "completedWithFailures" | "cancelled";
  maxPages: number;
  counts: {
    discovered: number;
    blocked: number;
    fetched: number;
    jobDetail: number;
    extracted: number;
    expired: number;
    open: number;
    closed: number;
    unknown: number;
    failed: number;
    skipped: number;
    sourceAvailability: Record<SourceAvailability, number>;
    extractionOutcomes: {
      notAttempted: number;
      success: number;
      empty: number;
      failure: number;
    };
    locations: {
      confirmedHanoi: number;
      unknown: number;
      outsideHanoi: number;
      remoteOnly: number;
    };
    locationRejections: {
      outsideHanoi: number;
      remoteOnly: number;
    };
  };
  careerTraversal: {
    employerCandidates: number;
    careerPagesEligible: number;
    careerPagesAttempted: number;
    careerPagesFetched: number;
    jobLinksDiscovered: number;
    jobLinksQueued: number;
    jobLinksSkipped: number;
    candidatesNotTraversed: number;
  };
  jobs: JobLead[];
  unverifiedLocationJobs: LocationQualifiedJob[];
  locationRejectedJobs: LocationQualifiedJob[];
  matches: ProfileJobMatch[];
  blocked: BatchUrlIssue[];
  failures: BatchUrlIssue[];
  urls: BatchUrlResult[];
}

export interface RunBatchExtractionOptions {
  discoveredUrls: readonly DiscoveredUrl[];
  employerCandidates?: readonly EmployerCandidate[];
  fetcher: PublicPageFetcherOptions;
  profile?: PersonalSearchProfile;
  maxPages?: number;
  signal?: AbortSignal;
  now?: () => Date;
}

interface QueuedUrl {
  result: BatchUrlResult;
}

function discoveryFields(item: DiscoveredUrl): Pick<
  BatchUrlResult,
  | "title"
  | "snippet"
  | "originatingQueryIds"
  | "searchObservations"
  | "linkObservations"
> {
  return {
    ...(item.title === undefined ? {} : { title: item.title }),
    ...(item.snippet === undefined ? {} : { snippet: item.snippet }),
    originatingQueryIds: [...item.originatingQueryIds],
    searchObservations: [...item.searchObservations],
    ...(item.linkObservations === undefined
      ? {}
      : { linkObservations: [...item.linkObservations] }),
  };
}

function mergeDiscoveryFields(
  existing: BatchUrlResult,
  item: DiscoveredUrl,
): void {
  for (const queryId of item.originatingQueryIds) {
    if (!existing.originatingQueryIds.includes(queryId)) {
      existing.originatingQueryIds.push(queryId);
    }
  }
  existing.searchObservations.push(...item.searchObservations);
  if (item.linkObservations !== undefined) {
    existing.linkObservations ??= [];
    existing.linkObservations.push(...item.linkObservations);
  }
  if (existing.title === undefined && item.title !== undefined) {
    existing.title = item.title;
  }
  if (existing.snippet === undefined && item.snippet !== undefined) {
    existing.snippet = item.snippet;
  }
}

function issue(
  url: string,
  stage: BatchUrlIssue["stage"],
  status: string,
  reason: string,
): BatchUrlIssue {
  return { url, stage, status, reason };
}

function canonicalBatchUrl(urlText: string): string | undefined {
  try {
    const url = new URL(urlText);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username.length > 0 ||
      url.password.length > 0
    ) {
      return undefined;
    }
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (
        key.toLowerCase().startsWith("utm_") ||
        key.toLowerCase() === "fbclid" ||
        key.toLowerCase() === "gclid"
      ) {
        url.searchParams.delete(key);
      }
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

function countAvailability(
  lead: JobLead,
): "open" | "expired" | "closed" | "unknown" {
  return lead.availability.status === "observed"
    ? lead.availability.value
    : "unknown";
}

function reasonFromExtraction(
  extraction: SingleUrlExtractionResult["extraction"],
): string {
  return extraction.status === "notAttempted"
    ? extraction.reason
    : extraction.status === "failure" || extraction.status === "empty"
      ? extraction.reason
      : "Job extraction returned no results.";
}

function sourceAvailabilityFromFetch(
  fetch: SingleUrlExtractionResult["fetch"],
): SourceAvailability {
  switch (fetch.status) {
    case "fetched":
      return "available";
    case "notFound":
      return "notFound";
    case "gone":
      return "gone";
    case "policyBlocked":
      return "blocked";
    case "httpError":
    case "rateLimited":
      return "unavailable";
    case "unsupportedContent":
    case "responseTooLarge":
      return "available";
    case "requestBudgetExceeded":
    case "redirectLimit":
    case "timeout":
    case "cancelled":
    case "networkError":
      return "unverified";
  }
}

export async function runBatchExtraction(
  options: RunBatchExtractionOptions,
): Promise<BatchExtractionReport> {
  const maxPages = options.maxPages ?? 10;
  if (!maxPagesSchema.safeParse(maxPages).success) {
    throw new RangeError("The maximum batch page count must be between 1 and 10.");
  }

  const now = options.now ?? (() => new Date());
  const profile = options.profile ?? DEFAULT_PERSONAL_SEARCH_PROFILE;
  const startedAt = now().toISOString();
  const frontier = createUrlFrontier(maxPages);
  const urls: BatchUrlResult[] = [];
  const queued = new Map<string, QueuedUrl>();
  const byCanonicalUrl = new Map<string, BatchUrlResult>();
  const blocked: BatchUrlIssue[] = [];
  const failures: BatchUrlIssue[] = [];
  const jobs: JobLead[] = [];
  const unverifiedLocationJobs: LocationQualifiedJob[] = [];
  const locationRejectedJobs: LocationQualifiedJob[] = [];
  const matches: ProfileJobMatch[] = [];
  const employerCandidates = options.employerCandidates ?? [];
  const careerCandidates = employerCandidates.filter(
    (candidate) => candidate.candidateType === "careerPage",
  );
  const careerTraversal: BatchExtractionReport["careerTraversal"] = {
    employerCandidates: employerCandidates.length,
    careerPagesEligible: careerCandidates.length,
    careerPagesAttempted: 0,
    careerPagesFetched: 0,
    jobLinksDiscovered: 0,
    jobLinksQueued: 0,
    jobLinksSkipped: 0,
    candidatesNotTraversed:
      employerCandidates.length - careerCandidates.length,
  };
  let pagesScheduled = 0;
  const counts: BatchExtractionReport["counts"] = {
    discovered: options.discoveredUrls.length + employerCandidates.length,
    blocked: 0,
    fetched: 0,
    jobDetail: 0,
    extracted: 0,
    expired: 0,
    open: 0,
    closed: 0,
    unknown: 0,
    failed: 0,
    skipped: 0,
    sourceAvailability: {
      available: 0,
      notFound: 0,
      gone: 0,
      unavailable: 0,
      blocked: 0,
      unverified: 0,
    },
    extractionOutcomes: {
      notAttempted: 0,
      success: 0,
      empty: 0,
      failure: 0,
    },
    locations: {
      confirmedHanoi: 0,
      unknown: 0,
      outsideHanoi: 0,
      remoteOnly: 0,
    },
    locationRejections: {
      outsideHanoi: 0,
      remoteOnly: 0,
    },
  };

  const seedLimit =
    careerCandidates.length > 0 && maxPages > 1 ? maxPages - 1 : maxPages;
  const enqueueSeed = (
    item: DiscoveredUrl,
    discoveryKind: BatchUrlResult["discoveryKind"],
    allowSchedule: boolean,
  ): void => {
    const canonicalUrl = canonicalBatchUrl(item.url);
    const alreadyKnown =
      canonicalUrl === undefined ? undefined : byCanonicalUrl.get(canonicalUrl);
    if (alreadyKnown !== undefined) {
      mergeDiscoveryFields(alreadyKnown, item);
      return;
    }

    const result: BatchUrlResult = {
      url: item.url,
      discoveryKind,
      status: "queued",
      sourceAvailability: "unverified",
      applicationAvailability: "unknown",
      extractionStatus: "notAttempted",
      ...discoveryFields(item),
    };
    urls.push(result);

    if (canonicalUrl === undefined) {
      result.status = "failed";
      result.extractionStatus = "notAttempted";
      result.reason = "URL must be an absolute HTTP(S) URL without credentials.";
      failures.push(issue(item.url, "input", "invalidUrl", result.reason));
      return;
    }
    if (!allowSchedule) {
      result.status = "skipped";
      result.reason = `The ${maxPages}-page run limit was reached.`;
      byCanonicalUrl.set(canonicalUrl, result);
      return;
    }

    const enqueue = frontier.enqueue({
      url: item.url,
      discoveredFrom:
        item.originatingQueryIds.join(",") || "discovery-file",
      priority: 100,
      depth: 0,
    });
    if (enqueue.status === "duplicate") {
      const existing = byCanonicalUrl.get(enqueue.canonicalUrl);
      if (existing !== undefined) mergeDiscoveryFields(existing, item);
      return;
    }
    if (enqueue.status === "invalidUrl") {
      result.status = "failed";
      result.reason = "URL must be an absolute HTTP(S) URL without credentials.";
      failures.push(issue(item.url, "input", "invalidUrl", result.reason));
      return;
    }
    if (enqueue.status === "capacityReached") {
      result.status = "skipped";
      result.reason = `The ${maxPages}-page run limit was reached.`;
      byCanonicalUrl.set(canonicalUrl, result);
      return;
    }

    byCanonicalUrl.set(canonicalUrl, result);
    queued.set(enqueue.task.id, { result });
    pagesScheduled += 1;
  };

  for (const candidate of careerCandidates) {
    enqueueSeed(candidate, "employerCareerPage", pagesScheduled < seedLimit);
  }
  for (const item of options.discoveredUrls) {
    enqueueSeed(item, "jobCandidate", pagesScheduled < seedLimit);
  }

  const seenCareerLinkUrls = new Set<string>();
  const enqueueCareerLinks = (
    page: BatchUrlResult,
    extracted: SingleUrlExtractionResult,
  ): void => {
    if (extracted.fetch.status !== "fetched") return;
    for (const link of extracted.jobLinks ?? []) {
      const canonicalUrl = canonicalBatchUrl(link.url);
      if (canonicalUrl === undefined) continue;
      if (seenCareerLinkUrls.has(canonicalUrl)) continue;
      seenCareerLinkUrls.add(canonicalUrl);
      careerTraversal.jobLinksDiscovered += 1;

      const linkObservation = {
        pageUrl: extracted.fetch.finalUrl,
        observedAt: extracted.fetch.observedAt,
        ...(link.anchorText === undefined
          ? {}
          : { anchorText: link.anchorText }),
      };
      const item: DiscoveredUrl = {
        url: link.url,
        ...(link.anchorText === undefined ? {} : { title: link.anchorText }),
        originatingQueryIds: [...page.originatingQueryIds],
        searchObservations: [...page.searchObservations],
        linkObservations: [linkObservation],
      };
      const existing = byCanonicalUrl.get(canonicalUrl);
      if (existing !== undefined) {
        mergeDiscoveryFields(existing, item);
        if (existing.status !== "skipped" || pagesScheduled >= maxPages) {
          continue;
        }
        const enqueue = frontier.enqueue({
          url: link.url,
          discoveredFrom:
            page.originatingQueryIds.join(",") || "career-page-link",
          priority: 90,
          depth: 1,
        });
        if (enqueue.status === "accepted") {
          existing.status = "queued";
          existing.discoveryKind = "careerPageJobLink";
          delete existing.reason;
          queued.set(enqueue.task.id, { result: existing });
          pagesScheduled += 1;
          careerTraversal.jobLinksQueued += 1;
        } else {
          careerTraversal.jobLinksSkipped += 1;
        }
        continue;
      }

      const result: BatchUrlResult = {
        url: link.url,
        discoveryKind: "careerPageJobLink",
        status: "queued",
        sourceAvailability: "unverified",
        applicationAvailability: "unknown",
        extractionStatus: "notAttempted",
        ...discoveryFields(item),
      };
      urls.push(result);
      counts.discovered += 1;
      byCanonicalUrl.set(canonicalUrl, result);
      if (pagesScheduled >= maxPages) {
        result.status = "skipped";
        result.reason = `The ${maxPages}-page run limit was reached.`;
        careerTraversal.jobLinksSkipped += 1;
        continue;
      }

      const enqueue = frontier.enqueue({
        url: link.url,
        discoveredFrom:
          page.originatingQueryIds.join(",") || "career-page-link",
        priority: 90,
        depth: 1,
      });
      if (enqueue.status === "accepted") {
        queued.set(enqueue.task.id, { result });
        pagesScheduled += 1;
        careerTraversal.jobLinksQueued += 1;
      } else {
        result.status = "skipped";
        result.reason = `The ${maxPages}-page run limit was reached.`;
        careerTraversal.jobLinksSkipped += 1;
      }
    }
  };

  const extractUrl = createSingleUrlExtractor(options.fetcher);
  while (!options.signal?.aborted) {
    const task = frontier.takeNext();
    if (task === undefined) break;
    const entry = queued.get(task.id);
    if (entry === undefined) {
      frontier.finish(task.id, "failed");
      continue;
    }

    const result = entry.result;
    if (result.discoveryKind === "employerCareerPage") {
      careerTraversal.careerPagesAttempted += 1;
    }
    let extracted: SingleUrlExtractionResult;
    try {
      extracted = await extractUrl(task.url, options.signal);
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "The page extraction failed.";
      result.status = "failed";
      result.reason = reason;
      failures.push(issue(task.url, "fetch", "unexpectedError", reason));
      frontier.finish(task.id, "failed");
      continue;
    }

    if (extracted.fetch.status !== "fetched") {
      result.sourceAvailability = sourceAvailabilityFromFetch(extracted.fetch);
      result.reason = extracted.fetch.reason;
      if (extracted.fetch.status === "notFound" || extracted.fetch.status === "gone") {
        result.status = extracted.fetch.status;
        frontier.finish(task.id, "failed");
        continue;
      }
      if (extracted.fetch.status === "policyBlocked") {
        result.status = "blocked";
        blocked.push(
          issue(
            task.url,
            "policy",
            extracted.fetch.status,
            extracted.fetch.reason,
          ),
        );
        frontier.finish(task.id, "failed");
        continue;
      }
      if (extracted.fetch.status === "cancelled") {
        result.status = "cancelled";
        frontier.finish(task.id, "failed");
        continue;
      }
      result.status = "failed";
      failures.push(
        issue(
          task.url,
          "fetch",
          extracted.fetch.status,
          extracted.fetch.reason,
        ),
      );
      frontier.finish(task.id, "failed");
      continue;
    }

    counts.fetched += 1;
    if (result.discoveryKind === "employerCareerPage") {
      careerTraversal.careerPagesFetched += 1;
    }
    result.sourceAvailability = "available";
    result.finalUrl = extracted.fetch.finalUrl;
    const classification = extracted.classification;
    if (classification !== undefined) {
      result.classification = classification.category;
      if (classification.category === "jobDetail") counts.jobDetail += 1;
    }

    if (classification?.category !== "jobDetail") {
      result.status = "skipped";
      result.extractionStatus = "notAttempted";
      result.reason = extracted.extraction.status === "notAttempted"
        ? extracted.extraction.reason
        : "Fetched page was not classified as a job detail page.";
      frontier.finish(task.id, "fetched");
      if (
        result.discoveryKind === "employerCareerPage" &&
        (classification?.category === "jobListing" ||
          classification?.category === "unknown")
      ) {
        enqueueCareerLinks(result, extracted);
      }
      continue;
    }

    result.extractionStatus =
      extracted.extraction.status === "notAttempted"
        ? "notAttempted"
        : extracted.extraction.status;
    if (extracted.extraction.status !== "success") {
      const reason = reasonFromExtraction(extracted.extraction);
      result.status = "failed";
      result.reason = reason;
      failures.push(issue(
        task.url,
        "extraction",
        extracted.extraction.status,
        reason,
      ));
      frontier.finish(task.id, "failed");
      continue;
    }

    result.status = "extracted";
    result.leadCount = extracted.extraction.leads.length;
    result.locationVerification = extracted.extraction.leads.map(
      verifyJobLeadLocation,
    );
    if (extracted.extraction.leads.length === 1) {
      const availability = extracted.extraction.leads[0]!.availability;
      if (availability.status === "observed") {
        result.applicationAvailability = availability.value;
      }
    }
    counts.extracted += extracted.extraction.leads.length;
    for (const [index, lead] of extracted.extraction.leads.entries()) {
      const locationVerification = result.locationVerification[index]!;
      counts.locations[locationVerification.status] += 1;
      if (locationVerification.status === "confirmedHanoi") {
        jobs.push(lead);
        matches.push(matchProfileAgainstJob(profile, lead));
      } else if (locationVerification.status === "unknown") {
        unverifiedLocationJobs.push({ lead, locationVerification });
      } else {
        locationRejectedJobs.push({ lead, locationVerification });
        counts.locationRejections[locationVerification.status] += 1;
      }
      counts[countAvailability(lead)] += 1;
    }
    frontier.finish(task.id, "fetched");
  }

  for (const entry of queued.values()) {
    if (entry.result.status === "queued") {
      entry.result.status = options.signal?.aborted ? "cancelled" : "skipped";
      entry.result.reason = options.signal?.aborted
        ? "Batch extraction was cancelled before this URL was processed."
        : `The ${maxPages}-page run limit was reached.`;
    }
  }

  counts.blocked = blocked.length;
  counts.failed = failures.length;
  counts.skipped = urls.filter((entry) => entry.status === "skipped").length;
  for (const result of urls) {
    counts.sourceAvailability[result.sourceAvailability] += 1;
    counts.extractionOutcomes[result.extractionStatus] += 1;
  }
  const cancelled = options.signal?.aborted === true;
  return {
    id: randomUUID(),
    profileId: profile.id,
    startedAt,
    finishedAt: now().toISOString(),
    status: cancelled
      ? "cancelled"
      : failures.length > 0
        ? "completedWithFailures"
        : "completed",
    maxPages,
    counts,
    careerTraversal,
    jobs,
    unverifiedLocationJobs,
    locationRejectedJobs,
    matches,
    blocked,
    failures,
    urls,
  };
}
