import { createHash } from "node:crypto";
import type {
  ApplicationAvailability,
  Evidence,
  JobLead,
  PageObservation,
  Provenance,
  PublicationStatus,
} from "../domain/models.js";
import {
  classifySeniority,
  classifySoftwareEngineeringRole,
} from "../matching/classify-job.js";
import {
  extractApplicationDeadline,
  extractHtmlEmployer,
  extractHtmlHeading,
  extractHtmlJobDescription,
  extractHtmlLabeledValue,
  extractHtmlMetadata,
  extractHtmlPublishedDate,
  extractMainText,
  getJsonLdBlocks,
  normalizeJobDescriptionHtml,
  textFromHtml,
} from "./html-document.js";
import {
  extractBaseVnJobData,
  getBaseVnField,
} from "./basevn-embedded-data.js";

type JsonRecord = Record<string, unknown>;
type ExtractionMethod = Provenance["extractionMethod"];
type SuccessfulPage = Extract<PageObservation, { status: "success" }>;

export type ExtractionResult =
  | { status: "success"; leads: JobLead[]; warnings?: string[] }
  | { status: "failure"; reason: string };

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordsFromJsonLd(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) {
    return value.flatMap(recordsFromJsonLd);
  }
  if (!isRecord(value)) {
    return [];
  }
  const nested = value["@graph"];
  return [value, ...(nested === undefined ? [] : recordsFromJsonLd(nested))];
}

function isJobPosting(value: JsonRecord): boolean {
  const types = value["@type"];
  const values = Array.isArray(types) ? types : [types];
  return values.some(
    (type) =>
      typeof type === "string" &&
      type.split(/[\/#]/).at(-1)?.toLowerCase() === "jobposting",
  );
}

function getString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = textFromHtml(value);
  return normalized.length > 0 ? normalized : undefined;
}

function firstString(value: unknown, names: readonly string[]): string | undefined {
  if (!isRecord(value)) return undefined;
  const normalizedNames = new Set(
    names.map((name) => name.replace(/[_-]/g, "").toLowerCase()),
  );
  for (const [key, entry] of Object.entries(value)) {
    if (!normalizedNames.has(key.replace(/[_-]/g, "").toLowerCase())) continue;
    const result = getString(entry);
    if (result !== undefined) return result;
  }
  return undefined;
}

function organizationName(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const name = organizationName(entry);
      if (name !== undefined) return name;
    }
    return undefined;
  }
  return (
    getString(value) ??
    firstString(value, ["name", "companyName", "displayName", "legalName"])
  );
}

function locationText(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    const locations = value
      .map(locationText)
      .filter((entry): entry is string => entry !== undefined);
    return locations.length > 0 ? [...new Set(locations)].join(", ") : undefined;
  }
  if (typeof value === "string") return getString(value);
  if (!isRecord(value)) return undefined;

  const address = isRecord(value.address) ? value.address : value;
  const parts = [
    address.addressLocality,
    address.city,
    address.cityName,
    address.district,
    address.addressRegion,
    address.province,
    address.region,
    address.addressCountry,
    address.country,
    address.name,
    address.locationName,
    address.fullAddress,
    isRecord(value.address) ? undefined : value.address,
  ]
    .map((part) =>
      isRecord(part) ? getString(part.name) ?? getString(part.value) : getString(part),
    )
    .filter((part): part is string => part !== undefined);
  return parts.length > 0 ? [...new Set(parts)].join(", ") : undefined;
}

function employmentTypeText(value: unknown): string | undefined {
  const values = Array.isArray(value) ? value : [value];
  const types = values
    .map((entry) => (isRecord(entry) ? getString(entry.name) : getString(entry)))
    .filter((entry): entry is string => entry !== undefined);
  return types.length > 0 ? [...new Set(types)].join(", ") : undefined;
}

