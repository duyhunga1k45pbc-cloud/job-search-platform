import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PERSONAL_SEARCH_PROFILE,
  loadSearchProfile,
  validateSearchProfile,
} from "../../src/domain/search-profile.js";

describe("personal search profiles", () => {
  it("loads the default profile from its validated JSON file", async () => {
    const path = fileURLToPath(
      new URL("../../config/personal-search-profile.json", import.meta.url),
    );
    const profile = await loadSearchProfile(path);

    expect(profile).toEqual(DEFAULT_PERSONAL_SEARCH_PROFILE);
    expect(profile).toMatchObject({
      id: "personal-vietnam-engineering",
      roles: [
        "Backend Developer",
        "Software Engineer",
        "Full-stack Developer",
      ],
      seniorities: ["intern", "fresher", "junior"],
      preferredTechnologies: [
        "Python",
        "FastAPI",
        "Go",
        "Golang",
        "Node.js",
        "TypeScript",
      ],
      lowerPriorityTechnologies: ["Java", "PHP", "C#"],
      employerDiscoverySectors: [
        "software",
        "saas",
        "fintech",
        "cybersecurity",
        "technology",
      ],
      discoveryStrategyAllocation: {
        jobDiscoveryShare: 1,
        employerDiscoveryShare: 0,
      },
      locationConstraint: "hanoiOnly",
      domainDenylist: ["baomoi.com", "vietnam.vn", "vnexpress.net"],
      preferredLocation: { city: "Hanoi", country: "Vietnam" },
      technologyGroups: [
        { label: "Python", technologies: ["Python"] },
        { label: "Go/Golang", technologies: ["Go", "Golang"] },
        {
          label: "Node.js/TypeScript",
          technologies: ["Node.js", "TypeScript"],
        },
        { label: "FastAPI", technologies: ["FastAPI"] },
      ],
      querySelection: {
        priorityBuckets: [
          {
            kind: "technology",
            role: "Backend Developer",
            technologyGroup: "Python",
          },
          {
            kind: "technology",
            role: "Backend Developer",
            technologyGroup: "Go/Golang",
          },
          {
            kind: "technology",
            role: "Backend Developer",
            technologyGroup: "Node.js/TypeScript",
          },
          {
            kind: "technology",
            role: "Software Engineer",
            technologyGroup: "Python",
          },
          {
            kind: "technology",
            role: "Full-stack Developer",
            technologyGroup: "Go/Golang",
          },
          {
            kind: "technology",
            role: "Software Engineer",
            technologyGroup: "Node.js/TypeScript",
          },
        ],
        languageOrder: ["en", "vi"],
        freshnessWindow: "pm",
        unrestrictedQueryShare: 0.25,
      },
      queryBudget: 12,
    });
  });

  it("rejects malformed or contradictory profile configuration", async () => {
    const path = fileURLToPath(
      new URL("../../config/personal-search-profile.json", import.meta.url),
    );
    const profile: unknown = JSON.parse(await readFile(path, "utf8"));
    if (typeof profile !== "object" || profile === null) {
      throw new Error("Expected profile object.");
    }

    expect(() =>
      validateSearchProfile({
        ...profile,
        queryBudget: 101,
      }),
    ).toThrow();
    expect(() =>
      validateSearchProfile({
        ...profile,
        lowerPriorityTechnologies: ["Java", "Python"],
      }),
    ).toThrow("must not overlap");
    const withInvalidFreshness: Record<string, unknown> = {
      ...profile,
      querySelection: {
        ...(profile as { querySelection: Record<string, unknown> }).querySelection,
        unrestrictedQueryShare: 1.1,
      },
    };
    expect(() => validateSearchProfile(withInvalidFreshness)).toThrow();
    expect(() =>
      validateSearchProfile({
        ...profile,
        domainDenylist: ["linkedin.com", "linkedin.com"],
      }),
    ).toThrow("must be unique");
    expect(() =>
      validateSearchProfile({
        ...profile,
        domainDenylist: ["https://linkedin.com/jobs"],
      }),
    ).toThrow();
    expect(() =>
      validateSearchProfile({
        ...profile,
        discoveryStrategyAllocation: {
          jobDiscoveryShare: 0.8,
          employerDiscoveryShare: 0.3,
        },
      }),
    ).toThrow("must sum to 1");
    expect(() =>
      validateSearchProfile({
        ...profile,
        employerDiscoverySectors: ["software", "software"],
      }),
    ).toThrow("must be unique");
    expect(() =>
      validateSearchProfile({
        ...profile,
        preferredLocation: { city: "Da Nang", country: "Vietnam" },
      }),
    ).toThrow("must target Hanoi");
  });
});
