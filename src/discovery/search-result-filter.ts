import type {
  DiscoveryStrategy,
  PersonalSearchProfile,
  SearchResultItem,
} from "../domain/models.js";
import { containsHanoiAlias } from "../domain/hanoi-location.js";

export type SearchResultCategory =
  | "jobDetail"
  | "careerPage"
  | "employerWebsite"
  | "companySpecificATS"
  | "jobBoardPosting"
  | "jobListing"
  | "jobAggregator"
  | "newsArticle"
  | "forum"
  | "encyclopedia"
  | "directory"
  | "unknown";

export type SearchResultRejectionReason =
  | "invalidUrl"
  | "domainDenylist"
  | "developerHiringService"
  | "irrelevantArticle"
  | "seniorityMismatch"
  | "locationMismatch"
  | "remoteOnly"
  | "unrelatedRole"
  | "jobListing"
  | "jobAggregator"
  | "newsArticle"
  | "forum"
  | "encyclopedia"
  | "directory";

export interface SearchResultEvidence {
  field: "url" | "title" | "snippet";
  value: string;
  signal: string;
  sourceUrl: string;
  queryId: string;
}

export interface SearchResultAssessment {
  category: SearchResultCategory;
  eligibility: "eligible" | "review" | "rejected";
  target: "job" | "employer" | "review" | "reject";
  priorityScore: number;
  evidence: SearchResultEvidence[];
  rejectionReason?: SearchResultRejectionReason;
  reviewReason?: string;
}

const irrelevantTitlePattern =
  /\b(?:salary(?:\s+(?:guide|report|data))?|salaries in|pay guide|market report|news article|blog post|courses?|training|tutorials?|interview tips?|interview questions?|how to introduce yourself|what is)\b|(?:kham pha muc luong|luong .* lao doc|nganh it that the|gioi thieu ban than|mau cau tra loi)/i;

const developerServicePattern =
  /\bhow to hire (?:a |an )?(?:software |backend |full[- ]?stack )?(?:developers?|engineers?)\b|\b(?:staff augmentation|dedicated developers?|developers? for hire|on-demand developers?|outsourced development|software development services|developer outsourcing|nearshore developers?|offshore developers?)\b/i;

const seniorRolePattern =
  /\b(?:senior|sr\.?|lead|principal|staff|chief|director|engineering manager|team lead|tech lead)\b|(?:cap cao|truong nhom|quan ly ky thuat)/i;

const seniorRequirementPattern =
  /\b(?:minimum|at least|requires?|must have)\s+(?:\d{1,2}\+?\s+years?|five|six|seven|eight|nine|ten)\s+(?:of\s+)?(?:relevant\s+)?experience\b|\b\d{1,2}\+?\s+years?\s+(?:of\s+)?experience\s+(?:required|minimum)\b/i;

const unrelatedRolePattern =
  /\b(?:front[- ]?end(?:[- ]only)?|mobile (?:app(?:lication)? )?developer|ios developer|android developer|qa (?:engineer|tester)|quality assurance|devops engineer|data scientist|data analyst|product manager|ui\/ux designer|graphic designer|it support|business development|sales executive|recruiter|human resources|learning\s*(?:&|and)\s*development specialist)\b|(?:lap trinh vien frontend|lap trinh vien kiem thu|nhan vien ho tro ky thuat|nhan vien kinh doanh)/i;

const seniorityPattern =
  /\b(?:intern(?:ship)?|fresher|junior|entry[- ]level|new graduate|graduate program)\b|(?:thuc tap sinh|moi ra truong)/i;

const recruitmentPattern =
  /\b(?:we are hiring|now hiring|hiring|job opening|open position|apply now|vacancy|vacancies|careers?|internship|fresher|junior|entry[- ]level)\b|(?:tuyen dung|dang tuyen|vi tri ung tuyen|thuc tap sinh|moi ra truong)/i;

