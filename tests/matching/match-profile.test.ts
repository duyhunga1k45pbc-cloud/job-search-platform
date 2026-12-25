import { describe, expect, it } from "vitest";
import type {
  Evidence,
  JobLead,
  PersonalSearchProfile,
} from "../../src/domain/models.js";
import { DEFAULT_PERSONAL_SEARCH_PROFILE } from "../../src/domain/search-profile.js";
import { matchProfileAgainstJob } from "../../src/matching/match-profile.js";

function observed(value: string): Evidence<string> {
  return {
    status: "observed",
    value,
    provenance: {
      sourceUrl: "https://jobs.example.test/1",
      observedAt: "2026-12-17T00:00:00.000Z",
      extractionMethod: "html",
      fieldPath: "test",
    },
  };
}

function unknown(reason: string): Evidence<string> {
  return { status: "unknown", reason };
}

function job(
  fields: Partial<JobLead> = {},
): JobLead {
  return {
    id: "lead-1",
    sourceUrl: "https://jobs.example.test/1",
    observedAt: "2026-12-17T00:00:00.000Z",
    title: unknown("Title missing."),
    employer: unknown("Employer missing."),
    description: unknown("Description missing."),
    location: unknown("Location missing."),
    employmentType: unknown("Type missing."),
    experienceRequirement: unknown("Experience missing."),
    postedAt: unknown("Posted date missing."),
    applicationDeadline: unknown("Deadline missing."),
    publicationStatus: { status: "unknown", reason: "Publication unknown." },
    availability: { status: "unknown", reason: "Availability unknown." },
    roleClassification: {
      outcome: "insufficientEvidence",
      reason: "No role evidence.",
    },
    seniorityClassification: { outcome: "unknown", reason: "No seniority evidence." },
    ...fields,
  };
}

