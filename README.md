# Job Discovery Engine

A minimal Node.js and TypeScript project scaffold for a job discovery engine.

## Requirements

- Node.js 20 or newer
- npm

## Commands

- `npm run dev` starts the TypeScript entry point in watch mode.
- `npm run build` compiles `src/` into `dist/`.
- `npm run typecheck` runs strict TypeScript checks without emitting files.
- `npm test` runs the Vitest suite.

The application entry point is `src/main.ts`. Brave API requests use Node.js's
native `fetch`. Public page requests use the Fetch API with a pinned Undici
dispatcher so the DNS-validated address is also the address used to connect.

Run the local end-to-end fixture demo with:

```sh
npm run build
node dist/main.js --demo
```

The demo uses a deterministic mock search provider and fetches one JSON-LD job
posting from a temporary loopback HTTP server. Without `--demo`, the mock
provider returns successful empty results.

Run Brave discovery without fetching any destination pages with:

```sh
npm run build
BRAVE_SEARCH_API_KEY=<your-key> node dist/main.js --discover-only
```

Discovery loads the validated default personal profile from
`config/personal-search-profile.json`. Its 12 short queries each contain one
Brave role-title operator, one body
technology operator, one Hanoi location keyword, and a job-search intent keyword:
`intitle:backend inbody:Python Hanoi jobs`.
The title variants cover Backend, Software Engineer, and Full-stack roles in
English and Vietnamese (`jobs` and `tuyển dụng`, respectively). Full-stack uses the broad `intitle:full` term to cover
fullstack, full-stack, and full stack titles. Backend gets six queries,
Software Engineer four, and Full-stack two as a secondary rotating role
family. Technology is checked in page bodies, not required in titles.
Seniority keywords and negative title exclusions are omitted from queries
to improve recall. Seniority is classified from result evidence and job
matching downstream. Query coverage does not claim seniority targeting. The profile's
`queryBudget` defaults to 12. Override
the profile file or set the run-specific cap with:

```sh
BRAVE_SEARCH_API_KEY=<your-key> node dist/main.js \
  --discover-only --profile config/personal-search-profile.json \
  --query-budget 24 --save-discovery discovered-jobs.json
```

The JSON profile is validated before use. `--query-budget` accepts 1–100 and
overrides the profile cap for that discovery run. If
`BRAVE_SEARCH_MAX_QUERIES` is set, the effective query cap is the lower of the
two. Saved discovery results preserve each originating query's ID, text,
language, role/technology focus, and location. The profile's `querySelection`
defines ordered role/technology combinations and language order.
`technologyGroups` lets related technologies share a budget allocation.

The validated `domainDenylist` filters explicitly excluded hosts locally
before URLs enter the frontier; domain exclusions are not added to query text.
The default list contains Vietnamese news sources, not recruitment platforms.
Individual job posts from job boards are classified separately from listing
pages. Individual postings from employers, ATS providers, and job boards
receive the same base relevance score. Source preference only selects the
representative URL of a likely duplicate group, preferring the employer then
ATS then board. Edit the profile array to add explicit host exclusions without
code changes.

The query budget is allocated deterministically by the profile's
`discoveryStrategyAllocation`. The default assigns all 12 queries to job
discovery; custom profiles may reserve queries for employer discovery. The
discovery JSON reports planned/executed coverage and provider outcomes
separately for each strategy, as well as query coverage by intent, language,
role, and technology. Seniority is assessed from result and job evidence by
the existing result-filtering and matching pipeline.

The profile also sets `querySelection.freshnessWindow` (Brave values `pd`,
`pw`, `pm`, `py`, or a `YYYY-MM-DDtoYYYY-MM-DD` range) and
`unrestrictedQueryShare`. By default, searches use the past-month (`pm`) window
while 25% of the selected query budget remains unrestricted. For the default
12-query plan, this means 3 unrestricted queries and 9 freshness-filtered
queries.
Selection spreads unrestricted searches across role/technology buckets and
balances languages deterministically. Set `BRAVE_SEARCH_FRESHNESS` to override
the profile window for discovery; the configured unrestricted share remains in
effect. Each generated query and search observation records its window, with
`null` meaning unrestricted. The discovery report records planned and executed
counts for both groups.

