import {
  extractCanonicalUrl,
  extractHtmlHeading,
  extractHtmlMetadata,
  extractJobLinkCount,
  extractMainText,
  hasApplicationForm,
  textFromHtml,
} from "./html-document.js";

export type PageCategory = "jobDetail" | "jobListing" | "irrelevant" | "unknown";

export interface PageClassification {
  category: PageCategory;
  reason: string;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function flattenJsonLd(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) {
    return value.flatMap(flattenJsonLd);
  }
  if (!isRecord(value)) {
    return [];
  }
  const graph = value["@graph"];
  return [value, ...(graph === undefined ? [] : flattenJsonLd(graph))];
}

function typeNames(value: JsonRecord): string[] {
  const type = value["@type"];
  return (Array.isArray(type) ? type : [type])
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.split(/[\/#]/).at(-1)?.toLowerCase() ?? "");
}

function jsonLdCounts(html: string): { postings: number; listedJobs: number } {
  let postings = 0;
  let listedJobs = 0;
  const scripts = html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi);
  for (const match of scripts) {
    if (!/\btype\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json)/i.test(match[1] ?? "")) {
      continue;
    }
    try {
      const data: unknown = JSON.parse(match[2] ?? "");
      for (const entry of flattenJsonLd(data)) {
        const names = typeNames(entry);
        if (names.includes("jobposting")) {
          postings += 1;
        }
        if (
          names.includes("itemlist") &&
          Array.isArray(entry.itemListElement) &&
          entry.itemListElement.length > 1
        ) {
          listedJobs += entry.itemListElement.length;
        }
      }
    } catch {
      continue;
    }
  }
  return { postings, listedJobs };
}

function normalizedText(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

function includesAny(text: string, terms: readonly string[]): boolean {
  const normalized = normalizedText(text);
  return terms.some((term) => normalized.includes(term));
}

function looksLikeListingTitle(title: string): boolean {
  return includesAny(title, [
    "careers",
    "career opportunities",
    "open positions",
    "current openings",
    "job openings",
    "job opportunities",
    "all jobs",
    "viec lam",
    "co hoi nghe nghiep",
    "vi tri dang tuyen",
  ]);
}

function canonicalLooksLikeJobDetail(canonicalUrl: string | undefined): boolean {
  if (canonicalUrl === undefined) {
    return false;
  }
  let pathname = canonicalUrl;
  try {
    pathname = new URL(canonicalUrl, "https://canonical.invalid").pathname;
  } catch {
    return false;
  }
  return /\/(?:jobs?|careers?|vacancies|positions?|viec-lam|tuyen-dung)\/[^/?#]+/i.test(
    pathname,
  );
}

export function classifyPage(html: string): PageClassification {
  const metadata = extractHtmlMetadata(html);
  const heading = extractHtmlHeading(html);
  const pageTitle = heading ?? metadata.title ?? "";
  const jsonLd = jsonLdCounts(html);
  const jobLinkCount = extractJobLinkCount(html);
  const mainText = extractMainText(html) ?? textFromHtml(html);
  const hasJobDetailText = includesAny(mainText, [
    "responsibilities",
    "qualifications",
    "requirements",
    "employment type",
    "job description",
    "what you will do",
    "work location",
    "mo ta cong viec",
    "yeu cau cong viec",
    "quyen loi",
    "nhiem vu",
    "dia diem lam viec",
    "thong tin tuyen dung",
  ]);
  const hasJobTitle =
    pageTitle.length > 0 && !looksLikeListingTitle(pageTitle);
  const hasApplyForm = hasApplicationForm(html);
  const canonicalJobPath = canonicalLooksLikeJobDetail(
    extractCanonicalUrl(html),
  );
  const explicitJobType =
    metadata.openGraphType?.toLowerCase() === "job" ||
    metadata.openGraphType?.toLowerCase() === "jobposting";

  const hasPrimaryPostingEvidence =
    jsonLd.postings === 1 ||
    (hasJobTitle &&
      (hasJobDetailText ||
        hasApplyForm ||
        canonicalJobPath ||
        explicitJobType)) ||
    (canonicalJobPath && hasJobDetailText && hasApplyForm);
  if (hasPrimaryPostingEvidence) {
    return {
      category: "jobDetail",
      reason:
        jsonLd.postings === 1
          ? "One schema.org JobPosting was found."
          : "The page has primary job-posting evidence in its title, canonical URL, content, or application form.",
    };
  }

  if (jsonLd.postings > 1 || jsonLd.listedJobs > 1) {
    return {
      category: "jobListing",
      reason: "Multiple structured job postings were found without stronger primary-post evidence.",
    };
  }

  const titleLooksLikeListing = looksLikeListingTitle(pageTitle);
  const hasListingText = includesAny(mainText, [
    "search jobs",
    "job listings",
    "all open positions",
    "browse openings",
    "danh sach viec lam",
    "tat ca vi tri",
    "co hoi nghe nghiep",
  ]);
  if (
    (titleLooksLikeListing && jobLinkCount > 0) ||
    (hasListingText && jobLinkCount > 1)
  ) {
    return {
      category: "jobListing",
      reason: "Listing-specific title or content is supported by job links.",
    };
  }

  if (mainText.length === 0 && pageTitle.length === 0) {
    return {
      category: "unknown",
      reason: "The page contains no usable text or title evidence.",
    };
  }
  if (
    jobLinkCount > 0 ||
    includesAny(`${pageTitle} ${mainText}`, ["job", "career", "tuyen dung", "viec lam"])
  ) {
    return {
      category: "unknown",
      reason: "Some job-related evidence exists, but page type is inconclusive.",
    };
  }
  return {
    category: "irrelevant",
    reason: "The page contains content but no job-detail or listing evidence.",
  };
}
