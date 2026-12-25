import type {
  PersonalSearchProfile,
  JobSearchQuery,
  QueryLanguage,
  SearchQuery,
  SearchIntent,
} from "./models.js";
import { DEFAULT_PERSONAL_SEARCH_PROFILE } from "./search-profile.js";
import { HANOI_CANONICAL_NAME } from "./hanoi-location.js";

const roleTerms: Record<string, Record<QueryLanguage, string>> = {
  "backend developer": {
    en: "intitle:backend",
    vi: "intitle:backend",
  },
  "software engineer": {
    en: 'intitle:"Software Engineer"',
    vi: 'intitle:"Kỹ sư phần mềm"',
  },
  "full-stack developer": {
    en: "intitle:full Developer",
    vi: 'intitle:full "Lập trình viên"',
  },
  "fullstack developer": {
    en: "intitle:full Developer",
    vi: 'intitle:full "Lập trình viên"',
  },
  "full stack developer": {
    en: "intitle:full Developer",
    vi: 'intitle:full "Lập trình viên"',
  },
};

interface QueryUnit {
  queries: JobSearchQuery[];
}

type PriorityBucket =
  PersonalSearchProfile["querySelection"]["priorityBuckets"][number];

function roleTitleOperator(role: string, language: QueryLanguage): string {
  const known = roleTerms[role.trim().toLowerCase()];
  return known?.[language] ?? `intitle:"${role}"`;
}

function technologyOperator(
  technologyGroup: PersonalSearchProfile["technologyGroups"][number],
): string {
  const technology =
    technologyGroup.technologies.find(
      (candidate) => candidate.toLowerCase() === "golang",
    ) ??
    technologyGroup.technologies.find(
      (candidate) => candidate.toLowerCase() === "node.js",
    ) ??
    technologyGroup.technologies[0]!;
  return technology.toLowerCase() === "node.js"
    ? 'inbody:"Node.js"'
    : `inbody:${technology}`;
}

function makeQuery(
  language: QueryLanguage,
  role: string,
  technologyGroup: PersonalSearchProfile["technologyGroups"][number],
): JobSearchQuery {
  const locationText = language === "en" ? "Hanoi" : "Hà Nội";
  const jobIntentText = language === "en" ? "jobs" : "tuyển dụng";
  const id = [
    "technology",
    role.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    technologyGroup.label.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    language,
  ].join(":");
  const intent: SearchIntent = {
    language,
    country: "Vietnam",
    preferredLocation: HANOI_CANONICAL_NAME,
    kind: "technology",
    role,
    technology: technologyGroup.label,
    technologies: technologyGroup.technologies,
  };
  return {
    id,
    strategy: "jobDiscovery",
    intent,
    text: `${roleTitleOperator(role, language)} ${technologyOperator(technologyGroup)} ${locationText} ${jobIntentText}`,
  };
}

function createUnit(
  profile: PersonalSearchProfile,
  role: string,
  technologyGroup: PersonalSearchProfile["technologyGroups"][number],
): QueryUnit {
  return {
    queries: profile.querySelection.languageOrder.map((language) =>
      makeQuery(
        language,
        role,
        technologyGroup,
      ),
    ),
  };
}

function unitsForBucket(
  profile: PersonalSearchProfile,
  bucket: PriorityBucket,
): QueryUnit[] {
  const groups =
    bucket.kind === "technology"
      ? profile.technologyGroups.filter(
          (group) =>
            group.label.toLowerCase() === bucket.technologyGroup.toLowerCase(),
        )
      : profile.technologyGroups;
  return groups.map((group) => createUnit(profile, bucket.role, group));
}

function unitKey(unit: QueryUnit): string {
  const intent = unit.queries[0]!.intent;
  return [
    intent.role?.toLowerCase(),
    intent.technology?.toLowerCase(),
  ].join("\n");
}

function fallbackUnits(profile: PersonalSearchProfile): QueryUnit[] {
  const configuredGroupLabels = new Set(
    profile.querySelection.priorityBuckets.flatMap((bucket) =>
      bucket.kind === "technology" ? [bucket.technologyGroup.toLowerCase()] : [],
    ),
  );
  const groups = profile.technologyGroups.filter((group) =>
    configuredGroupLabels.has(group.label.toLowerCase()),
  );
  const units: QueryUnit[] = [];
  for (const role of profile.roles) {
    for (const group of groups) {
      units.push(createUnit(profile, role, group));
    }
  }
  return units;
}