describe("transparent profile matching", () => {
  it("rewards backend roles and preferred technologies, independent of availability", () => {
    const backendJob = job({
      title: observed("Junior Backend Developer"),
      description: observed("Build services with Python, FastAPI, and Java."),
      location: observed("Hanoi, Vietnam"),
      seniorityClassification: { outcome: "junior", reason: "Title says junior." },
      availability: { status: "observed", value: "expired", provenance: {
        sourceUrl: "https://jobs.example.test/1",
        observedAt: "2026-12-17T00:00:00.000Z",
        extractionMethod: "html",
        fieldPath: "deadline",
      } },
    });
    const openJob = job({
      ...backendJob,
      availability: { status: "observed", value: "open", provenance: {
        sourceUrl: "https://jobs.example.test/1",
        observedAt: "2026-12-17T00:00:00.000Z",
        extractionMethod: "html",
        fieldPath: "status",
      } },
    });

    const match = matchProfileAgainstJob(DEFAULT_PERSONAL_SEARCH_PROFILE, backendJob);
    const openMatch = matchProfileAgainstJob(DEFAULT_PERSONAL_SEARCH_PROFILE, openJob);
    expect(match.score).toBe(100);
    expect(match.factors.role).toMatchObject({
      outcome: "matched",
      points: 40,
    });
    expect(match.factors.technology).toMatchObject({
      outcome: "matched",
      points: 20,
      preferredMatches: ["Python", "FastAPI"],
      lowerPriorityMatches: ["Java"],
    });
    expect(match.score).toBe(openMatch.score);
    expect(match).not.toHaveProperty("availability");
  });

  it("accepts full-stack roles and gives an extra backend-stack signal", () => {
    const fullStack = job({
      title: observed("Full-stack Developer"),
      description: observed("Build APIs with Go and user interfaces with React."),
      location: observed("Hà Nội"),
      seniorityClassification: { outcome: "intern", reason: "Intern title." },
    });

    const match = matchProfileAgainstJob(DEFAULT_PERSONAL_SEARCH_PROFILE, fullStack);
    expect(match.factors.role.outcome).toBe("matched");
    expect(match.factors.technology).toMatchObject({
      outcome: "matched",
      points: 25,
      preferredMatches: ["Go"],
    });
    expect(match.score).toBe(85);
  });

  it("keeps lower-priority languages as a positive, lower-weight signal", () => {
    const javaRole = job({
      title: observed("Fresher Software Engineer"),
      description: observed("Develop enterprise services using Java."),
      location: observed("Vietnam"),
      seniorityClassification: { outcome: "fresher", reason: "Fresher title." },
    });
    const match = matchProfileAgainstJob(DEFAULT_PERSONAL_SEARCH_PROFILE, javaRole);

    expect(match.factors.role.outcome).toBe("matched");
    expect(match.factors.technology).toMatchObject({
      outcome: "matched",
      points: 6,
      lowerPriorityMatches: ["Java"],
    });
    expect(match.score).toBe(61);
  });

  it("does not turn missing evidence into negative match factors", () => {
    const match = matchProfileAgainstJob(
      DEFAULT_PERSONAL_SEARCH_PROFILE,
      job(),
    );

    expect(match.score).toBe(0);
    expect(match.factors).toMatchObject({
      role: { outcome: "unknown" },
      seniority: { outcome: "unknown" },
      location: { outcome: "unknown" },
      technology: { outcome: "unknown" },
    });
  });

  it("only confirms job-level Hanoi and rejects explicit outside or remote roles", () => {
    const hanoiJob = job({
      location: observed("Ha Noi"),
    });
    const outsideJob = job({
      location: observed("Da Nang, Vietnam"),
    });
    const remoteJob = job({
      location: observed("Hanoi, Vietnam"),
      description: observed("This role is fully remote."),
    });

    expect(
      matchProfileAgainstJob(DEFAULT_PERSONAL_SEARCH_PROFILE, hanoiJob).factors
        .location.outcome,
    ).toBe("matched");
    expect(
      matchProfileAgainstJob(DEFAULT_PERSONAL_SEARCH_PROFILE, outsideJob).factors
        .location.outcome,
    ).toBe("notMatched");
    expect(
      matchProfileAgainstJob(DEFAULT_PERSONAL_SEARCH_PROFILE, remoteJob).factors
        .location.outcome,
    ).toBe("notMatched");
  });

  it.each(["React", "Vue", "Angular"])(
    "accepts full-stack jobs mentioning %s without excluding them",
    (framework) => {
      const jobWithFramework = job({
        title: observed("Junior Full-stack Developer"),
        description: observed(`Build web apps using ${framework}.`),
        seniorityClassification: { outcome: "junior", reason: "Junior title." },
      });

      const match = matchProfileAgainstJob(
        DEFAULT_PERSONAL_SEARCH_PROFILE,
        jobWithFramework,
      );
      expect(match.factors.role.outcome).toBe("matched");
      expect(match.factors.technology.outcome).toBe("unknown");
      expect(match.score).toBeGreaterThan(0);
    },
  );

  it("prefers a backend role at equivalent seniority, location, and stack", () => {
    const shared = {
      description: observed("Build APIs with Python."),
      location: observed("Hanoi"),
      seniorityClassification: { outcome: "junior" as const, reason: "Junior." },
    };
    const backend = job({
      ...shared,
      title: observed("Junior Backend Developer"),
    });
    const fullStack = job({
      ...shared,
      title: observed("Junior Full-stack Developer"),
    });

    expect(
      matchProfileAgainstJob(DEFAULT_PERSONAL_SEARCH_PROFILE, backend).score,
    ).toBeGreaterThan(
      matchProfileAgainstJob(DEFAULT_PERSONAL_SEARCH_PROFILE, fullStack).score,
    );
  });

  it("respects the profile's selected seniorities", () => {
    const juniorLead = job({
      title: observed("Junior Backend Developer"),
      seniorityClassification: { outcome: "junior", reason: "Junior title." },
    });
    const profile: PersonalSearchProfile = {
      ...DEFAULT_PERSONAL_SEARCH_PROFILE,
      seniorities: ["intern", "fresher"],
    };

    expect(
      matchProfileAgainstJob(profile, juniorLead).factors.seniority,
    ).toMatchObject({ outcome: "notMatched", points: 0 });
  });
});
