import { describe, expect, it } from "vitest";
import type { Evidence } from "../../src/domain/models.js";
import {
  classifySearchResultLocation,
  verifyHanoiLocation,
} from "../../src/domain/hanoi-location.js";

function observed(value: string): Evidence<string> {
  return {
    status: "observed",
    value,
    provenance: {
      sourceUrl: "https://jobs.example.test/1",
      observedAt: "2026-12-17T00:00:00.000Z",
      extractionMethod: "html",
      fieldPath: "jobLocation",
    },
  };
}

describe("strict Hanoi location verification", () => {
  it.each(["Hanoi", "Ha Noi", "Hà Nội", "HN", "Hanoi, Vietnam"])(
    "confirms the job-level alias %s",
    (location) => {
      expect(verifyHanoiLocation(observed(location)).status).toBe(
        "confirmedHanoi",
      );
    },
  );

  it("keeps country-only and employer-office mentions unknown", () => {
    expect(verifyHanoiLocation(observed("Vietnam")).status).toBe("unknown");
    expect(
      verifyHanoiLocation(
        observed("Vietnam"),
        observed("The company has an office in Hanoi."),
      ).status,
    ).toBe("unknown");
  });

  it("rejects explicit outside-Hanoi and remote-only evidence", () => {
    expect(verifyHanoiLocation(observed("Da Nang, Vietnam")).status).toBe(
      "outsideHanoi",
    );
    for (const city of ["Warsaw, Poland", "Chicago, USA", "Pittsburgh, USA"]) {
      expect(verifyHanoiLocation(observed(city)).status).toBe("outsideHanoi");
    }
    expect(verifyHanoiLocation(observed("Hanoi, Chicago, USA")).status).toBe(
      "outsideHanoi",
    );
    expect(
      verifyHanoiLocation(
        observed("Hanoi, Vietnam"),
        observed("This is a fully remote position."),
      ).status,
    ).toBe("remoteOnly");
    expect(verifyHanoiLocation(observed("Remote")).status).toBe("remoteOnly");
    expect(
      verifyHanoiLocation(
        observed("Hanoi, Vietnam"),
        observed("Remote collaboration tools are provided."),
      ).status,
    ).toBe("confirmedHanoi");
  });

  it("uses explicit job-location evidence when filtering search results", () => {
    expect(
      classifySearchResultLocation(
        "Software Engineer — HN",
        "Location: Hanoi, Vietnam",
      ),
    ).toBe("confirmedHanoi");
    expect(
      classifySearchResultLocation(
        "Software Engineer",
        "Location: Ho Chi Minh City",
      ),
    ).toBe("outsideHanoi");
    for (const city of ["Warsaw", "Chicago", "Pittsburgh"]) {
      expect(
        classifySearchResultLocation(
          "Backend Developer Intern",
          `Job location: ${city}`,
        ),
      ).toBe("outsideHanoi");
    }
    expect(
      classifySearchResultLocation("Remote Software Engineer", "Apply now"),
    ).toBe("remoteOnly");
    expect(
      classifySearchResultLocation(
        "Backend Developer (remote-friendly) — Hanoi",
        "Apply now",
      ),
    ).toBe("confirmedHanoi");
    expect(
      classifySearchResultLocation(
        "Software Engineer",
        "The employer has a Hanoi office.",
      ),
    ).toBe("unknown");
    expect(
      classifySearchResultLocation("Backend Developer Intern", "Apply now."),
    ).toBe("unknown");
  });
});