function selectQueries(
  units: readonly QueryUnit[],
  budget: number,
  languageCounts: Record<QueryLanguage, number>,
): JobSearchQuery[] {
  const selected: JobSearchQuery[] = [];
  for (const unit of units) {
    const remaining = budget - selected.length;
    if (remaining <= 0) break;
    if (unit.queries.length <= remaining) {
      selected.push(...unit.queries);
      for (const query of unit.queries) {
        languageCounts[query.intent.language] += 1;
      }
      continue;
    }
    const language =
      languageCounts.en <= languageCounts.vi ? "en" : "vi";
    const query =
      unit.queries.find((candidate) => candidate.intent.language === language) ??
      unit.queries[0];
    if (query !== undefined) {
      selected.push(query);
      languageCounts[query.intent.language] += 1;
    }
    break;
  }
  return selected;
}

export function applyQueryFreshness<T extends SearchQuery>(
  queries: readonly T[],
  profile: PersonalSearchProfile,
): T[] {
  const window = profile.querySelection.freshnessWindow;
  const share = profile.querySelection.unrestrictedQueryShare;
  if (window === null || queries.length === 0) {
    return queries.map((query) => ({ ...query, freshness: null }));
  }

  let unrestrictedCount = Math.round(queries.length * share);
  if (share > 0) {
    unrestrictedCount = Math.max(1, unrestrictedCount);
  }
  if (queries.length > 1 && share > 0 && share < 1) {
    unrestrictedCount = Math.max(
      1,
      Math.min(queries.length - 1, unrestrictedCount),
    );
  }
  if (unrestrictedCount === 0) {
    return queries.map((query) => ({ ...query, freshness: window }));
  }
  if (unrestrictedCount === queries.length) {
    return queries.map((query) => ({ ...query, freshness: null }));
  }

  const grouped = new Map<string, T[]>();
  for (const query of queries) {
    const key =
      query.strategy === "jobDiscovery"
        ? [
            query.strategy,
            query.intent.kind,
            query.intent.role?.toLowerCase(),
            query.intent.technology?.toLowerCase(),
          ].join("\n")
        : [query.strategy, [...query.intent.sectors].sort().join(",")].join(
            "\n",
          );
    const group = grouped.get(key) ?? [];
    group.push(query);
    grouped.set(key, group);
  }
  const groups = [...grouped.values()];
  const unrestrictedIds = new Set<string>();
  const languageCounts: Record<QueryLanguage, number> = { en: 0, vi: 0 };
  const languageOrder = new Map(
    profile.querySelection.languageOrder.map((language, index) => [
      language,
      index,
    ]),
  );

  for (let round = 0; unrestrictedIds.size < unrestrictedCount; round += 1) {
    const groupIndexes =
      round === 0 && unrestrictedCount < groups.length
        ? Array.from({ length: unrestrictedCount }, (_, index) =>
            Math.floor(((index + 0.5) * groups.length) / unrestrictedCount),
          )
        : Array.from({ length: groups.length }, (_, index) =>
            (index + round) % groups.length,
          );
    let selectedInRound = false;
    for (const groupIndex of groupIndexes) {
      if (unrestrictedIds.size >= unrestrictedCount) break;
      const available = groups[groupIndex]!.filter(
        (query) => !unrestrictedIds.has(query.id),
      );
      if (available.length === 0) continue;
      available.sort((left, right) =>
        languageCounts[left.intent.language] -
          languageCounts[right.intent.language] ||
        languageOrder.get(left.intent.language)! -
          languageOrder.get(right.intent.language)!,
      );
      const chosen = available[0]!;
      unrestrictedIds.add(chosen.id);
      languageCounts[chosen.intent.language] += 1;
      selectedInRound = true;
    }
    if (!selectedInRound) break;
  }

  return queries.map((query) => ({
    ...query,
    freshness: unrestrictedIds.has(query.id) ? null : window,
  }));
}

export function generateSearchQueries(
  profile: PersonalSearchProfile = DEFAULT_PERSONAL_SEARCH_PROFILE,
): JobSearchQuery[] {
  const priorityUnits: QueryUnit[] = [];
  const priorityKeys = new Set<string>();
  for (const bucket of profile.querySelection.priorityBuckets) {
    for (const unit of unitsForBucket(profile, bucket)) {
      const key = unitKey(unit);
      if (priorityKeys.has(key)) continue;
      priorityKeys.add(key);
      priorityUnits.push(unit);
    }
  }

  const allUnits = [...priorityUnits];
  for (const unit of fallbackUnits(profile)) {
    const key = unitKey(unit);
    if (!priorityKeys.has(key)) {
      priorityKeys.add(key);
      allUnits.push(unit);
    }
  }
  const selected = selectQueries(
    allUnits,
    profile.queryBudget,
    { en: 0, vi: 0 },
  );
  return applyQueryFreshness(selected, profile);
}
