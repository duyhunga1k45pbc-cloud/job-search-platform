import { describe, expect, it } from "vitest";
import {
  extractBaseVnJobData,
  getBaseVnField,
} from "../../src/extraction/basevn-embedded-data.js";

describe("Base.vn embedded job data", () => {
  it("parses only the Client.pageData.job data-literal subset", () => {
    const html = `<script>
      Client.pageData.job = {
        title: 'Software Engineer',
        company: { name: 'Example Co.' },
        location: { city: 'Hà Nội', country: 'Việt Nam', },
        description: '<p>Build software.</p>',
      };
    </script>`;

    const extracted = extractBaseVnJobData(html);

    expect(extracted.status).toBe("found");
    if (extracted.status !== "found") return;
    expect(getBaseVnField(extracted.data, ["title"])).toEqual({
      value: "Software Engineer",
      fieldPath: "Client.pageData.job.title",
    });
    expect(extracted.data).toMatchObject({
      company: { name: "Example Co." },
      location: { city: "Hà Nội", country: "Việt Nam" },
    });
  });

  it("accepts a JSON.parse string payload without evaluating JavaScript", () => {
    const payload = JSON.stringify({ title: "Software Engineer" });
    const html = `<script>Client.pageData.job = JSON.parse(${JSON.stringify(payload)});</script>`;

    expect(extractBaseVnJobData(html)).toMatchObject({
      status: "found",
      data: { title: "Software Engineer" },
    });
  });

  it("extracts a job nested in a Client.pageData root assignment", () => {
    const html = `<script>
      window.Client = window.Client || {};
      Client.pageData = {
        pageType: "career-detail",
        job: { title: "Software Engineer", published_at: "2026-03-12" },
      };
    </script>`;

    expect(extractBaseVnJobData(html)).toMatchObject({
      status: "found",
      data: {
        title: "Software Engineer",
        published_at: "2026-03-12",
      },
    });
  });

  it("does not execute expressions in an embedded assignment", () => {
    Reflect.deleteProperty(globalThis, "baseDataParserExecuted");
    const html = `<script>
      Client.pageData.job = (globalThis.baseDataParserExecuted = true, {});
    </script>`;

    try {
      expect(extractBaseVnJobData(html)).toMatchObject({ status: "invalid" });
      expect(Reflect.get(globalThis, "baseDataParserExecuted")).toBeUndefined();
    } finally {
      Reflect.deleteProperty(globalThis, "baseDataParserExecuted");
    }
  });
});