function evidence(
  value: string | undefined,
  page: SuccessfulPage,
  fieldPath: string,
  extractionMethod: ExtractionMethod,
): Evidence<string> {
  return value === undefined
    ? {
        status: "unknown",
        reason: `${fieldPath} was not available from ${extractionMethod}.`,
      }
    : {
        status: "observed",
        value,
        provenance: {
          sourceUrl: page.finalUrl,
          observedAt: page.observedAt,
          extractionMethod,
          fieldPath,
        },
      };
}

function preferEvidence(
  candidates: readonly Evidence<string>[],
  reason: string,
): Evidence<string> {
  return (
    candidates.find((candidate) => candidate.status === "observed") ?? {
      status: "unknown",
      reason,
    }
  );
}

function richestEvidence(
  candidates: readonly Evidence<string>[],
  reason: string,
): Evidence<string> {
  let richest: Extract<Evidence<string>, { status: "observed" }> | undefined;
  for (const candidate of candidates) {
    if (
      candidate.status === "observed" &&
      (richest === undefined || candidate.value.length > richest.value.length)
    ) {
      richest = candidate;
    }
  }
  return richest ?? { status: "unknown", reason };
}

function embeddedValue(
  data: JsonRecord | undefined,
  names: readonly string[],
  page: SuccessfulPage,
  convert: (value: unknown) => string | undefined = getString,
): Evidence<string> {
  let field: ReturnType<typeof getBaseVnField> = undefined;
  let value: string | undefined;
  for (const name of names) {
    const candidate = getBaseVnField(data, [name]);
    if (candidate === undefined) continue;
    const converted = convert(candidate.value);
    if (converted !== undefined) {
      field = candidate;
      value = converted;
      break;
    }
  }
  return evidence(
    value,
    page,
    field?.fieldPath ?? `Client.pageData.job.${names[0]}`,
    "embedded-data",
  );
}