const backendRolePattern =
  /\bback[- ]?end\b|\bserver[- ]side\b|lập trình viên backend|kỹ sư backend/i;

const hanoiEvidencePattern =
  /\b(?:hanoi|ha noi|hn)\b|hà\s*nội/i;

const jobRoutePattern =
  /(?:^|\/)(?:jobs?|positions?|openings?|vacancies|roles?)\/[^/?#]+/i;

const employerCareerPathPattern =
  /(?:^|\/)(?:careers?|jobs?|openings?|positions?|vacancies|tuyen-dung|co-hoi-nghe-nghiep)(?:\/|$)/i;

const careerTextPattern =
  /\b(?:careers?|career opportunities|current openings|open positions|join our team|work with us)\b|(?:tuyen dung|co hoi nghe nghiep|gia nhap doi ngu)/i;

const companyEvidencePattern =
  /\b(?:software|technology|tech|saas|fintech|cybersecurity|digital|product)\s+(?:company|company's|firm|provider|platform|business|solutions?)\b|\b(?:software development|technology company|technology solutions|fintech company|saas company|cybersecurity company|official website|about our company)\b|(?:cong ty|doanh nghiep|nen tang cong nghe|giai phap phan mem)/i;

const newsHostPattern =
  /(?:^|\.)(?:vnexpress\.net|vietnamnet\.vn|baomoi\.com|znews\.vn|dantri\.com\.vn|tuoitre\.vn|thanhnien\.vn|laodong\.vn|tienphong\.vn|kenh14\.vn|anninhthudo\.vn|baochinhphu\.vn|msn\.com)$/i;

const forumHostPattern =
  /(?:^|\.)(?:news\.ycombinator\.com|reddit\.com|stackexchange\.com|stackoverflow\.com|quora\.com|voz\.vn|tinhte\.vn)$/i;

const encyclopediaHostPattern =
  /(?:^|\.)(?:wikipedia\.org|wikimedia\.org|britannica\.com)$/i;

const directoryHostPattern =
  /(?:^|\.)(?:goodfirms\.co|clutch\.co|designrush\.com|sortlist\.com|crunchbase\.com)$/i;

const recruitmentPlatformHostPattern =
  /(?:^|\.)(?:linkedin\.com|topcv\.vn|itviec\.com|indeed\.com|glassdoor\.[a-z.]+|joboko\.com|vietnamworks\.com|viecoi\.vn|levels\.fyi|ziprecruiter\.com|dice\.com|jobsgo\.vn|remoteok\.com|simplify\.jobs|jobfound\.org|haystackapp\.io|aupply\.com|onlyfrontendjobs\.com|crossover\.com|usemultiplier\.com|hirevietdev\.com|careersat\.tech|hirebase\.org|jobagent\.sh|123job\.vn|4dayweek\.io|jobgether\.com|jooble\.org|talent\.com|careerjet\.com|careerviet\.vn|bebee\.com|efinancialcareers\.com|iagora\.com|vn\.trabajo\.org|vietnamdevs\.com|monster\.com|jobstreet\.[a-z.]+)$/i;

const jobListingTitlePattern =
  /\b(?:\d[\d,.]*\+?\s+.{0,90}\bjobs?[,\s]+(?:in|for|near|available|employment)|jobs?[,\s]+(?:in|for|near|available|employment)|job listings?|job search results?|jobs?\s+\(\d+\s+open\)|jobs? from multiple employers|browse thousands of jobs)\b|(?:\b\d+\s+viec lam\b|\btuyen dung\s+\d+\s+viec lam\b)/i;

function isJobListingPage(
  url: URL,
  title: string,
  isRecruitmentPlatform: boolean,
): boolean {
  const rawPath = decodedPath(url).toLowerCase();
  const hasExplicitListingRoute = (
    /(?:^|\/)(?:jobs?\/(?:search|results|collections)|search\/jobs?)(?:\/|$)/i.test(rawPath) ||
    /(?:^|\/)(?:tim-viec(?:-lam)?)(?:\/|-|$)/i.test(rawPath) ||
    /(?:^|\/)q-[^/]+(?:jobs?|viec-lam)\.html$/i.test(rawPath) ||
    /(?:^|\/)job\/.*-jobs?-srch_/i.test(rawPath) ||
    /(?:^|\/)jobs\/[^/]+-jobs(?:\/|-|$)/i.test(rawPath)
  );
  if (hasExplicitListingRoute) return true;
  if (!isRecruitmentPlatform) return false;
  return (
    /(?:^|\/)(?:jobs?|it-jobs|careers?|tuyen-dung|viec-lam)\/?$/i.test(rawPath) ||
    (/(?:^|\.)itviec\.com$/i.test(url.hostname) &&
      /(?:^|\/)(?:it-jobs|viec-lam-it)(?:\/|$)/i.test(rawPath) &&
      /\bjobs?\s+in\b|viec lam it chat nhat/i.test(title)) ||
    (/(?:^|\.)vietnamworks\.com$/i.test(url.hostname) &&
      /-kv(?:\.html)?$/i.test(rawPath)) ||
    jobListingTitlePattern.test(title)
  );
}

function isJobBoardPostingRoute(url: URL, path: string): boolean {
  const host = url.hostname.toLowerCase();
  const rawPath = decodedPath(url).toLowerCase();
  if (host.endsWith("linkedin.com")) {
    return /(?:^|\/)jobs\/view\/[^/]+(?:\/|$)/i.test(rawPath);
  }
  if (host.endsWith("indeed.com")) {
    return (
      /(?:^|\/)viewjob\/?$/.test(rawPath) &&
      url.searchParams.has("jk")
    );
  }
  if (host.includes("glassdoor.")) {
    return /(?:^|\/)job-listing\/[^/]+/i.test(rawPath);
  }
  if (host.endsWith("topcv.vn")) {
    return /(?:^|\/)viec-lam(?:\/[^/]+\/|-[^/]+\/)\d+\.html$/i.test(
      rawPath,
    );
  }
  if (host.endsWith("itviec.com")) {
    return /(?:^|\/)(?:it-jobs|viec-lam-it)\/[^/]+(?:-at-[^/]+|-\d+)\/?$/i.test(rawPath);
  }
  if (host.endsWith("joboko.com")) {
    return /(?:^|\/)viec-lam-[^/]*xvi\d+/i.test(rawPath);
  }
  if (host.endsWith("vietnamworks.com")) {
    return /--\d+-jv(?:\.html)?$/i.test(rawPath);
  }
  if (host.endsWith("viecoi.vn")) {
    return /(?:^|\/)viec-lam\/[^/]+(?:\/|-)[0-9]+(?:\.html)?$/i.test(rawPath);
  }
  return jobRoutePattern.test(path);
}

const atsHostPatterns = [
  /(?:^|\.)greenhouse\.io$/i,
  /(?:^|\.)lever\.co$/i,
  /(?:^|\.)myworkdayjobs\.com$/i,
  /(?:^|\.)ashbyhq\.com$/i,
  /(?:^|\.)smartrecruiters\.com$/i,
  /(?:^|\.)workable\.com$/i,
  /(?:^|\.)teamtailor\.com$/i,
];

function decodeCommonEntities(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#x27;|&#39;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (entity, digits: string) => {
      const codePoint = Number(digits);
      return Number.isInteger(codePoint) && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : entity;
    })
    .replace(/&#x([0-9a-f]+);/gi, (entity, digits: string) => {
      const codePoint = Number.parseInt(digits, 16);
      return Number.isInteger(codePoint) && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : entity;
    });
}

