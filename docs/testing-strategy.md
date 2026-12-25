# Testing Strategy

The goal is to verify policy, evidence handling, state transitions, and
observable outcomes without depending on live websites. Use Vitest for unit,
contract, and integration tests; keep production behavior testable through
explicit ports and deterministic fixtures.

## Test layers

### Domain unit tests

- Exercise taxonomy expansion, synonym normalization, and duplicate query
  removal for English and Vietnamese cohorts.
- Verify all allowed and forbidden URL-task, lead, and run transitions.
- Verify `Unobserved`, `Observed`, and `ConfirmedAbsent` remain distinct through
  normalization, classification, and serialization.
- Test role, experience, and location outcomes for positive, negative, and
  insufficient evidence.
- Test deterministic ranking and duplicate grouping with missing and
  contradictory fields.

### Adapter contract tests

Run each provider adapter against a contract covering:

- successful results and a successful zero-result response;
- rate limiting and `Retry-After`;
- provider errors, malformed payloads, and cancellation;
- pagination limits, provider quotas, and attribution metadata.

No contract test should contact the real provider.

### Infrastructure and extraction tests

- Use local mock HTTP endpoints or an injected fetch implementation for
  redirects, timeout, cancellation, transient failures, content-type handling,
  and status classification.
- Verify source policy on initial URLs, redirects, and links discovered in
  pages, including disallowed and unsafe destinations.
- Parse fixture pages for structured metadata, static HTML, malformed markup,
  empty pages, unrelated content, and multiple plausible job records.
- Keep sanitized Base.vn regression fixtures with related job links, malformed
  JSON-LD, a root `Client.pageData` assignment, HTML entities, and the
  `Thời gian ứng tuyển` deadline range; verify field-level provenance,
  description isolation, publication versus application status, normalized
  deadline/expiry, primary-post classification, safe data parsing, and omission
  of raw HTML from CLI results. These fixtures are regression evidence, not live
  captures.
- Exercise saved-discovery batch extraction through the public fetcher and
  local test-only policy. Verify sequential total-page caps, one-level job
  link traversal from reviewed career pages, policy blocks for unreviewed ATS
  hosts, link/query provenance, fetch failures, extracted lead provenance,
  and separate open, expired, closed, and unknown availability counts.
- Validate the checked-in JSON personal profile, deterministic bilingual
  role/technology combinations, per-profile budgets, and query provenance
  through discovery serialization. For the default 12-query profile, assert
  six Backend, four Software Engineer, and two Full-stack queries. Verify each
  job query has a role `intitle:`, one technology `inbody:` operator and an
  ordinary Hanoi keyword, and the language-specific job-search intent keyword
  (`jobs` or `tuyển dụng`), with no seniority keywords, negative title or
  query-level domain exclusions. Verify no seniority-specific query coverage
  is reported, and cover the three supported Full-stack title spellings. Verify the 75% recent/25% unrestricted freshness split.
  Verify visible Hanoi keyword discovery without workplace inference, and
  unchanged strict extracted job-location and remote-only verification.
  Separately test custom employer-query
  allocation and its bilingual sector coverage.
  Verify employer and job candidates stay distinct, unknown employer domains
  remain eligible, denied sources are filtered before frontier capacity, and
  strategy coverage/outcomes are reported. Cover rule-based matching for
  preferred and lower-priority technologies, full-stack roles, missing
  evidence, and availability-independent scores.
- Assert field-level provenance and exact source URL preservation.

### Orchestration integration tests

Use deterministic fake providers and fixture fetches to execute the full run:

- successful populated and successful empty searches;
- a provider failure with no results and a provider failure alongside usable
  results;
- unknown-domain discovery followed by a policy-approved focused fetch;
- duplicate postings from separate sources;
- partial extraction/parse failures;
- retry exhaustion, cancellation, and page-budget exhaustion.

Assert both lead output and the run-level outcome so failures cannot masquerade
as empty results.

## Resource-control tests

Use controllable promises and a fake clock/timer where practical:

- observe that active requests never exceed global concurrency 8 or per-host
  concurrency 1;
- verify each request is aborted by the 10-second timeout;
- prove a transient failure gets no more than 2 retries and a policy or parse
  failure gets none;
- verify `Retry-After` is honored and a new task is not scheduled during a
  host's imposed delay;
- verify no more than 100 pages are fetched and crawl depth never exceeds 2;
- cancel a run and assert no queued work starts afterward and active requests
  receive abort signals.

Tests may use lower injected limits to keep cases fast, but should also verify
that the production defaults match the declared contract.

## Acceptance fixture

Maintain a small, reviewed fixture set with at least 20 observations and
expected outcomes: target software engineering roles across the three
experience groups; unrelated roles; missing or ambiguous experience;
explicitly disqualifying evidence; multiple locations; duplicate source URLs;
cross-domain duplicate candidates; malformed pages; and at least one newly
encountered host. Include English and Vietnamese title/description examples.
For this fixed set, assert 100% agreement with expected outputs. The fixture
suite is a regression set, not evidence of real-world accuracy.

As a follow-up evaluation, label at least 100 representative live or archived
Vietnam-relevant postings with human review and report precision, recall,
classification accuracy, duplicate accuracy, and unknown-field rate. Do not
set production quality claims until this evaluation establishes a baseline.

## Test hygiene

- No real credentials, provider quota, or third-party network access in unit or
  CI tests.
- Keep HTML fixtures minimal and synthetic or appropriately licensed.
- Test error variants directly; avoid broad assertions that merely check a
  function returned an object.
- Keep ranking and taxonomy fixtures versioned so intentional behavior changes
  can be reviewed.
- Run `npm test` and `npm run typecheck` in CI; build the app with
  `npm run build`.