function normalizedText(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

function dateOnly(value: string): string | undefined {
  const dates = [
    ...value.matchAll(
      /(?:\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{4})/g,
    ),
  ];
  const candidate = dates.at(-1)?.[0] ?? value;
  const isoDate = candidate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const localizedDate = candidate.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  const parts =
    isoDate === null
      ? localizedDate === null
        ? undefined
        : [localizedDate[3], localizedDate[2], localizedDate[1]]
      : [isoDate[1], isoDate[2], isoDate[3]];
  if (parts === undefined) return undefined;

  const [yearText, monthText, dayText] = parts;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return `${yearText!.padStart(4, "0")}-${monthText!.padStart(2, "0")}-${dayText!.padStart(2, "0")}`;
}

function applicationStatusFromText(text: string): ApplicationAvailability | undefined {
  const normalized = normalizedText(text);
  if (
    /(?:this job (?:posting )?has expired|job posting expired|deadline has passed|application deadline has passed|tin tuyen dung da het han|da het han tuyen dung|da het han nop ho so|han nop ho so da ket thuc)/i.test(
      normalized,
    )
  ) {
    return "expired";
  }
  if (
    /(?:applications? (?:are )?closed|position (?:is )?closed|job (?:is )?closed|no longer accepting applications|not accepting applications|da dong don|da dong nhan ho so|da ngung nhan ho so|khong con nhan ho so|da dung tuyen dung)/i.test(
      normalized,
    )
  ) {
    return "closed";
  }
  if (
    /(?:currently accepting applications|accepting applications|applications are open|open for applications|currently hiring|now hiring|dang nhan ho so|con nhan ho so|dang tuyen)/i.test(
      normalized,
    )
  ) {
    return "open";
  }
  return undefined;
}

function applicationStatusFromData(
  data: JsonRecord | undefined,
): { value: ApplicationAvailability; fieldPath: string } | undefined {
  for (const name of ["acceptingApplications", "isOpen"]) {
    const field = getBaseVnField(data, [name]);
    if (field?.value === true) {
      return { value: "open", fieldPath: field.fieldPath };
    }
    if (field?.value === false) {
      return { value: "closed", fieldPath: field.fieldPath };
    }
  }
  for (const name of [
    "applicationStatus",
    "applicationAvailability",
    "availability",
    "status",
  ]) {
    const field = getBaseVnField(data, [name]);
    const value = getString(field?.value);
    if (field !== undefined && value !== undefined) {
      const status = applicationStatusFromText(value);
      if (status !== undefined) {
        return { value: status, fieldPath: field.fieldPath };
      }
    }
  }
  return undefined;
}

function availabilityEvidence(
  page: SuccessfulPage,
  data: JsonRecord | undefined,
  deadline: Evidence<string>,
): Evidence<ApplicationAvailability> {
  const embeddedStatus = applicationStatusFromData(data);
  if (embeddedStatus !== undefined) {
    return {
      status: "observed",
      value: embeddedStatus.value,
      provenance: {
        sourceUrl: page.finalUrl,
        observedAt: page.observedAt,
        extractionMethod: "embedded-data",
        fieldPath: embeddedStatus.fieldPath,
      },
    };
  }

  const visibleText = extractMainText(page.html) ?? textFromHtml(page.html);
  const visibleStatus = applicationStatusFromText(visibleText);
  if (visibleStatus !== undefined) {
    return {
      status: "observed",
      value: visibleStatus,
      provenance: {
        sourceUrl: page.finalUrl,
        observedAt: page.observedAt,
        extractionMethod: "html",
        fieldPath: "applicationStatus",
      },
    };
  }

  if (deadline.status === "observed") {
    const hasTime = /[Tt]\d{2}:\d{2}/.test(deadline.value);
    const deadlineDate = hasTime ? undefined : dateOnly(deadline.value);
    const observedDate = hasTime ? undefined : dateOnly(page.observedAt);
    if (deadlineDate !== undefined && observedDate !== undefined) {
      return {
        status: "observed",
        value: deadlineDate < observedDate ? "expired" : "open",
        provenance: deadline.provenance,
      };
    }

    const deadlineTime = Date.parse(deadline.value);
    const observedTime = Date.parse(page.observedAt);
    if (
      hasTime &&
      Number.isFinite(deadlineTime) &&
      Number.isFinite(observedTime)
    ) {
      return {
        status: "observed",
        value: deadlineTime < observedTime ? "expired" : "open",
        provenance: deadline.provenance,
      };
    }
  }

  return {
    status: "unknown",
    reason: "No explicit application state or usable deadline was found.",
  };
}

function publicationStatusFromValue(value: unknown): PublicationStatus | undefined {
  if (typeof value === "boolean") {
    return value ? "published" : "unpublished";
  }
  const normalized = normalizedText(getString(value) ?? "");
  if (["published", "live", "online", "public"].includes(normalized)) {
    return "published";
  }
  if (["unpublished", "draft", "hidden", "private"].includes(normalized)) {
    return "unpublished";
  }
  return undefined;
}

function publicationStatusEvidence(
  page: SuccessfulPage,
  data: JsonRecord | undefined,
  postedAt: Evidence<string>,
): Evidence<PublicationStatus> {
  for (const name of [
    "publicationStatus",
    "publishStatus",
    "isPublished",
    "status",
  ]) {
    const field = getBaseVnField(data, [name]);
    const value = publicationStatusFromValue(field?.value);
    if (field !== undefined && value !== undefined) {
      return {
        status: "observed",
        value,
        provenance: {
          sourceUrl: page.finalUrl,
          observedAt: page.observedAt,
          extractionMethod: "embedded-data",
          fieldPath: field.fieldPath,
        },
      };
    }
  }
  if (postedAt.status === "observed") {
    return {
      status: "observed",
      value: "published",
      provenance: postedAt.provenance,
    };
  }

  const visibleText = normalizedText(
    extractMainText(page.html) ?? textFromHtml(page.html),
  );
  if (/\b(?:draft|unpublished|not published|ban nhap|chua dang)\b/i.test(visibleText)) {
    return {
      status: "observed",
      value: "unpublished",
      provenance: {
        sourceUrl: page.finalUrl,
        observedAt: page.observedAt,
        extractionMethod: "html",
        fieldPath: "publicationStatus",
      },
    };
  }
  if (
    /\b(?:published|date posted|posted on|ngay dang tuyen|dang ngay)\b/i.test(
      visibleText,
    )
  ) {
    return {
      status: "observed",
      value: "published",
      provenance: {
        sourceUrl: page.finalUrl,
        observedAt: page.observedAt,
        extractionMethod: "html",
        fieldPath: "publicationStatus",
      },
    };
  }
  return {
    status: "unknown",
    reason: "No publication status or publication date was found.",
  };
}

function embeddedDescription(value: unknown): string | undefined {
  if (typeof value === "string") return normalizeJobDescriptionHtml(value);
  if (Array.isArray(value)) {
    const descriptions = value
      .map(embeddedDescription)
      .filter((entry): entry is string => entry !== undefined);
    return descriptions.length > 0 ? descriptions.join("\n") : undefined;
  }
  if (!isRecord(value)) return undefined;
  for (const [key, entry] of Object.entries(value)) {
    if (
      ["html", "content", "description", "text", "value"].includes(
        key.replace(/[_-]/g, "").toLowerCase(),
      )
    ) {
      const description = embeddedDescription(entry);
      if (description !== undefined) return description;
    }
  }
  return undefined;
}

function createLead(
  page: SuccessfulPage,
  data: JsonRecord | undefined,
  posting: JsonRecord | undefined,
  index: number,
): JobLead {
  const metadata = extractHtmlMetadata(page.html);
  const heading = extractHtmlHeading(page.html);
  const metadataEmployer = extractHtmlEmployer(page.html);
  const htmlDescription = extractHtmlJobDescription(page.html);
  const htmlDeadline = extractApplicationDeadline(page.html);
  const htmlPostedAt = extractHtmlPublishedDate(page.html);

  const title = preferEvidence(
    [
      evidence(getString(posting?.title), page, "title", "json-ld"),
      embeddedValue(data, ["title", "jobTitle", "position", "name"], page),
      evidence(heading, page, "h1", "html"),
      evidence(
        metadata.title,
        page,
        metadata.titleSource === "meta" ? "meta.title" : "document.title",
        metadata.titleSource === "meta" ? "metadata" : "html",
      ),
    ],
    "No job title was found.",
  );
  const employer = preferEvidence(
    [
      evidence(
        organizationName(posting?.hiringOrganization),
        page,
        "hiringOrganization.name",
        "json-ld",
      ),
      embeddedValue(
        data,
        ["company", "employer", "organization", "companyName", "employerName"],
        page,
        organizationName,
      ),
      evidence(
        extractHtmlLabeledValue(page.html, [
          "company",
          "employer",
          "company name",
          "công ty",
          "nhà tuyển dụng",
        ]),
        page,
        "visible.employer",
        "html",
      ),
      evidence(
        metadataEmployer?.value,
        page,
        metadataEmployer?.fieldPath ?? "meta.employer",
        metadataEmployer?.extractionMethod ?? "metadata",
      ),
    ],
    "Employer information was not present in the available evidence.",
  );
  const schemaLocation = locationText(posting?.jobLocation);
  const schemaLocationType = getString(posting?.jobLocationType);
  const schemaIsRemote =
    schemaLocationType !== undefined &&
    /telecommute|remote/i.test(schemaLocationType);
  const schemaLocationValue = [
    schemaLocation,
    schemaIsRemote ? "Remote" : undefined,
  ]
    .filter((part): part is string => part !== undefined)
    .join(", ");
  const location = preferEvidence(
    [
      evidence(
        schemaLocationValue.length > 0 ? schemaLocationValue : undefined,
        page,
        schemaIsRemote && schemaLocation !== undefined
          ? "jobLocation,jobLocationType"
          : schemaIsRemote
            ? "jobLocationType"
            : "jobLocation",
        "json-ld",
      ),
      embeddedValue(
        data,
        [
          "location",
          "jobLocation",
          "workLocation",
          "workPlace",
          "locationName",
          "city",
          "province",
          "address",
        ],
        page,
        locationText,
      ),
      evidence(
        extractHtmlLabeledValue(page.html, [
          "location",
          "work location",
          "địa điểm",
          "địa điểm làm việc",
          "nơi làm việc",
        ]),
        page,
        "visible.location",
        "html",
      ),
    ],
    "Location information was not present in the available evidence.",
  );
  const description = richestEvidence(
    [
      evidence(
        getString(posting?.description),
        page,
        "description",
        "json-ld",
      ),
      embeddedValue(
        data,
        [
          "description",
          "jobDescription",
          "descriptionHtml",
          "content",
          "jobContent",
          "detail",
        ],
        page,
        embeddedDescription,
      ),
      evidence(htmlDescription, page, "main.jobDescription", "html"),
      evidence(metadata.description, page, "meta.description", "metadata"),
    ],
    "No job description was found.",
  );
  const employmentType = preferEvidence(
    [
      evidence(
        employmentTypeText(posting?.employmentType),
        page,
        "employmentType",
        "json-ld",
      ),
      embeddedValue(
        data,
        ["employmentType", "jobType", "employment", "type"],
        page,
      ),
      evidence(
        extractHtmlLabeledValue(page.html, [
          "employment type",
          "job type",
          "loại hình công việc",
          "hình thức làm việc",
        ]),
        page,
        "visible.employmentType",
        "html",
      ),
    ],
    "Employment type was not available.",
  );
  const experienceRequirement = preferEvidence(
    [
      evidence(
        getString(posting?.experienceRequirements),
        page,
        "experienceRequirements",
        "json-ld",
      ),
      embeddedValue(
        data,
        ["experienceRequirements", "experience", "yearsExperience"],
        page,
      ),
      evidence(
        extractHtmlLabeledValue(page.html, [
          "experience",
          "experience requirement",
          "kinh nghiệm",
          "yêu cầu kinh nghiệm",
        ]),
        page,
        "visible.experienceRequirement",
        "html",
      ),
    ],
    "Experience requirements were not available.",
  );
  const postedAt = preferEvidence(
    [
      evidence(getString(posting?.datePosted), page, "datePosted", "json-ld"),
      embeddedValue(
        data,
        [
          "datePosted",
          "publishedAt",
          "publishedDate",
          "publishDate",
          "datePublished",
        ],
        page,
      ),
      evidence(
        htmlPostedAt?.value,
        page,
        htmlPostedAt?.fieldPath ?? "datePosted",
        htmlPostedAt?.extractionMethod ?? "html",
      ),
    ],
    "No publication date was found.",
  );
  const applicationDeadline = preferEvidence(
    [
      evidence(
        getString(posting?.validThrough),
        page,
        "validThrough",
        "json-ld",
      ),
      embeddedValue(
        data,
        [
          "validThrough",
          "applicationDeadline",
          "applyDeadline",
          "deadlineDate",
          "deadline",
          "expireDate",
          "expirationDate",
          "expiredDate",
          "endDate",
          "expiredAt",
        ],
        page,
      ),
      evidence(
        htmlDeadline?.value,
        page,
        htmlDeadline?.fieldPath ?? "applicationDeadline",
        htmlDeadline?.extractionMethod ?? "html",
      ),
    ],
    "Application deadline was not available.",
  );
  const publicationStatus = publicationStatusEvidence(page, data, postedAt);
  const availability = availabilityEvidence(page, data, applicationDeadline);

  return {
    id: createHash("sha256")
      .update(
        `${page.finalUrl}\n${title.status === "observed" ? title.value : index}`,
      )
      .digest("hex"),
    sourceUrl: page.finalUrl,
    observedAt: page.observedAt,
    title,
    employer,
    description,
    location,
    employmentType,
    experienceRequirement,
    postedAt,
    applicationDeadline,
    publicationStatus,
    availability,
    roleClassification: classifySoftwareEngineeringRole(title, description),
    seniorityClassification: classifySeniority(
      title,
      description,
      experienceRequirement,
    ),
  };
}

function extractionMethod(leads: readonly JobLead[]): "json-ld" | "embedded-data" | "metadata" | "html" | "mixed" {
  const methods = new Set<ExtractionMethod>();
  for (const lead of leads) {
    for (const field of [
      lead.title,
      lead.employer,
      lead.description,
      lead.location,
      lead.employmentType,
      lead.experienceRequirement,
      lead.postedAt,
      lead.applicationDeadline,
      lead.publicationStatus,
      lead.availability,
    ]) {
      if (field.status === "observed") {
        methods.add(field.provenance.extractionMethod);
      }
    }
  }
  if (methods.size > 1) return "mixed";
  return methods.values().next().value ?? "html";
}

export function extractJsonLdJobPostings(
  page: SuccessfulPage,
): ExtractionResult {
  const postings: JsonRecord[] = [];
  const failures: string[] = [];
  for (const [index, script] of getJsonLdBlocks(page.html).entries()) {
    try {
      const parsed: unknown = JSON.parse(script);
      postings.push(...recordsFromJsonLd(parsed).filter(isJobPosting));
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "Invalid JSON-LD syntax.";
      failures.push(`JSON-LD script ${index + 1} could not be parsed: ${reason}`);
    }
  }

  const embedded = extractBaseVnJobData(page.html);
  const data = embedded.status === "found" ? embedded.data : undefined;
  const warnings = [
    ...failures,
    ...(embedded.status === "invalid"
      ? [embedded.reason]
      : embedded.status === "found"
        ? embedded.warnings
        : []),
  ];
  if (postings.length === 0 && failures.length > 0) {
    return { status: "failure", reason: warnings.join(" ") };
  }

  const leads = postings.map((posting, index) =>
    createLead(page, data, posting, index),
  );
  return {
    status: "success",
    leads,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

export type JobDetailExtractionResult =
  | {
      status: "success";
      leads: [JobLead, ...JobLead[]];
      method:
        | "json-ld"
        | "embedded-data"
        | "metadata"
        | "html"
        | "mixed";
      warnings?: string[];
    }
  | { status: "empty"; reason: string }
  | { status: "failure"; reason: string };

export function extractJobDetail(
  page: SuccessfulPage,
): JobDetailExtractionResult {
  const structured = extractJsonLdJobPostings(page);
  if (structured.status === "success" && structured.leads.length > 0) {
    const [first, ...remaining] = structured.leads;
    if (first === undefined) {
      return { status: "failure", reason: "Structured extraction returned no lead." };
    }
    return {
      status: "success",
      leads: [first, ...remaining],
      method: extractionMethod(structured.leads),
      ...(structured.warnings === undefined
        ? {}
        : { warnings: structured.warnings }),
    };
  }

  const embedded = extractBaseVnJobData(page.html);
  const data = embedded.status === "found" ? embedded.data : undefined;
  const fallbackLead = createLead(
    page,
    data,
    undefined,
    0,
  );
  const hasLeadEvidence =
    fallbackLead.title.status === "observed" ||
    fallbackLead.description.status === "observed";
  if (!hasLeadEvidence) {
    return structured.status === "failure"
      ? { status: "failure", reason: structured.reason }
      : {
          status: "empty",
          reason: "No JobPosting JSON-LD or usable fallback fields were found.",
        };
  }

  return {
    status: "success",
    leads: [fallbackLead],
    method: extractionMethod([fallbackLead]),
    ...(structured.status === "failure"
      ? { warnings: [structured.reason] }
      : structured.warnings === undefined
        ? {}
        : { warnings: structured.warnings }),
  };
}
