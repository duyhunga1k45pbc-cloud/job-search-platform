import type {
  Evidence,
  RoleClassification,
  SeniorityClassification,
} from "../domain/models.js";

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function containsPhrase(text: string, phrase: string): boolean {
  const normalizedText = ` ${normalizeText(text)} `;
  const normalizedPhrase = ` ${normalizeText(phrase)} `;
  return normalizedText.includes(normalizedPhrase);
}

const softwareRoleTerms = [
  "software engineer",
  "software engineering",
  "software developer",
  "software development",
  "backend engineer",
  "backend developer",
  "back end engineer",
  "back end developer",
  "frontend engineer",
  "frontend developer",
  "front end engineer",
  "front end developer",
  "full stack engineer",
  "full stack developer",
  "web developer",
  "mobile developer",
  "application developer",
  "ky su phan mem",
  "lap trinh vien",
];

const unrelatedRoleTerms = [
  "accountant",
  "accounting",
  "sales representative",
  "marketing manager",
  "recruiter",
  "graphic designer",
  "product manager",
  "nhan vien kinh doanh",
  "ke toan",
];

export function classifySoftwareEngineeringRole(
  title: Evidence<string>,
  description: Evidence<string>,
): RoleClassification {
  const titleText = title.status === "observed" ? title.value : "";
  const descriptionText =
    description.status === "observed" ? description.value : "";
  const combinedText = `${titleText} ${descriptionText}`;

  const matchingTerm = softwareRoleTerms.find((term) =>
    containsPhrase(combinedText, term),
  );
  if (matchingTerm !== undefined) {
    return {
      outcome: "supported",
      reason: `Matched software engineering term: "${matchingTerm}".`,
    };
  }

  const unrelatedTerm = unrelatedRoleTerms.find((term) =>
    containsPhrase(titleText, term),
  );
  if (unrelatedTerm !== undefined) {
    return {
      outcome: "notSupported",
      reason: `The observed title indicates an unrelated role: "${unrelatedTerm}".`,
    };
  }

  return {
    outcome: "insufficientEvidence",
    reason:
      title.status === "unknown" && description.status === "unknown"
        ? "No usable role title or description was observed."
        : "No decisive software engineering or unrelated-role evidence was found.",
  };
}

const seniorityTerms = {
  intern: ["intern", "internship", "thuc tap sinh", "thuc tap"],
  fresher: [
    "fresher",
    "entry level",
    "new grad",
    "new graduate",
    "fresh graduate",
    "moi ra truong",
    "moi tot nghiep",
  ],
  junior: ["junior"],
} as const;

const otherSeniorityTerms = ["senior", "lead", "staff", "principal"];

export function classifySeniority(
  title: Evidence<string>,
  description: Evidence<string>,
  experienceRequirement: Evidence<string>,
): SeniorityClassification {
  const text = [
    title,
    description,
    experienceRequirement,
  ]
    .filter((evidence) => evidence.status === "observed")
    .map((evidence) => (evidence.status === "observed" ? evidence.value : ""))
    .join(" ");

  const matchingGroups = (
    Object.entries(seniorityTerms) as Array<
      [keyof typeof seniorityTerms, readonly string[]]
    >
  ).filter(([, terms]) => terms.some((term) => containsPhrase(text, term)));

  if (matchingGroups.length > 1) {
    return {
      outcome: "unknown",
      reason: "Conflicting target seniority evidence was observed.",
    };
  }
  if (matchingGroups.length === 1) {
    const [outcome, terms] = matchingGroups[0]!;
    const matchedTerm = terms.find((term) => containsPhrase(text, term))!;
    return {
      outcome,
      reason: `Matched seniority term: "${matchedTerm}".`,
    };
  }

  const otherTerm = otherSeniorityTerms.find((term) =>
    containsPhrase(text, term),
  );
  if (otherTerm !== undefined) {
    return {
      outcome: "other",
      reason: `Observed a non-target seniority term: "${otherTerm}".`,
    };
  }

  return {
    outcome: "unknown",
    reason: "No decisive seniority evidence was observed.",
  };
}
