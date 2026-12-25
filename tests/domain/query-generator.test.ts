import { describe, expect, it } from "vitest";
import type { PersonalSearchProfile } from "../../src/domain/models.js";
import { generateSearchQueries } from "../../src/domain/query-generator.js";
import { DEFAULT_PERSONAL_SEARCH_PROFILE } from "../../src/domain/search-profile.js";

describe("generateSearchQueries", () => {
  it("generates the twelve prioritized role and technology combinations", () => {
    const queries = generateSearchQueries();
    const roleCounts = Object.fromEntries(
      DEFAULT_PERSONAL_SEARCH_PROFILE.roles.map((role) => [
        role,
        queries.filter((query) => query.intent.role === role).length,
      ]),
    );
    const technologyCounts = Object.fromEntries(
      DEFAULT_PERSONAL_SEARCH_PROFILE.technologyGroups.map((group) => [
        group.label,
        queries.filter((query) => query.intent.technology === group.label)
          .length,
      ]),
    );

    expect(queries).toHaveLength(DEFAULT_PERSONAL_SEARCH_PROFILE.queryBudget);
    expect(roleCounts).toEqual({
      "Backend Developer": 6,
      "Software Engineer": 4,
      "Full-stack Developer": 2,
    });
    expect(queries.map((query) => query.intent.role)).toEqual([
      "Backend Developer",
      "Backend Developer",
      "Backend Developer",
      "Backend Developer",
      "Backend Developer",
      "Backend Developer",
      "Software Engineer",
      "Software Engineer",
      "Full-stack Developer",
      "Full-stack Developer",
      "Software Engineer",
      "Software Engineer",
    ]);
    expect(technologyCounts).toEqual({
      Python: 4,
      "Go/Golang": 4,
      "Node.js/TypeScript": 4,
      FastAPI: 0,
    });
    expect(queries.every((query) => query.intent.kind === "technology")).toBe(true);
    expect(queries.every((query) => query.intent.seniority === undefined)).toBe(true);
    expect(queries.every((query) => query.intent.preferredLocation === "Hanoi")).toBe(true);
    expect(queries.every((query) => {
      const components = query.text.match(
        /(?:^|\s)intitle:(?:"[^"]+"|\S+)|inbody:(?:"[^"]+"|\S+)|Hanoi|Hà Nội|jobs|tuyển dụng/g,
      ) ?? [];
      return (
        (query.text.match(/(?:^|\s)intitle:(?:"[^"]+"|\S+)/g) ?? []).length === 1 &&
        (query.text.match(/(?:^|\s)inbody:(?:"[^"]+"|\S+)/g) ?? []).length === 1 &&
        !query.text.includes("-intitle:") &&
        components.length === 4 &&
        !/\b(?:intern|fresher|junior)\b/i.test(query.text) &&
        !query.text.includes("OR") &&
        !query.text.includes("-site:")
      );
    })).toBe(true);
    expect(queries.filter((query) => query.intent.language === "en")).toHaveLength(6);
    expect(queries.filter((query) => query.intent.language === "vi")).toHaveLength(6);
    expect(queries.filter((query) => query.text.endsWith("Hanoi jobs"))).toHaveLength(6);
    expect(queries.filter((query) => query.text.endsWith("Hà Nội tuyển dụng"))).toHaveLength(6);
    expect(queries).toEqual(generateSearchQueries());
  });

  it("uses the expected title and technology operators and preserves freshness", () => {
    const profile: PersonalSearchProfile = {
      ...DEFAULT_PERSONAL_SEARCH_PROFILE,
      queryBudget: 12,
    };
    const queries = generateSearchQueries(profile);
    expect(queries.map((query) => query.text)).toContain(
      "intitle:backend inbody:Python Hanoi jobs",
    );
    expect(queries.map((query) => query.text)).toContain(
      "intitle:backend inbody:Python Hà Nội tuyển dụng",
    );
    expect(queries.map((query) => query.text)).toContain(
      "intitle:backend inbody:Golang Hanoi jobs",
    );
    expect(queries.map((query) => query.text)).toContain(
      "intitle:backend inbody:\"Node.js\" Hanoi jobs",
    );
    expect(queries.map((query) => query.text)).toContain(
      "intitle:\"Kỹ sư phần mềm\" inbody:\"Node.js\" Hà Nội tuyển dụng",
    );
    expect(queries.map((query) => query.text)).toContain(
      "intitle:full Developer inbody:Golang Hanoi jobs",
    );
    expect(queries.map((query) => query.text)).toContain(
      'intitle:full "Lập trình viên" inbody:Golang Hà Nội tuyển dụng',
    );
    expect(queries.every((query) => query.intent.seniority === undefined)).toBe(true);
    const fullStackQueries = queries.filter(
      (query) => query.intent.role === "Full-stack Developer",
    );
    expect(fullStackQueries).toHaveLength(2);
    expect(
      fullStackQueries.every((query) => query.text.includes("intitle:full")),
    ).toBe(true);
    expect(
      new Set(fullStackQueries.map((query) => query.intent.language)),
    ).toEqual(new Set(["en", "vi"]));
    expect(queries.filter((query) => query.freshness === null)).toHaveLength(3);
    expect(queries.filter((query) => query.freshness === "pm")).toHaveLength(9);
    expect(queries).toEqual(generateSearchQueries(profile));
  });

  it.each(["Fullstack Developer", "Full-stack Developer", "Full stack Developer"])(
    "uses the broad title operator for %s variants",
    (role) => {
      const profile: PersonalSearchProfile = {
        ...DEFAULT_PERSONAL_SEARCH_PROFILE,
        roles: [role],
        queryBudget: 2,
        querySelection: {
          ...DEFAULT_PERSONAL_SEARCH_PROFILE.querySelection,
          priorityBuckets: [
            { kind: "technology", role, technologyGroup: "Python" },
          ],
        },
      };
      const queries = generateSearchQueries(profile);

      expect(queries).toHaveLength(2);
      expect(queries.map((query) => query.intent.language)).toEqual([
        "en",
        "vi",
      ]);
      expect(queries.map((query) => query.text)).toContain(
        "intitle:full Developer inbody:Python Hanoi jobs",
      );
      expect(queries.map((query) => query.text)).toContain(
        'intitle:full "Lập trình viên" inbody:Python Hà Nội tuyển dụng',
      );
    },
  );

  it("enforces a smaller profile query budget deterministically", () => {
    const profile = {
      ...DEFAULT_PERSONAL_SEARCH_PROFILE,
      queryBudget: 5,
      preferredLocation: { city: "Hà Nội", country: "Vietnam" as const },
    };
    const queries = generateSearchQueries(profile);

    expect(queries).toHaveLength(5);
    expect(queries).toEqual(generateSearchQueries(profile));
    expect(queries.every((query) => query.intent.preferredLocation === "Hanoi")).toBe(true);

    const oneQuery = generateSearchQueries({
      ...profile,
      queryBudget: 1,
    });
    expect(oneQuery).toHaveLength(1);
    expect(oneQuery[0]?.freshness).toBeNull();
  });

  it("allows explicit priority buckets and language order", () => {
    const profile: PersonalSearchProfile = {
      ...DEFAULT_PERSONAL_SEARCH_PROFILE,
      queryBudget: 4,
      querySelection: {
        ...DEFAULT_PERSONAL_SEARCH_PROFILE.querySelection,
        priorityBuckets: [
          {
            kind: "technology",
            role: "Backend Developer",
            technologyGroup: "Go/Golang",
          },
          {
            kind: "technology",
            role: "Full-stack Developer",
            technologyGroup: "Python",
          },
        ],
        languageOrder: ["vi", "en"],
      },
    };
    const queries = generateSearchQueries(profile);

    expect(queries).toHaveLength(4);
    expect(queries[0]?.intent.language).toBe("vi");
    expect(queries[0]?.intent).toMatchObject({
      kind: "technology",
      role: "Backend Developer",
      technology: "Go/Golang",
    });
    expect(queries[2]?.intent).toMatchObject({
      role: "Full-stack Developer",
      technology: "Python",
    });
    expect(queries).toEqual(generateSearchQueries(profile));
  });
});
