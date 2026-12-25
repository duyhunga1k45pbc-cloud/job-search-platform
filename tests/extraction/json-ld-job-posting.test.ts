import { describe, expect, it } from "vitest";
import type { PageObservation } from "../../src/domain/models.js";
import { extractJsonLdJobPostings } from "../../src/extraction/json-ld-job-posting.js";

function page(html: string): Extract<PageObservation, { status: "success" }> {
  return {
    status: "success",
    requestedUrl: "http://127.0.0.1:3000/job",
    finalUrl: "http://127.0.0.1:3000/job",
    observedAt: "2026-12-01T00:00:00.000Z",
    httpStatus: 200,
    contentType: "text/html",
    html,
  };
}

describe("extractJsonLdJobPostings", () => {
  it("extracts a posting and keeps absent fields unknown", () => {
    const jsonLd = {
      "@type": "JobPosting",
      title: "Junior Software Engineer",
      description: "Build software for customers.",
      hiringOrganization: { name: "Example Co." },
    };
    const result = extractJsonLdJobPostings(
      page(`<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`),
    );

    expect(result.status).toBe("success");
    if (result.status !== "success") {
      return;
    }
    expect(result.leads).toHaveLength(1);
    expect(result.leads[0]?.title).toMatchObject({
      status: "observed",
      value: "Junior Software Engineer",
      provenance: { extractionMethod: "json-ld", fieldPath: "title" },
    });
    expect(result.leads[0]?.location.status).toBe("unknown");
    expect(result.leads[0]?.seniorityClassification.outcome).toBe("junior");
  });

  it("reports malformed JSON-LD as an extraction failure", () => {
    expect(
      extractJsonLdJobPostings(
        page('<script type="application/ld+json">{bad json}</script>'),
      ).status,
    ).toBe("failure");
  });
});