The discovery-only JSON contains provider outcomes, deduplicated eligible job
`discoveredUrls`, distinct `employerCandidates`, and `reviewCandidates`.
Candidate categories include job detail, career page, employer site,
company-specific ATS, individual job-board posting, job listing, news, forum, encyclopedia, directory, and
unknown. Job discovery requires positive target-role and recruitment evidence;
employer discovery requires positive company or career-page evidence.
Ambiguous candidates go to `reviewCandidates` without using frontier capacity.
Job-board listing pages, news, forums, encyclopedias, and directories are rejected,
while individual job-board and tenant-specific ATS postings remain eligible. The candidate ranking puts
Hanoi backend intern and fresher postings ahead of weaker matches before URL
capacity is applied. Category evidence records its source field, URL, and query
ID. Cross-source deduplication requires matching role, explicit employer, and
matching snippet evidence; ambiguous groups remain separate. Search observations
retain their original source URLs even when a preferred URL is selected. Discovery does not fetch destination pages; its page-fetch counters remain
zero. `BRAVE_SEARCH_API_KEY` is required.
Optional parameters are `BRAVE_SEARCH_COUNT`,
`BRAVE_SEARCH_OFFSET`, `BRAVE_SEARCH_COUNTRY`, `BRAVE_SEARCH_UI_LANG`,
`BRAVE_SEARCH_SAFESEARCH`, `BRAVE_SEARCH_FRESHNESS`,
`BRAVE_SEARCH_TIMEOUT_MS`, and `BRAVE_SEARCH_MAX_QUERIES`. Search language is
selected from each generated query (`en` or `vi`). Vietnam and Hanoi are in the
query text; Brave's documented country-targeting list does not include `VN`.
Operator processing is enabled (`operators=true`) without relaxed fallback
(`operators_fallback=false`); extra snippets are enabled and text decorations
are disabled.
See the [official Brave Web Search API reference](https://api-dashboard.search.brave.com/api-reference/web/search/get).
Search-result freshness filters discovery only; a recent snippet does not prove
that applications are open.
Before frontier capacity is consumed, discovery classifies each result using
its URL, title, and snippet, rejects unsupported sources and explicit
senior-only or unrelated-role evidence,
then ranks positive candidates. Missing or ambiguous evidence is retained in
the review collection. The discovery JSON reports `rejectedCount`,
per-reason `rejectionCounts`, and rejected URLs with reasons, categories, and
field-level provenance.
Job queries target Hanoi using ordinary `Hanoi` or `Hà Nội` keywords, without a location body operator.
Employer queries retain their existing location terms.
A visible Hanoi, Ha Noi, Hà Nội, or HN keyword in the title or snippet is
enough for preliminary discovery location eligibility, not proof of workplace.
Results without a visible keyword remain review candidates; query text alone
does not establish location. Discovery does not infer or reject outside-Hanoi
or remote-only work from search snippets. Extracted job details still require
independent job-level location and remote-work verification.

Extract one public job detail page with:

```sh
npm run build
JOB_SOURCE_TERMS_REVIEWED_HOSTS=jobs.example.com \
  node dist/main.js --extract-url https://jobs.example.com/jobs/123
```

Only exact hosts listed in `JOB_SOURCE_TERMS_REVIEWED_HOSTS` are eligible; list
hosts there only after reviewing their source terms. The extractor also checks
robots directives and applies per-host delays. It follows redirects only after
rechecking the destination's source policy and DNS addresses. Limits can be
configured with `PUBLIC_FETCH_TIMEOUT_MS`,
`PUBLIC_FETCH_MAX_RESPONSE_BYTES`, `PUBLIC_FETCH_MAX_REDIRECTS`,
`PUBLIC_FETCH_REQUEST_BUDGET`, and `PUBLIC_FETCH_MIN_REQUEST_INTERVAL_MS`.
The single-URL mode does not follow job-listing links or fetch other discovered
URLs. Extraction combines field-level JSON-LD, a literal-only parser for
`Client.pageData.job`, metadata, and visible HTML evidence; embedded JavaScript
is never executed. Local loopback fixture access is isolated to the test-only
policy.

Save Brave discovery results, then process the saved file in a separate
invocation. The second command reads only the file and makes no Brave API
requests:

```sh
npm run build
BRAVE_SEARCH_API_KEY=<your-key> node dist/main.js \
  --discover-only --save-discovery discovered-jobs.json

JOB_SOURCE_TERMS_REVIEWED_HOSTS=jobs.example.com \
  node dist/main.js --extract-file discovered-jobs.json \
  --profile config/personal-search-profile.json \
  --report job-extraction-report.json --max-pages 10
```

Batch extraction is sequential and accepts a `--max-pages` value from 1 to 10
(default 10), shared across job candidates, career pages, and linked postings.
It reuses the reviewed-host policy, robots checks, redirects, timeouts, request
budget, classification, and extraction behavior of `--extract-url`. It
traverses one link level from reviewed career-page candidates only; employer
websites and unknown employer candidates are retained but not fetched. Every
discovered link is subject to the same request policy as a search result. The
JSON report contains extracted job leads with their
field-level provenance, per-URL outcomes and failures, and counts. Unknown
availability remains explicitly unknown; it is not counted or reported as
open. URL counts (`discovered`, `blocked`, `fetched`, `jobDetail`, `failed`,
`skipped`) count URL outcomes; `extracted` and availability counts count job
leads. Policy blocks are listed separately from fetch/extraction failures.
Each URL separately reports `sourceAvailability`, `applicationAvailability`,
and `extractionStatus`.
Source counts distinguish `notFound` (HTTP 404), `gone` (HTTP 410), other
unavailable responses, policy blocks, verified available responses, and
unverified requests. These source states do not establish application
availability; an unverified source retains `applicationAvailability: unknown`,
and extraction outcomes are reported independently.
Career traversal coverage includes eligible/attempted/fetched career pages,
discovered/queued/skipped job links, and employer candidates not traversed.
Linked postings retain their original query IDs plus page URL, observation
time, and anchor text as discovery provenance.

Only jobs with confirmed job-level Hanoi evidence appear in `jobs` and
`matches`. Leads with missing or ambiguous location evidence are separated into
`unverifiedLocationJobs`; explicit outside-Hanoi and remote-only leads are
retained in `locationRejectedJobs` with reasons. `counts.locations` reports
confirmed Hanoi, unknown, outside-Hanoi, and remote-only outcomes. A company's
`counts.locationRejections` gives explicit outside-Hanoi and remote-only
rejection totals. A company's Hanoi office does not establish a job's location.
JSON-LD
`jobLocationType: TELECOMMUTE` is treated as remote evidence. The single-URL
output includes `locationVerification` for each extracted lead.

The report also contains transparent role, seniority, location, and technology
match factors with points and reasons. Missing evidence is reported as unknown
and awards no points rather than being treated as a mismatch. Location scores
are confirmed only by job-level Hanoi evidence; availability remains
independent. Lower-priority
Java, PHP, and C# mentions receive a smaller positive technology signal and
never exclude a job. Full-stack roles are accepted; Python, Go/Golang, and
Node.js evidence increases their backend-stack relevance. React, Vue, and
Angular mentions do not disqualify full-stack roles. Availability is preserved
on the lead and is not included in the match score.

Current limitations: robots parsing supports common user-agent, allow,
disallow, and crawl-delay directives but is not a full RFC implementation;
fallback HTML extraction uses simple parsing; career-link recognition is
pattern-based; terms review is a host allowlist attestation rather than
automated legal analysis. Traversal is sequential, bounded to one career-page
link level and 10 total pages per run. There is no concurrent scheduler,
database persistence, or live-provider smoke test.

## Project layout

- `src/domain/` — domain model
- `src/discovery/` — discovery components
- `src/infrastructure/` — external integrations
- `tests/` — tests

## Design documents

- [Problem definition](./docs/problem-definition.md)
- [Domain model](./docs/domain-model.md)
- [Discovery model](./docs/discovery-model.md)
- [Execution architecture](./docs/execution-architecture.md)
- [Invariants](./docs/invariants.md)
- [Testing strategy](./docs/testing-strategy.md)
