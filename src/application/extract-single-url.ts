import type { PageObservation } from "../domain/models.js";
import {
  verifyJobLeadLocation,
  type JobLocationVerification,
} from "../domain/hanoi-location.js";
import {
  extractJobDetail,
  type JobDetailExtractionResult,
} from "../extraction/json-ld-job-posting.js";
import {
  classifyPage,
  type PageClassification,
} from "../extraction/page-classification.js";
import {
  extractJobLinks,
  type ExtractedJobLink,
} from "../extraction/html-document.js";
import {
  createPublicPageFetcher,
  type PublicFetchOutcome,
  type PublicPageFetcherOptions,
} from "../infrastructure/public-page-fetcher.js";

export interface SingleUrlExtractionResult {
  fetch:
    | Exclude<PublicFetchOutcome, { status: "fetched" }>
    | Omit<Extract<PublicFetchOutcome, { status: "fetched" }>, "html">;
  classification?: PageClassification;
  jobLinks?: ExtractedJobLink[];
  locationVerification?: JobLocationVerification[];
  extraction:
    | JobDetailExtractionResult
    | { status: "notAttempted"; reason: string };
}

function fetchSummary(
  outcome: PublicFetchOutcome,
): SingleUrlExtractionResult["fetch"] {
  if (outcome.status !== "fetched") {
    return outcome;
  }
  return {
    status: outcome.status,
    requestedUrl: outcome.requestedUrl,
    finalUrl: outcome.finalUrl,
    observedAt: outcome.observedAt,
    contentType: outcome.contentType,
    httpStatus: outcome.httpStatus,
    redirects: outcome.redirects,
  };
}

export function createSingleUrlExtractor(
  options: PublicPageFetcherOptions,
): (url: string, signal?: AbortSignal) => Promise<SingleUrlExtractionResult> {
  const fetchPage = createPublicPageFetcher(options);

  return async (url, signal) => {
    const fetched = await fetchPage(url, signal);
    if (fetched.status !== "fetched") {
      return {
        fetch: fetched,
        extraction: {
          status: "notAttempted",
          reason: "Page extraction requires a successful HTML response.",
        },
      };
    }

    const page: Extract<PageObservation, { status: "success" }> = {
      status: "success",
      requestedUrl: fetched.requestedUrl,
      finalUrl: fetched.finalUrl,
      observedAt: fetched.observedAt,
      httpStatus: fetched.httpStatus,
      contentType: fetched.contentType,
      html: fetched.html,
    };
    const classification = classifyPage(fetched.html);
    const jobLinks = extractJobLinks(fetched.html, fetched.finalUrl);
    if (classification.category !== "jobDetail") {
      return {
        fetch: fetchSummary(fetched),
        classification,
        jobLinks,
        extraction: {
          status: "notAttempted",
          reason: `Extraction is limited to jobDetail pages; this page is ${classification.category}.`,
        },
      };
    }

    const extraction = extractJobDetail(page);
    return {
      fetch: fetchSummary(fetched),
      classification,
      jobLinks,
      extraction,
      ...(extraction.status === "success"
        ? {
            locationVerification: extraction.leads.map(verifyJobLeadLocation),
          }
        : {}),
    };
  };
}
