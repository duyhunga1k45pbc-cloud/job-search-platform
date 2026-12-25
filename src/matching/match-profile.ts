import type {
  Evidence,
  JobLead,
  PersonalSearchProfile,
} from "../domain/models.js";
import { verifyHanoiLocation } from "../domain/hanoi-location.js";

export type MatchOutcome = "matched" | "notMatched" | "unknown";

export interface MatchFactor {
  outcome: MatchOutcome;
  points: number;
  evidence: string;
}

export interface ProfileJobMatch {
  profileId: string;
  leadId: string;
  score: number;
  maximumScore: 105;
  factors: {
    role: MatchFactor;
    seniority: MatchFactor;
    location: MatchFactor;
    technology: MatchFactor & {
      preferredMatches: string[];
      lowerPriorityMatches: string[];
    };
  };
}

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[.#/+_-]+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function containsTerm(text: string, term: string): boolean {
  const normalizedText = ` ${normalize(text)} `;
  const normalizedTerm = ` ${normalize(term)} `;
  return normalizedText.includes(normalizedTerm);
}

function observedValues(...fields: Evidence<string>[]): string[] {
  return fields
    .filter(
      (field): field is Extract<Evidence<string>, { status: "observed" }> =>
        field.status === "observed",
    )
    .map((field) => field.value);
}

function roleTerms(role: string): string[] {
  const normalized = normalize(role);
  if (normalized.includes("backend")) {
    return [
      role,
      "backend engineer",
      "back end developer",
      "back end engineer",
      "lập trình viên backend",
      "kỹ sư backend",
    ];
  }
  if (normalized.includes("full stack")) {
    return [
      role,
      "full stack engineer",
      "fullstack developer",
      "fullstack engineer",
      "lập trình viên full stack",
    ];
  }
  if (normalized.includes("software engineer")) {
    return [
      role,
      "software developer",
      "software engineering",
      "kỹ sư phần mềm",
      "lập trình viên phần mềm",
    ];
  }
  return [role];
}

function matchRole(
  profile: PersonalSearchProfile,
  title: Evidence<string>,
  description: Evidence<string>,
): { factor: MatchFactor; isFullStack: boolean } {
  const values = observedValues(title, description);
  if (values.length === 0) {
    return {
      factor: {
        outcome: "unknown",
        points: 0,
        evidence: "Role title and description are unknown.",
      },
      isFullStack: false,
    };
  }
  for (const [index, role] of profile.roles.entries()) {
    const matchedTerm = roleTerms(role).find((term) =>
      values.some((value) => containsTerm(value, term)),
    );
    if (matchedTerm !== undefined) {
      const points = Math.max(10, 40 - index * 10);
      return {
        factor: {
          outcome: "matched",
          points,
          evidence: `Matched target role "${role}" using "${matchedTerm}".`,
        },
        isFullStack: normalize(role).includes("full stack"),
      };
    }
  }
  if (title.status !== "observed") {
    return {
      factor: {
        outcome: "unknown",
        points: 0,
        evidence: "No role could be established from the observed description alone.",
      },
      isFullStack: false,
    };
  }
  return {
    factor: {
      outcome: "notMatched",
      points: 0,
      evidence: "Observed title and description do not mention a target role.",
    },
    isFullStack: false,
  };
}

function matchSeniority(
  profile: PersonalSearchProfile,
  lead: JobLead,
): MatchFactor {
  const outcome = lead.seniorityClassification.outcome;
  if (outcome === "unknown") {
    return {
      outcome: "unknown",
      points: 0,
      evidence: lead.seniorityClassification.reason,
    };
  }
  if (outcome === "other") {
    return {
      outcome: "notMatched",
      points: 0,
      evidence: lead.seniorityClassification.reason,
    };
  }
  if (!profile.seniorities.includes(outcome)) {
    return {
      outcome: "notMatched",
      points: 0,
      evidence: `Observed seniority "${outcome}" is not selected by this profile.`,
    };
  }
  return {
    outcome: "matched",
    points: 25,
    evidence: `Matched target seniority "${outcome}". ${lead.seniorityClassification.reason}`,
  };
}

function matchLocation(
  evidence: Evidence<string>,
  description: Evidence<string>,
): MatchFactor {
  const verification = verifyHanoiLocation(evidence, description);
  if (verification.status === "unknown") {
    return {
      outcome: "unknown",
      points: 0,
      evidence: verification.reason,
    };
  }
  if (verification.status === "confirmedHanoi") {
    return {
      outcome: "matched",
      points: 15,
      evidence: verification.reason,
    };
  }
  return {
    outcome: "notMatched",
    points: 0,
    evidence: verification.reason,
  };
}

function matchTechnology(
  profile: PersonalSearchProfile,
  title: Evidence<string>,
  description: Evidence<string>,
  isFullStack: boolean,
): ProfileJobMatch["factors"]["technology"] {
  const values = observedValues(title, description);
  if (values.length === 0) {
    return {
      outcome: "unknown",
      points: 0,
      evidence: "Technology evidence is unknown.",
      preferredMatches: [],
      lowerPriorityMatches: [],
    };
  }
  const includes = (technology: string): boolean =>
    values.some((value) => {
      if (normalize(technology) === "c") {
        return /(?:^|[^a-z0-9])c\s*#(?:$|[^a-z0-9])|\bc sharp\b/i.test(value);
      }
      return containsTerm(value, technology);
    });
  const preferredMatches = profile.preferredTechnologies.filter(includes);
  const lowerPriorityMatches =
    profile.lowerPriorityTechnologies.filter(includes);
  if (preferredMatches.length > 0) {
    const backendStack = isFullStack && preferredMatches.some((technology) =>
      ["python", "go", "golang", "node js"].includes(normalize(technology)),
    );
    return {
      outcome: "matched",
      points: backendStack ? 25 : 20,
      evidence: backendStack
        ? `Matched preferred backend-stack technology: ${preferredMatches.join(", ")}.`
        : `Matched preferred technology: ${preferredMatches.join(", ")}.`,
      preferredMatches,
      lowerPriorityMatches,
    };
  }
  if (lowerPriorityMatches.length > 0) {
    return {
      outcome: "matched",
      points: 6,
      evidence: `Matched lower-priority technology without excluding the job: ${lowerPriorityMatches.join(", ")}.`,
      preferredMatches,
      lowerPriorityMatches,
    };
  }
  return {
    outcome: "unknown",
    points: 0,
    evidence: "No configured technology was observed; absence is not treated as a negative match.",
    preferredMatches,
    lowerPriorityMatches,
  };
}

export function matchProfileAgainstJob(
  profile: PersonalSearchProfile,
  lead: JobLead,
): ProfileJobMatch {
  const role = matchRole(profile, lead.title, lead.description);
  const seniority = matchSeniority(profile, lead);
  const location = matchLocation(lead.location, lead.description);
  const technology = matchTechnology(
    profile,
    lead.title,
    lead.description,
    role.isFullStack,
  );
  return {
    profileId: profile.id,
    leadId: lead.id,
    score:
      role.factor.points +
      seniority.points +
      location.points +
      technology.points,
    maximumScore: 105,
    factors: {
      role: role.factor,
      seniority,
      location,
      technology,
    },
  };
}
