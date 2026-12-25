import { describe, expect, it } from "vitest";
import { classifyPage } from "../../src/extraction/page-classification.js";

describe("classifyPage", () => {
  it("classifies a single JobPosting as a job detail", () => {
    const html = `<script type="application/ld+json">{"@type":"JobPosting","title":"Engineer"}</script>`;
    expect(classifyPage(html).category).toBe("jobDetail");
  });

  it("classifies multiple job entries as a listing", () => {
    const html = `<script type="application/ld+json">{"@type":"ItemList","itemListElement":[{"@type":"ListItem"},{"@type":"ListItem"}]}</script>`;
    expect(classifyPage(html).category).toBe("jobListing");
  });

  it("does not classify a page as a listing from related-link count alone", () => {
    const relatedLinks = `<h1>Software Engineer</h1><a href="/jobs/one">Related role one</a><a href="/jobs/two">Related role two</a>`;
    expect(classifyPage(relatedLinks).category).toBe("unknown");

    const listing = `<h1>Current Open Positions</h1><a href="/jobs/one">Role one</a><a href="/jobs/two">Role two</a>`;
    expect(classifyPage(listing).category).toBe("jobListing");
  });

  it("uses a primary job title and application form as detail evidence", () => {
    const html = `<h1>Software Engineer</h1><form action="/submit"><input name="resume" type="file"><button>Submit</button></form>`;
    expect(classifyPage(html).category).toBe("jobDetail");
  });

  it("distinguishes irrelevant pages from pages with insufficient evidence", () => {
    expect(
      classifyPage("<title>Company home</title><p>Welcome to our company.</p>")
        .category,
    ).toBe("irrelevant");
    expect(classifyPage("").category).toBe("unknown");
  });
});
