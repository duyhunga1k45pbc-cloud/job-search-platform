import { randomUUID } from "node:crypto";
import type { JobLead, PageObservation, SearchRun } from "../domain/models.js";
import { extractJsonLdJobPostings } from "../extraction/json-ld-job-posting.js";
import { generateSearchQueries } from "../domain/query-generator.js";
import { DEFAULT_PERSONAL_SEARCH_PROFILE } from "../domain/search-profile.js";
import {
  HANOI_CANONICAL_NAME,
  isHanoiName,
} from "../domain/hanoi-location.js";
import type { PersonalSearchProfile } from "../domain/models.js";
import type { SearchProvider } from "../discovery/search-provider.js";
import { createUrlFrontier } from "../discovery/url-frontier.js";

type PageFetcher = (
  url: string,
  signal?: AbortSignal,
) => Promise<PageObservation>;

export interface RunSearchOptions {
  provider: SearchProvider;
  profile?: PersonalSearchProfile;
  preferredLocation?: string;
  maxUrls?: number;
  signal?: AbortSignal;
  fetchPage?: PageFetcher;
  now?: () => Date;
}

export interface RunSearchResult {
  run: SearchRun;
  leads: JobLead[];
}

export async function runSearch(
  options: RunSearchOptions,
): Promise<RunSearchResult> {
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
  const queries = generateSearchQueries(profile);
  const frontier = createUrlFrontier(options.maxUrls ?? 100);
  const providerOutcomes: SearchRun["providerOutcomes"] = [];
  const failures: SearchRun["failures"] = [];
  const leads: RunSearchResult["leads"] = [];
  let pagesAttempted = 0;
  let pagesFetched = 0;
  let failedPages = 0;
  let successfulQueries = 0;

  for (const query of queries) {
    if (options.signal?.aborted) {
      providerOutcomes.push({
        queryId: query.id,
        strategy: query.strategy,
        status: "cancelled",
        resultCount: 0,
        reason: "Search was cancelled before this query ran.",
      });
      continue;
    }

    let result;
    try {
      result = await options.provider.search(query, options.signal);
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "The provider request failed.";
      result = { status: "failure" as const, reason };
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
    providerOutcomes.push({
      queryId: query.id,
      strategy: query.strategy,
      status: result.status,
      resultCount: result.status === "success" ? result.results.length : 0,
    });

    for (const item of result.status === "success" ? result.results : []) {
      const enqueue = frontier.enqueue({
        url: item.url,
        discoveredFrom: query.id,
        priority: 100,
        depth: 0,
      });
      if (enqueue.status === "capacityReached" || enqueue.status === "invalidUrl") {
        failures.push({
          stage: "discovery",
          reason: `${item.url}: URL task ${enqueue.status}.`,
        });
      }
    }
  }

  while (!options.signal?.aborted) {
    const task = frontier.takeNext();
    if (task === undefined) {
      break;
    }

    pagesAttempted += 1;
    if (options.fetchPage === undefined) {
      failedPages += 1;
      failures.push({
        stage: "fetch",
        reason: `${task.url}: No page fetcher is configured; destination was not fetched.`,
      });
      frontier.finish(task.id, "failed");
      continue;
    }

    let page: PageObservation;
    try {
      page = await options.fetchPage(task.url, options.signal);
    } catch (error) {
      page = {
        status: "networkFailure",
        requestedUrl: task.url,
        finalUrl: task.url,
        observedAt: now().toISOString(),
        reason:
          error instanceof Error ? error.message : "The page fetch failed.",
      };
    }

    if (page.status !== "success") {
      failedPages += 1;
      failures.push({
        stage: "fetch",
        reason: `${task.url}: ${page.status}: ${page.reason}`,
      });
      frontier.finish(task.id, "failed");
      continue;
    }

    pagesFetched += 1;
    const extraction = extractJsonLdJobPostings(page);
    if (extraction.status === "failure") {
      failedPages += 1;
      failures.push({
        stage: "extraction",
        reason: `${task.url}: ${extraction.reason}`,
      });
      frontier.finish(task.id, "failed");
      continue;
    }

    leads.push(...extraction.leads);
    frontier.finish(task.id, "fetched");
  }

  if (options.signal?.aborted) {
    failures.push({ stage: "run", reason: "Search was cancelled." });
  }

  const anyQueryCancelled = providerOutcomes.some(
    (outcome) => outcome.status === "cancelled",
  );
  const status: SearchRun["status"] =
    options.signal?.aborted || anyQueryCancelled
      ? "cancelled"
      : successfulQueries === 0
        ? "failed"
        : failures.length > 0
          ? "completedWithFailures"
          : "completed";

  return {
    run: {
      id: randomUUID(),
      startedAt,
      finishedAt: now().toISOString(),
      status,
      queryCount: queries.length,
      providerOutcomes,
      pagesAttempted,
      pagesFetched,
      failedPages,
      leadsExtracted: leads.length,
      failures,
    },
    leads,
  };
}
