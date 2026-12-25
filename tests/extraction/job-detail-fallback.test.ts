import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PageObservation } from "../../src/domain/models.js";
import {
  extractHtmlJobDescription,
  extractJobLinks,
} from "../../src/extraction/html-document.js";
import { extractJobDetail } from "../../src/extraction/json-ld-job-posting.js";
import { classifyPage } from "../../src/extraction/page-classification.js";

function page(
  html: string,
  observedAt = "2026-12-17T00:00:00.000Z",
): Extract<PageObservation, { status: "success" }> {
  return {
    status: "success",
    requestedUrl: "https://jobs.example.test/1",
    finalUrl: "https://jobs.example.test/1",
    observedAt,
    httpStatus: 200,
    contentType: "text/html",
    html,
  };
}

describe("job detail fallback extraction", () => {
  it("extracts bounded, resolved job links without exposing unrelated URLs", () => {
    const html = `<nav><a href="/jobs/navigation">Jobs</a></nav><script>const sample = '<a href="/jobs/fake">Fake posting</a>';</script><main><a href="/careers/backend-intern">Backend Developer Intern</a><a href="https://jobs.lever.co/example/123">Software Engineer Intern</a><a href="/careers">Careers home</a><a href="javascript:alert(1)">Apply</a></main>`;

    expect(
      extractJobLinks(html, "https://company.example/careers", 1),
    ).toEqual([
      {
        url: "https://company.example/careers/backend-intern",
        anchorText: "Backend Developer Intern",
      },
    ]);
    expect(
      extractJobLinks(html, "https://company.example/careers"),
    ).toEqual([
      {
        url: "https://company.example/careers/backend-intern",
        anchorText: "Backend Developer Intern",
      },
      {
        url: "https://jobs.lever.co/example/123",
        anchorText: "Software Engineer Intern",
      },
    ]);
  });

  it("uses metadata after JSON-LD is absent and preserves other fields as unknown", () => {
    const html = `<html><head><meta property="og:type" content="job"><meta property="og:title" content="Software Engineer"><meta name="description" content="Responsibilities include building software."></head></html>`;
    const result = extractJobDetail(page(html));

    expect(classifyPage(html).category).toBe("jobDetail");
    expect(result).toMatchObject({
      status: "success",
      method: "metadata",
      leads: [{
        title: {
          status: "observed",
          value: "Software Engineer",
          provenance: { extractionMethod: "metadata" },
        },
        employer: { status: "unknown" },
        applicationDeadline: { status: "unknown" },
        publicationStatus: { status: "unknown" },
        availability: { status: "unknown" },
      }],
    });
  });

  it("uses heading and article text as an HTML fallback", () => {
    const html = `<html><body><h1>Junior Software Engineer</h1><article><p>Requirements include experience with TypeScript.</p></article></body></html>`;
    const result = extractJobDetail(page(html));

    expect(classifyPage(html).category).toBe("jobDetail");
    expect(result).toMatchObject({
      status: "success",
      method: "html",
      leads: [{
        title: {
          status: "observed",
          value: "Junior Software Engineer",
          provenance: { extractionMethod: "html" },
        },
        description: {
          status: "observed",
          value: expect.stringContaining("Requirements include experience"),
          provenance: { extractionMethod: "html" },
        },
        seniorityClassification: { outcome: "junior" },
      }],
    });
  });

  it("extracts employer and location from labeled visible HTML", () => {
    const html = `<main><h1>Software Engineer</h1><p>Company: Example Co.</p><p>Location: Hà Nội, Việt Nam</p><section class="job-description"><p>Build and maintain software.</p></section></main>`;
    const result = extractJobDetail(page(html));

    expect(result).toMatchObject({
      status: "success",
      leads: [{
        employer: {
          value: "Example Co.",
          provenance: { extractionMethod: "html" },
        },
        location: {
          value: "Hà Nội, Việt Nam",
          provenance: { extractionMethod: "html" },
        },
        description: {
          value: "Build and maintain software.",
          provenance: { extractionMethod: "html" },
        },
      }],
    });
  });

  it("keeps a Base.vn-style primary posting despite related links and malformed JSON-LD", () => {
    const html = readFileSync(
      new URL("../fixtures/basevn-job-detail.html", import.meta.url),
      "utf8",
    );
    const result = extractJobDetail(page(html, "2026-02-01T00:00:00.000Z"));

    expect(classifyPage(html)).toMatchObject({ category: "jobDetail" });
    expect(result).toMatchObject({
      status: "success",
      method: "mixed",
      warnings: [expect.stringContaining("could not be parsed")],
      leads: [{
        title: {
          status: "observed",
          value: "Software Engineer Intern",
          provenance: { extractionMethod: "embedded-data" },
        },
        employer: {
          status: "observed",
          value: "Base.vn",
          provenance: {
            extractionMethod: "embedded-data",
            fieldPath: "Client.pageData.job.company",
          },
        },
        location: {
          status: "observed",
          value: "Hà Nội, Việt Nam",
          provenance: {
            extractionMethod: "embedded-data",
            fieldPath: "Client.pageData.job.location",
          },
        },
        description: {
          status: "observed",
          value: expect.stringContaining("chất lượng mã nguồn"),
          provenance: { extractionMethod: "embedded-data" },
        },
        applicationDeadline: {
          status: "observed",
          value: "2026-03-31",
          provenance: {
            sourceUrl: "https://jobs.example.test/1",
            extractionMethod: "html",
            fieldPath: "applicationDeadline",
          },
        },
        publicationStatus: {
          status: "observed",
          value: "published",
          provenance: { extractionMethod: "embedded-data" },
        },
        availability: {
          status: "observed",
          value: "open",
          provenance: {
            extractionMethod: "html",
            fieldPath: "applicationDeadline",
          },
        },
      }],
    });
  });

  it("extracts the live Base.vn defects without leaking unrelated page content", () => {
    const html = readFileSync(
      new URL("../fixtures/basevn-live-regression.html", import.meta.url),
      "utf8",
    );
    const result = extractJobDetail(page(html));

    expect(result).toMatchObject({
      status: "success",
      leads: [{
        employer: {
          status: "observed",
          value: "Base.vn",
          provenance: {
            extractionMethod: "metadata",
            fieldPath: "meta.company",
          },
        },
        description: {
          status: "observed",
          value: "Tham gia phát triển sản phẩm & cải thiện chất lượng mã nguồn.",
        },
        applicationDeadline: {
          status: "observed",
          value: "2026-03-31",
          provenance: { extractionMethod: "html" },
        },
        publicationStatus: {
          status: "observed",
          value: "published",
        },
        availability: {
          status: "observed",
          value: "expired",
        },
      }],
    });

    expect(extractHtmlJobDescription(html)).toBe(
      "Tham gia phát triển sản phẩm & cải thiện chất lượng mã nguồn.",
    );

    if (result.status !== "success") return;
    const description = result.leads[0].description;
    expect(description.status).toBe("observed");
    if (description.status === "observed") {
      expect(description.value).not.toMatch(
        /Họ và tên|Email|Vị trí liên quan|QA Engineer|Trang chủ|Hà Nội - Công việc nổi bật/i,
      );
    }
  });

  it("keeps publication status distinct from application availability", () => {
    const html = `<script>Client.pageData.job = { title: 'Software Engineer', status: 'published' };</script><main><p>Responsibilities include building software.</p><button>Apply now</button></main>`;
    const result = extractJobDetail(page(html));

    expect(result).toMatchObject({
      status: "success",
      leads: [{
        publicationStatus: { status: "observed", value: "published" },
        availability: { status: "unknown" },
      }],
    });
  });

  it("fills missing fields from other methods when JSON-LD is only partial", () => {
    const html = `<script type="application/ld+json">{"@type":"JobPosting","title":"Software Engineer","datePosted":"2026-01-03"}</script><script>Client.pageData.job = { company: { name: 'Example Co.' }, location: 'Hà Nội', description: '<p>Build and maintain software for the product team.</p>' };</script><main><p>Application deadline: 31/03/2026</p></main>`;
    const result = extractJobDetail(page(html, "2026-02-01T00:00:00.000Z"));

    expect(result).toMatchObject({
      status: "success",
      method: "mixed",
      leads: [{
        title: { provenance: { extractionMethod: "json-ld" } },
        employer: {
          value: "Example Co.",
          provenance: { extractionMethod: "embedded-data" },
        },
        location: {
          value: "Hà Nội",
          provenance: { extractionMethod: "embedded-data" },
        },
        description: {
          value: "Build and maintain software for the product team.",
          provenance: { extractionMethod: "embedded-data" },
        },
        applicationDeadline: {
          value: "2026-03-31",
          provenance: { extractionMethod: "html" },
        },
        publicationStatus: { value: "published" },
        availability: { value: "open" },
      }],
    });
  });

  it("does not infer job location from the employer's Hanoi office", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      "@type": "JobPosting",
      title: "Software Engineer",
      description: "Build and maintain software services.",
      hiringOrganization: {
        "@type": "Organization",
        name: "Example Co.",
        address: {
          "@type": "PostalAddress",
          addressLocality: "Hanoi",
          addressCountry: "Vietnam",
        },
      },
    })}</script><main><p>Responsibilities include building software.</p></main>`;
    const result = extractJobDetail(page(html));

    expect(result).toMatchObject({
      status: "success",
      leads: [{
        employer: { status: "observed", value: "Example Co." },
        location: { status: "unknown" },
      }],
    });
  });

  it.each([
    ["open", { validThrough: "2026-12-31" }, "", "open"],
    ["expired", { validThrough: "2026-12-16" }, "", "expired"],
    [
      "closed",
      { validThrough: "2026-12-31" },
      "<p>Applications are closed.</p>",
      "closed",
    ],
  ] as const)(
    "classifies availability as %s from explicit posting evidence",
    (_name, fields, statusText, expected) => {
      const posting = {
        "@type": "JobPosting",
        title: "Software Engineer",
        description: "Responsibilities include building software.",
        ...fields,
      };
      const html = `<script type="application/ld+json">${JSON.stringify(posting)}</script><h1>Software Engineer</h1>${statusText}`;
      const result = extractJobDetail(page(html));

      expect(result).toMatchObject({
        status: "success",
        leads: [{ availability: { status: "observed", value: expected } }],
      });
    },
  );

  it("does not infer open availability from an HTTP 200 page or Apply button", () => {
    const html = `<h1>Software Engineer</h1><main><p>Responsibilities include building software.</p><button>Apply now</button></main>`;
    const result = extractJobDetail(page(html));

    expect(result).toMatchObject({
      status: "success",
      leads: [{ availability: { status: "unknown" } }],
    });
  });

  it("returns empty or extraction failure instead of inventing a lead", () => {
    expect(extractJobDetail(page("<html><body></body></html>")).status).toBe(
      "empty",
    );
    expect(
      extractJobDetail(
        page('<script type="application/ld+json">{broken</script>'),
      ).status,
    ).toBe("failure");
  });
});
