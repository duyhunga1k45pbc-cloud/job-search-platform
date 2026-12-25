import { describe, expect, it } from "vitest";
import type { Evidence } from "../../src/domain/models.js";
import {
  classifySeniority,
  classifySoftwareEngineeringRole,
} from "../../src/matching/classify-job.js";

function evidence(value: string): Evidence<string> {
  return {
    status: "observed",
    value,
    provenance: {
      sourceUrl: "https://example.test/job",
      observedAt: "2026-12-01T00:00:00.000Z",
      extractionMethod: "json-ld",
      fieldPath: "title",
    },
  };
}

const unknown: Evidence<string> = {
  status: "unknown",
  reason: "Not present",
};

describe("job classification", () => {
  it("classifies target roles and recognizes Vietnamese intern terminology", () => {
    expect(
      classifySoftwareEngineeringRole(
        evidence("Software Engineering Intern"),
        unknown,
      ).outcome,
    ).toBe("supported");
    expect(
      classifySeniority(
        evidence("Thực tập sinh kỹ sư phần mềm"),
        unknown,
        unknown,
      ).outcome,
    ).toBe("intern");
  });

  it("preserves unrelated and unknown outcomes instead of inferring negatives", () => {
    expect(
      classifySoftwareEngineeringRole(evidence("Accountant"), unknown).outcome,
    ).toBe("notSupported");
    expect(
      classifySoftwareEngineeringRole(unknown, unknown).outcome,
    ).toBe("insufficientEvidence");
    expect(classifySeniority(unknown, unknown, unknown).outcome).toBe("unknown");
    expect(
      classifySeniority(
        evidence("Junior Software Engineer"),
        evidence("Internship experience is helpful"),
        unknown,
      ).outcome,
    ).toBe("unknown");
  });
});
