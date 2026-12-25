import type {
  EmployerSearchQuery,
  EmployerSector,
  JobSearchQuery,
  PersonalSearchProfile,
  QueryLanguage,
  SearchQuery,
} from "./models.js";
import { applyQueryFreshness, generateSearchQueries } from "./query-generator.js";
import { HANOI_CANONICAL_NAME } from "./hanoi-location.js";

const sectorTerms: Record<EmployerSector, Record<QueryLanguage, string>> = {
  software: { en: "software", vi: "phần mềm" },
  saas: { en: "SaaS", vi: "SaaS" },
  fintech: { en: "fintech", vi: "công nghệ tài chính" },
  cybersecurity: { en: "cybersecurity", vi: "an ninh mạng" },
  technology: { en: "technology", vi: "công nghệ" },
};

interface EmployerQueryTemplate {
  id: string;
  language: QueryLanguage;
  sectors: EmployerSector[];
  variant:
    | "core"
    | "sector"
    | "startup"
    | "employer"
    | "career-site"
    | "hiring"
    | "jobs-page"
    | "local-firm"
    | "official-careers"
    | "openings"
    | "company-network";
}

function employerQueryText(template: EmployerQueryTemplate): string {
  const terms = template.sectors.map(
    (sector) => sectorTerms[sector][template.language],
  );
  const location = template.language === "en" ? "Hanoi" : "Hà Nội";
  const phrase =
    template.language === "en"
      ? {
          core: `${terms.join(" ")} companies careers`,
          sector: `${terms.join(" ")} companies careers`,
          startup: `${terms.join(" ")} startups careers`,
          employer: `${terms.join(" ")} employer company career pages`,
          "career-site": `${terms.join(" ")} official company career sites`,
          hiring: `${terms.join(" ")} companies hiring`,
          "jobs-page": `${terms.join(" ")} company jobs pages`,
          "local-firm": `${terms.join(" ")} firms careers`,
          "official-careers": `official careers ${terms.join(" ")} companies`,
          openings: `${terms.join(" ")} companies current openings`,
          "company-network": `${terms.join(" ")} companies Hanoi technology sector`,
        }[template.variant]
      : {
          core: `công ty ${terms.join(" ")} trang tuyển dụng`,
          sector: `công ty ${terms.join(" ")} trang tuyển dụng`,
          startup: `startup ${terms.join(" ")} tuyển dụng`,
          employer: `doanh nghiệp ${terms.join(" ")} trang nghề nghiệp`,
          "career-site": `website nghề nghiệp chính thức công ty ${terms.join(" ")}`,
          hiring: `công ty ${terms.join(" ")} đang tuyển dụng`,
          "jobs-page": `trang việc làm công ty ${terms.join(" ")}`,
          "local-firm": `doanh nghiệp ${terms.join(" ")} tuyển dụng`,
          "official-careers": `tuyển dụng chính thức công ty ${terms.join(" ")}`,
          openings: `vị trí đang tuyển công ty ${terms.join(" ")}`,
          "company-network": `mạng lưới công ty công nghệ ${terms.join(" ")}`,
        }[template.variant];
  return `${phrase} ${location}`
    .trim()
    .replace(/\s+/g, " ");
}

function toEmployerQuery(
  template: EmployerQueryTemplate,
): EmployerSearchQuery {
  return {
    id: template.id,
    strategy: "employerDiscovery",
    intent: {
      kind: "employer",
      language: template.language,
      country: "Vietnam",
      preferredLocation: HANOI_CANONICAL_NAME,
      sectors: template.sectors,
    },
    text: employerQueryText(template),
  };
}