function normalizeText(value: string | undefined): string {
  return decodeCommonEntities(value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function decodedPath(url: URL): string {
  try {
    return decodeURIComponent(url.pathname);
  } catch {
    return url.pathname;
  }
}

function canonicalResultUrl(url: URL): string {
  const canonical = new URL(url);
  canonical.hash = "";
  for (const key of [...canonical.searchParams.keys()]) {
    if (
      key.toLowerCase().startsWith("utm_") ||
      key.toLowerCase() === "fbclid" ||
      key.toLowerCase() === "gclid"
    ) {
      canonical.searchParams.delete(key);
    }
  }
  return canonical.toString();
}

function fieldEvidence(
  item: SearchResultItem,
  queryId: string,
  field: SearchResultEvidence["field"],
  signal: string,
): SearchResultEvidence | undefined {
  const value =
    field === "url"
      ? item.url
      : field === "title"
        ? item.title
        : item.snippet;
  return value === undefined || value.length === 0
    ? undefined
    : { field, value, signal, sourceUrl: item.url, queryId };
}

function addPresentEvidence(
  evidence: SearchResultEvidence[],
  item: SearchResultItem,
  queryId: string,
  signal: string,
  fields: readonly SearchResultEvidence["field"][] = ["url", "title", "snippet"],
): void {
  for (const field of fields) {
    const entry = fieldEvidence(item, queryId, field, signal);
    if (entry !== undefined) evidence.push(entry);
  }
}

function addMatchingEvidence(
  evidence: SearchResultEvidence[],
  item: SearchResultItem,
  queryId: string,
  signal: string,
  pattern: RegExp,
): void {
  for (const field of ["url", "title", "snippet"] as const) {
    const entry = fieldEvidence(item, queryId, field, signal);
    if (entry !== undefined && pattern.test(normalizeText(entry.value))) {
      evidence.push(entry);
    }
  }
}

function isCompanySpecificAts(url: URL, path: string): boolean {
  const segments = path.split("/").filter(Boolean);
  const hostname = url.hostname.toLowerCase();
  if (
    /^ats\.[a-z0-9.-]+$/i.test(hostname) &&
    /(?:^|\/)(?:careers?|jobs?)\/[^/]+\/jobs?\/[^/]+/i.test(path)
  ) {
    return true;
  }
  if (!atsHostPatterns.some((pattern) => pattern.test(hostname))) return false;
  if (/greenhouse\.io$/i.test(hostname)) {
    return /\/[^/]+\/jobs?\/[^/]+/i.test(path);
  }
  if (/lever\.co$/i.test(hostname)) return segments.length >= 2;
  if (/myworkdayjobs\.com$/i.test(hostname)) {
    return segments.length >= 3 && /\/job\//i.test(path);
  }
  return segments.length >= 2;
}

function classifySearchResult(
  item: SearchResultItem,
  queryId: string,
  profile: PersonalSearchProfile,
): { category: SearchResultCategory; evidence: SearchResultEvidence[] } {
  let url: URL;
  try {
    url = new URL(item.url);
  } catch {
    return { category: "unknown", evidence: [] };
  }
  const path = normalizeText(decodedPath(url));
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const title = normalizeText(item.title);
  const snippet = normalizeText(item.snippet);
  const allText = `${title} ${snippet}`;
  const evidence: SearchResultEvidence[] = [];

  if (isCompanySpecificAts(url, path)) {
    addMatchingEvidence(
      evidence,
      item,
      queryId,
      "company-specific ATS host and posting route",
      /(?:greenhouse\.io|lever\.co|myworkdayjobs\.com|ashbyhq\.com|smartrecruiters\.com|workable\.com|teamtailor\.com)|(?:jobs?|positions?|openings?)\/[^/?#]+/i,
    );
    return { category: "companySpecificATS", evidence };
  }
  const isRecruitmentPlatform = recruitmentPlatformHostPattern.test(host);
  if (isJobListingPage(url, title, isRecruitmentPlatform)) {
    addPresentEvidence(
      evidence,
      item,
      queryId,
      "URL or title identifies a job listing page.",
    );
    return { category: "jobListing", evidence };
  }
  if (isRecruitmentPlatform && isJobBoardPostingRoute(url, path)) {
    addPresentEvidence(
      evidence,
      item,
      queryId,
      "Recruitment platform has an individual posting route.",
    );
    return { category: "jobBoardPosting", evidence };
  }
  if (
    forumHostPattern.test(host) ||
    /(?:^|\/)(?:forum|forums|thread|threads|discussion|discussions|community)(?:\/|$)/i.test(path) ||
    /\b(?:ask hn|who is hiring|who wants to be hired|freelancer\?|seeking freelancer)\b/i.test(
      allText,
    )
  ) {
    addMatchingEvidence(
      evidence,
      item,
      queryId,
      "forum host, route, or thread title",
      /(?:ycombinator|reddit|stackexchange|stackoverflow|quora|voz\.vn|tinhte\.vn|forum|thread|discussion|ask hn|hiring)/i,
    );
    return { category: "forum", evidence };
  }
  if (
    encyclopediaHostPattern.test(host) ||
    /(?:^|\/)wiki(?:pedia)?(?:\/|$)/i.test(path) ||
    /\bwikipedia\b|\bencyclopedia\b/i.test(allText)
  ) {
    addMatchingEvidence(
      evidence,
      item,
      queryId,
      "encyclopedia domain, route, or title",
      /wikipedia|wikimedia|britannica|encyclopedia|\/wiki/i,
    );
    return { category: "encyclopedia", evidence };
  }
  if (
    directoryHostPattern.test(host) ||
    /(?:^|\/)(?:directory|directories|vendors|providers)(?:\/|$)/i.test(path) ||
    /\b(?:top\s+\d+\s+)?(?:software|technology|it)\s+(?:development\s+)?(?:companies|firms|agencies)\b/i.test(
      allText,
    ) ||
    /\b\d+\s+(?:software\s+)?(?:firms|companies)\b/i.test(allText)
  ) {
    addMatchingEvidence(
      evidence,
      item,
      queryId,
      "company directory host, route, or listicle evidence",
      /goodfirms|clutch|designrush|sortlist|crunchbase|directory|directories|companies|firms|vendors/i,
    );
    return { category: "directory", evidence };
  }
  if (
    newsHostPattern.test(host) ||
    /(?:^|\/)(?:news|articles?|blog|press|stories)(?:\/|$)/i.test(path) ||
    /\b(?:news article|latest news|press release|industry report|market report)\b/i.test(
      allText,
    ) ||
    irrelevantTitlePattern.test(allText)
  ) {
    addMatchingEvidence(
      evidence,
      item,
      queryId,
      "news or editorial domain, route, or article language",
      /news|article|blog|press|story|report|salary|market|tutorial|interview/i,
    );
    return { category: "newsArticle", evidence };
  }
  const isSpecificJobRoute =
    jobRoutePattern.test(path) ||
    /(?:^|\/)(?:tuyen-dung|job-details?)[-_][^/]+/i.test(path);
  const hasTargetRole = targetRoleEvidence(allText, profile);
  const hasSenioritySignal = seniorityPattern.test(allText);
  const hasRecruitmentSignal = recruitmentPattern.test(allText);
  if (isRecruitmentPlatform) {
    if (employerCareerPathPattern.test(path) || careerTextPattern.test(title)) {
      addPresentEvidence(evidence, item, queryId, "Recruitment platform listing or career index.");
      return { category: "jobListing", evidence };
    }
    return { category: "unknown", evidence };
  }
  if (
    isSpecificJobRoute ||
    (hasTargetRole && hasSenioritySignal && hasRecruitmentSignal)
  ) {
    addMatchingEvidence(
      evidence,
      item,
      queryId,
      "URL contains a specific job route",
      /(?:^|\/)(?:jobs?|positions?|openings?|vacancies|roles?)\/[^/?#]+/i,
    );
    return { category: "jobDetail", evidence };
  }
  if (
    employerCareerPathPattern.test(path) ||
    /\bcareers?\./i.test(host) ||
    careerTextPattern.test(allText)
  ) {
    addMatchingEvidence(
      evidence,
      item,
      queryId,
      "career-page hostname, route, or recruitment title",
      /careers?|jobs?|openings?|positions?|vacancies|tuyen-dung|join our team|work with us|co-hoi-nghe-nghiep/i,
    );
    return { category: "careerPage", evidence };
  }
  if (
    companyEvidencePattern.test(allText) &&
    (url.pathname === "/" ||
      /(?:^|\/)(?:about|company|who-we-are|gioi-thieu)(?:\/|$)/i.test(path))
  ) {
    addMatchingEvidence(
      evidence,
      item,
      queryId,
      "company-sector evidence on a company home or about page",
      /software|technology|tech|saas|fintech|cybersecurity|digital|product|company|firm|provider|platform|công ty|doanh nghiệp/i,
    );
    return { category: "employerWebsite", evidence };
  }

  return { category: "unknown", evidence };
}

function isDenylisted(url: URL, profile: PersonalSearchProfile): boolean {
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  return profile.domainDenylist.some(
    (domain) =>
      hostname === domain.toLowerCase() ||
      hostname.endsWith(`.${domain.toLowerCase()}`),
  );
}

function rejectionForCategory(
  category: SearchResultCategory,
): SearchResultRejectionReason | undefined {
  switch (category) {
    case "jobListing":
      return "jobListing";
    case "jobAggregator":
      return "jobListing";
    case "newsArticle":
      return "newsArticle";
    case "forum":
      return "forum";
    case "encyclopedia":
      return "encyclopedia";
    case "directory":
      return "directory";
    default:
      return undefined;
  }
}

function technologyWords(value: string): string {
  return normalizeText(value)
    .replace(/[.#/+_-]+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function containsTechnology(text: string, technology: string): boolean {
  return ` ${technologyWords(text)} `.includes(
    ` ${technologyWords(technology)} `,
  );
}

function targetRoleEvidence(text: string, profile: PersonalSearchProfile): boolean {
  const normalized = normalizeText(text);
  return (
    /\b(?:back[- ]?end|software (?:engineer|engineering|developer)|full[- ]?stack)\b/i.test(
      normalized,
    ) ||
    profile.roles.some((role) => normalized.includes(normalizeText(role))) ||
    profile.preferredTechnologies.some(
      (technology) =>
        containsTechnology(normalized, technology) &&
        /\b(?:developer|engineer)\b/i.test(normalized),
    )
  );
}

function seniorityScore(text: string): number {
  if (/\b(?:intern(?:ship)?|thuc tap sinh)\b/i.test(text)) return 40;
  if (/\b(?:fresher|entry[- ]level|new graduate|graduate program|moi ra truong)\b/i.test(text)) {
    return 35;
  }
  if (/\bjunior\b/i.test(text)) return 18;
  return 0;
}

function candidatePriority(
  category: SearchResultCategory,
  item: SearchResultItem,
  profile: PersonalSearchProfile,
): number {
  const title = normalizeText(item.title);
  const snippet = normalizeText(item.snippet);
  const text = `${title} ${snippet}`;
  // Source type is not a measure of relevance. Prefer a direct employer
  // only when selecting the representative of a likely duplicate group.
  let score =
    category === "jobDetail" ||
    category === "companySpecificATS" ||
    category === "jobBoardPosting"
      ? 60
      : category === "careerPage"
        ? 45
        : category === "employerWebsite"
          ? 35
          : 0;
  // A backend title is stronger than merely mentioning backend work in a snippet.
  if (backendRolePattern.test(title)) score += 35;
  else if (targetRoleEvidence(text, profile)) score += 25;
  score += seniorityScore(text);
  if (hanoiEvidencePattern.test(text) || hanoiEvidencePattern.test(item.url)) {
    score += 25;
  }
  if (
    profile.preferredTechnologies.some((technology) =>
      containsTechnology(text, technology),
    )
  ) {
    score += 10;
  }
  return score;
}

export function jobSourcePreference(category: SearchResultCategory): number {
  if (category === "jobDetail") return 3;
  if (category === "companySpecificATS") return 2;
  if (category === "jobBoardPosting") return 1;
  return 0;
}

function hasExplicitCareerPageEvidence(item: SearchResultItem): boolean {
  let url: URL;
  try {
    url = new URL(item.url);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  const path = normalizeText(decodedPath(url));
  return (
    /\bcareers?\./i.test(host) ||
    /(?:^|\/)(?:careers?|openings?|positions?|vacancies|tuyen-dung|co-hoi-nghe-nghiep)(?:\/|$)/i.test(
      path,
    ) ||
    careerTextPattern.test(
      `${normalizeText(item.title)} ${normalizeText(item.snippet)}`,
    )
  );
}

export function assessSearchResult(
  item: SearchResultItem,
  strategy: DiscoveryStrategy,
  profile: PersonalSearchProfile,
  queryId: string,
): SearchResultAssessment {
  let url: URL;
  try {
    url = new URL(item.url);
  } catch {
    return {
      category: "unknown",
      eligibility: "rejected",
      target: "reject",
      priorityScore: 0,
      evidence: [{
        field: "url",
        value: item.url,
        signal: "URL could not be parsed as an absolute destination.",
        sourceUrl: item.url,
        queryId,
      }],
      rejectionReason: "invalidUrl",
    };
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username.length > 0 ||
    url.password.length > 0
  ) {
    return {
      category: "unknown",
      eligibility: "rejected",
      target: "reject",
      priorityScore: 0,
      evidence: [{
        field: "url",
        value: item.url,
        signal: "Only HTTP(S) URLs without credentials are eligible.",
        sourceUrl: item.url,
        queryId,
      }],
      rejectionReason: "invalidUrl",
    };
  }

  const { category, evidence } = classifySearchResult(item, queryId, profile);
  const reject = (reason: SearchResultRejectionReason): SearchResultAssessment => {
    addPresentEvidence(
      evidence,
      item,
      queryId,
      `Rejection evidence considered for ${reason}.`,
    );
    return {
      category,
      eligibility: "rejected",
      target: "reject",
      priorityScore: 0,
      evidence,
      rejectionReason: reason,
    };
  };
  if (isDenylisted(url, profile)) return reject("domainDenylist");

  const title = normalizeText(item.title);
  const snippet = normalizeText(item.snippet);
  const path = normalizeText(decodedPath(url));
  const titleAndPath = `${title} ${path}`;
  const allText = `${title} ${snippet} ${path}`;

  const categoryRejection = rejectionForCategory(category);
  if (categoryRejection !== undefined) return reject(categoryRejection);
  if (developerServicePattern.test(`${title}\n${snippet}`)) {
    return reject("developerHiringService");
  }
  if (
    category === "newsArticle" ||
    (category !== "jobBoardPosting" && irrelevantTitlePattern.test(titleAndPath))
  ) {
    return reject("irrelevantArticle");
  }

  const isJobSearch = strategy === "jobDiscovery";
  const isDirectJob =
    category === "jobDetail" ||
    category === "companySpecificATS" ||
    category === "jobBoardPosting";
  if (
    (isJobSearch || isDirectJob) &&
    (seniorRolePattern.test(titleAndPath) ||
      seniorRequirementPattern.test(`${title}\n${snippet}`))
  ) {
    return reject("seniorityMismatch");
  }
  if (isJobSearch || isDirectJob) {
    if (unrelatedRolePattern.test(title) && !targetRoleEvidence(title, profile)) {
      return reject("unrelatedRole");
    }
    // Discovery only needs a visible keyword hint, not a verified workplace.
    // Location and remote-only checks belong to post-extraction verification.
    // Query text alone is not evidence about this particular result.
    const hasHanoiKeyword = containsHanoiAlias(title) || containsHanoiAlias(snippet);
    if (!hasHanoiKeyword) {
      return {
        category,
        eligibility: "review",
        target: "review",
        priorityScore: candidatePriority(category, item, profile),
        evidence,
        reviewReason: "The result does not mention Hanoi in its title or snippet.",
      };
    }
    for (const field of ["title", "snippet"] as const) {
      const entry = fieldEvidence(
        item,
        queryId,
        field,
        "Hanoi keyword match; job location is not yet verified.",
      );
      if (entry !== undefined && containsHanoiAlias(normalizeText(entry.value))) {
        evidence.push(entry);
      }
    }
  }

  if (isJobSearch || isDirectJob) {
    if (
      isDirectJob &&
      targetRoleEvidence(`${title} ${snippet}`, profile) &&
      (category === "jobBoardPosting" ||
        jobRoutePattern.test(normalizeText(decodedPath(url))) ||
        seniorityPattern.test(allText) ||
        recruitmentPattern.test(`${title} ${snippet}`))
    ) {
      addMatchingEvidence(
        evidence,
        item,
        queryId,
        "target role and recruitment evidence",
        /back[- ]?end|software (?:engineer|engineering|developer)|full[- ]?stack|intern|fresher|junior|entry[- ]level|hiring|job opening|apply now|tuyển dụng|thực tập sinh|mới ra trường/i,
      );
      return {
        category,
        eligibility: "eligible",
        target: "job",
        priorityScore: candidatePriority(category, item, profile),
        evidence,
      };
    }
    if (category === "unknown" || category === "careerPage" || category === "employerWebsite") {
      return {
        category,
        eligibility: "review",
        target: "review",
        priorityScore: candidatePriority(category, item, profile),
        evidence,
        reviewReason: "No positive evidence of a specific target job posting.",
      };
    }
    return {
      category,
      eligibility: "review",
      target: "review",
      priorityScore: candidatePriority(category, item, profile),
      evidence,
      reviewReason: "The result has a job-like route but lacks target-role or recruitment evidence.",
    };
  }

  if (
    category === "employerWebsite" ||
    (category === "careerPage" && hasExplicitCareerPageEvidence(item))
  ) {
    return {
      category,
      eligibility: "eligible",
      target: "employer",
      priorityScore: candidatePriority(category, item, profile),
      evidence,
    };
  }
  return {
    category,
    eligibility: "review",
    target: "review",
    priorityScore: candidatePriority(category, item, profile),
    evidence,
    reviewReason: "Company or career-page evidence is insufficient.",
  };
}

export function filterSearchResult(
  item: SearchResultItem,
  profile: PersonalSearchProfile,
): SearchResultRejectionReason | undefined {
  const assessment = assessSearchResult(item, "jobDiscovery", profile, "unknown");
  return assessment.eligibility === "rejected"
    ? assessment.rejectionReason
    : undefined;
}

export function filterEmployerSearchResult(
  item: SearchResultItem,
  profile: PersonalSearchProfile,
): SearchResultRejectionReason | undefined {
  const assessment = assessSearchResult(
    item,
    "employerDiscovery",
    profile,
    "unknown",
  );
  return assessment.eligibility === "rejected"
    ? assessment.rejectionReason
    : undefined;
}

export function isSpecificJobPostingResult(
  item: SearchResultItem,
  profile: PersonalSearchProfile,
): boolean {
  const assessment = assessSearchResult(
    item,
    "employerDiscovery",
    profile,
    "unknown",
  );
  return assessment.eligibility === "eligible" && assessment.target === "job";
}

export function searchResultRejectionKey(urlText: string): string {
  try {
    const url = new URL(urlText);
    return canonicalResultUrl(url);
  } catch {
    return urlText;
  }
}
