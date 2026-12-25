export type Seniority = "intern" | "fresher" | "junior";
export type QueryLanguage = "en" | "vi";
export type PublicationStatus = "published" | "unpublished";
export type ApplicationAvailability = "open" | "expired" | "closed";
export type SourceAvailability =
  | "available"
  | "notFound"
  | "gone"
  | "unavailable"
  | "blocked"
  | "unverified";
export type SearchQueryKind = "general" | "technology";
export type DiscoveryStrategy = "jobDiscovery" | "employerDiscovery";
export type EmployerSector =
  | "software"
  | "saas"
  | "fintech"
  | "cybersecurity"
  | "technology";
export type LocationConstraint = "hanoiOnly";

export interface SearchIntent {
  seniority?: Seniority;
  language: QueryLanguage;
  country: "Vietnam";
  preferredLocation: string;
  role?: string;
  technology?: string;
  technologies?: string[];
  kind?: SearchQueryKind;
}

export interface EmployerSearchIntent {
  kind: "employer";
  language: QueryLanguage;
  country: "Vietnam";
  preferredLocation: string;
  sectors: EmployerSector[];
}

interface SearchQueryBase {
  id: string;
  text: string;
  freshness?: string | null;
}

export interface JobSearchQuery extends SearchQueryBase {
  strategy: "jobDiscovery";
  intent: SearchIntent;
}

export interface EmployerSearchQuery extends SearchQueryBase {
  strategy: "employerDiscovery";
  intent: EmployerSearchIntent;
}

export type SearchQuery = JobSearchQuery | EmployerSearchQuery;

export interface PersonalSearchProfile {
  id: string;
  roles: string[];
  seniorities: Seniority[];
  preferredTechnologies: string[];
  technologyGroups: Array<{
    label: string;
    technologies: string[];
  }>;
  lowerPriorityTechnologies: string[];
  domainDenylist: string[];
  employerDiscoverySectors: EmployerSector[];
  discoveryStrategyAllocation: {
    jobDiscoveryShare: number;
    employerDiscoveryShare: number;
  };
  locationConstraint: LocationConstraint;
  preferredLocation: {
    city: string;
    country: "Vietnam";
  };
  querySelection: {
    priorityBuckets: Array<
      | { kind: "general"; role: string }
      | { kind: "technology"; role: string; technologyGroup: string }
    >;
    senioritySchedule?: Seniority[];
    languageOrder: QueryLanguage[];
    freshnessWindow: string | null;
    unrestrictedQueryShare: number;
  };
  queryBudget: number;
}

export interface SearchResultItem {
  url: string;
  title?: string;
  snippet?: string;
}

export interface UrlTask {
  id: string;
  url: string;
  discoveredFrom: string;
  priority: number;
  depth: number;
  status: "queued" | "fetching" | "fetched" | "failed";
}

export interface Provenance {
  sourceUrl: string;
  observedAt: string;
  extractionMethod: "json-ld" | "embedded-data" | "metadata" | "html";
  fieldPath: string;
}

export type Evidence<T> =
  | { status: "observed"; value: T; provenance: Provenance }
  | {
      status: "confirmedAbsent";
      statement: string;
      provenance: Provenance;
    }
  | { status: "unknown"; reason: string };

export type RoleClassification =
  | { outcome: "supported"; reason: string }
  | { outcome: "notSupported"; reason: string }
  | { outcome: "insufficientEvidence"; reason: string };

export type SeniorityClassification =
  | { outcome: Seniority; reason: string }
  | { outcome: "other"; reason: string }
  | { outcome: "unknown"; reason: string };

export interface JobLead {
  id: string;
  sourceUrl: string;
  observedAt: string;
  title: Evidence<string>;
  employer: Evidence<string>;
  description: Evidence<string>;
  location: Evidence<string>;
  employmentType: Evidence<string>;
  experienceRequirement: Evidence<string>;
  postedAt: Evidence<string>;
  applicationDeadline: Evidence<string>;
  publicationStatus: Evidence<PublicationStatus>;
  availability: Evidence<ApplicationAvailability>;
  roleClassification: RoleClassification;
  seniorityClassification: SeniorityClassification;
}

export type PageObservation =
  | {
      status: "success";
      requestedUrl: string;
      finalUrl: string;
      observedAt: string;
      httpStatus: number;
      contentType: string | null;
      html: string;
    }
  | {
      status:
        | "httpFailure"
        | "notFound"
        | "gone"
        | "networkFailure"
        | "timeout"
        | "cancelled";
      requestedUrl: string;
      finalUrl: string;
      observedAt: string;
      reason: string;
      httpStatus?: number;
    };

export type SearchProviderResult =
  | { status: "success"; results: SearchResultItem[]; observedAt: string }
  | { status: "empty"; observedAt: string }
  | { status: "failure"; reason: string }
  | { status: "rateLimited"; reason: string; retryAfterMs?: number }
  | { status: "cancelled"; reason: string };

export interface SearchProviderOutcome {
  queryId: string;
  strategy?: DiscoveryStrategy;
  status: SearchProviderResult["status"];
  resultCount: number;
  reason?: string;
  retryAfterMs?: number;
}

export interface SearchRun {
  id: string;
  startedAt: string;
  finishedAt: string;
  status: "completed" | "completedWithFailures" | "failed" | "cancelled";
  queryCount: number;
  providerOutcomes: SearchProviderOutcome[];
  pagesAttempted: number;
  pagesFetched: number;
  failedPages: number;
  leadsExtracted: number;
  failures: Array<{ stage: string; reason: string }>;
}