function employerTemplates(
  profile: PersonalSearchProfile,
): EmployerQueryTemplate[] {
  const sectors = profile.employerDiscoverySectors;
  const split = Math.ceil(sectors.length / 2);
  const groups = [sectors.slice(0, split), sectors.slice(split)].filter(
    (group) => group.length > 0,
  );
  const templates: EmployerQueryTemplate[] = [];

  for (const language of profile.querySelection.languageOrder) {
    groups.forEach((group, index) => {
      templates.push({
        id: `employer:core-${index}:${language}`,
        language,
        sectors: group,
        variant: "core",
      });
    });
  }

  const variants = [
    "sector",
    "startup",
    "employer",
    "career-site",
    "hiring",
    "jobs-page",
    "local-firm",
    "official-careers",
    "openings",
    "company-network",
  ] as const;
  for (const variant of variants) {
    for (const language of profile.querySelection.languageOrder) {
      for (const sector of sectors) {
        templates.push({
          id: `employer:${sector}:${variant}:${language}`,
          language,
          sectors: [sector],
          variant,
        });
      }
    }
  }
  return templates;
}

function allocateJobBudget(profile: PersonalSearchProfile): number {
  return Math.max(
    0,
    Math.min(
      profile.queryBudget,
      Math.round(
        profile.queryBudget *
          profile.discoveryStrategyAllocation.jobDiscoveryShare,
      ),
    ),
  );
}

function selectJobQueries(
  queries: readonly JobSearchQuery[],
  budget: number,
  languageOrder: readonly QueryLanguage[],
): JobSearchQuery[] {
  if (budget >= queries.length) return [...queries];
  const grouped = new Map<string, JobSearchQuery[]>();
  for (const query of queries) {
    const key = [
      query.intent.kind,
      query.intent.role?.toLowerCase(),
      query.intent.technology?.toLowerCase(),
    ].join("\n");
    const group = grouped.get(key) ?? [];
    group.push(query);
    grouped.set(key, group);
  }

  const selected: JobSearchQuery[] = [];
  const counts: Record<QueryLanguage, number> = { en: 0, vi: 0 };
  while (selected.length < budget) {
    let selectedInRound = false;
    for (const group of grouped.values()) {
      if (selected.length >= budget) break;
      const available = group.filter(
        (query) => !selected.some((candidate) => candidate.id === query.id),
      );
      if (available.length === 0) continue;
      const preferred =
        counts.en === counts.vi
          ? (languageOrder[0] ?? "en")
          : counts.en < counts.vi
            ? "en"
            : "vi";
      const query =
        available.find((candidate) => candidate.intent.language === preferred) ??
        available[0];
      if (query === undefined) continue;
      selected.push(query);
      counts[query.intent.language] += 1;
      selectedInRound = true;
    }
    if (!selectedInRound) break;
  }
  return selected;
}

export interface DiscoveryQueryPlan {
  queries: SearchQuery[];
  jobQueries: JobSearchQuery[];
  employerQueries: EmployerSearchQuery[];
  allocation: {
    totalBudget: number;
    jobBudget: number;
    employerBudget: number;
  };
}

export function generateDiscoveryQueries(
  profile: PersonalSearchProfile,
): DiscoveryQueryPlan {
  const jobBudget = allocateJobBudget(profile);
  const employerBudget = profile.queryBudget - jobBudget;
  const baseJobBudget =
    jobBudget > 0 && jobBudget < 12 ? 12 : jobBudget;
  const withoutFreshness: PersonalSearchProfile = {
    ...profile,
    queryBudget: baseJobBudget,
    querySelection: {
      ...profile.querySelection,
      freshnessWindow: null,
      unrestrictedQueryShare: 0,
    },
  };
  const generatedJobQueries = generateSearchQueries(withoutFreshness);
  const jobQueries = selectJobQueries(
    generatedJobQueries,
    jobBudget,
    profile.querySelection.languageOrder,
  );
  const employerQueries = employerTemplates(profile)
    .slice(0, employerBudget)
    .map((template) => toEmployerQuery(template));
  const queries = applyQueryFreshness(
    [...jobQueries, ...employerQueries],
    profile,
  );
  const freshJobQueries = queries.filter(
    (query): query is JobSearchQuery => query.strategy === "jobDiscovery",
  );
  const freshEmployerQueries = queries.filter(
    (query): query is EmployerSearchQuery =>
      query.strategy === "employerDiscovery",
  );

  return {
    queries,
    jobQueries: freshJobQueries,
    employerQueries: freshEmployerQueries,
    allocation: {
      totalBudget: profile.queryBudget,
      jobBudget,
      employerBudget,
    },
  };
}
