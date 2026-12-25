import { createServer } from "node:http";

const fixturePosting = {
  "@context": "https://schema.org",
  "@type": "JobPosting",
  title: "Software Engineering Intern",
  description:
    "Join the engineering team as an intern. No prior experience required.",
  hiringOrganization: { "@type": "Organization", name: "Example Vietnam" },
  jobLocation: {
    "@type": "Place",
    address: {
      addressLocality: "Hanoi",
      addressCountry: "Vietnam",
    },
  },
  employmentType: "INTERN",
  datePosted: "2026-12-01",
  experienceRequirements: "No prior experience required",
};

const fixtureHtml = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify(fixturePosting)}</script></head><body><h1>Software Engineering Intern</h1></body></html>`;

export async function startLocalFixtureServer(): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  const server = createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/job") {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }

    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
    });
    response.end(fixtureHtml);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error === undefined ? resolve() : reject(error)));
    });
    throw new Error("The local fixture server did not expose a TCP address.");
  }

  return {
    url: `http://127.0.0.1:${address.port}/job`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      }),
  };
}
