# Discovery Model

Discovery combines query generation, provider results, and narrowly scoped
follow-up fetches. It is intentionally bounded; it is not a general-purpose
search engine or an unrestricted crawler.

## Query engine

The taxonomy owns the controlled terms and mappings used by discovery and
matching:

- role family: software engineering and explicitly approved specializations;
- seniority: intern, fresher/entry-level, and junior;
- language: English and Vietnamese variants;
- location: Vietnam scope and strict Hanoi targeting, using Hanoi, Ha Noi,
  Hà Nội, and HN aliases;
- optional terms: employment type and technology synonyms when configured.

Query expansion is deterministic and traceable. Each job query combines one
role-title operator, one
`inbody:` preferred technology, and one ordinary Hanoi location keyword
(`Hanoi` or `Hà Nội`), plus the language-specific job-search intent keyword
(`jobs` or `tuyển dụng`). Backend queries use
the broad `intitle:backend` operator. Full-stack queries use `intitle:full` to
cover fullstack, full-stack, and full stack titles. English and Vietnamese
variants are emitted separately. No positive seniority keywords or negative
title exclusions are generated; seniority is evaluated from result and job
evidence downstream. Generated job intents omit seniority, so the report
does not claim seniority-specific query coverage. The complete validated domain denylist is applied
locally to result URLs and is not placed in query text.

Both job and employer queries target Hanoi. The default profile allocates all
12 searches to job discovery: six Backend, four Software Engineer, and two
Full-stack queries, each in English and Vietnamese as configured. Full-stack
appears as a secondary rotating role family after the higher-priority Backend
combinations. Custom profiles may allocate some of their budget to
employer discovery, whose queries target software, SaaS, fintech,
cybersecurity, and technology employers. Allocation and query generation are
deterministic; the report shows planned and executed counts and outcomes per
strategy.

Employer query observations become distinct employer candidates unless their
title and URL clearly identify an individual posting, in which case they are
routed to job candidates. Candidate records preserve their domain, sector
evidence, title/snippet, and all query observations. Previously unknown
employer domains may be retained when they have positive company or
career-page evidence; ambiguous domains remain in review and are not fetched.

The shared URL frontier reserves candidate capacity for both strategies in
proportion to their planned query counts. This prevents a large volume of job
results from consuming the entire frontier before employer candidates are
considered. Duplicate URLs across strategies consume one frontier slot while
retaining both strategies' provenance.

## Search provider port

Conceptually, a provider accepts a query, a page/cursor limit, and an abort
signal and returns one of:

- `success` with zero or more result observations and pagination metadata;
- `rateLimited` with optional retry-after information;
- `unavailable` or `requestFailed` with a typed reason;
- `cancelled`.

A successful zero-result response is the only empty-search outcome. Errors
must never be converted into a successful empty list. Provider adapters own
their documented API or search interface, quotas, attribution requirements,
and terms-of-service constraints. Use official APIs when available and
permitted. Do not rely on scraping a provider's interface without review.

The provider contract should normalize only the result facts it actually
observes: result URL, displayed title/snippet, provider identity, query, and
provider observation time. Snippets are discovery evidence, not canonical job
fields.

## URL frontier and focused crawling

The frontier is an in-memory priority queue for one run. Each task records
canonical comparison URL, exact discovered URL, discovery source, depth,
priority, host, attempts, next eligible time, and state.

Seed inputs:

1. Search-provider results.
2. Explicitly configured seed URLs.
3. Job-detail links extracted from reviewed employer career pages, subject to
   the shared page budget.

Scheduling rules:

- Deduplicate queued and active tasks by canonical comparison URL.
- Prioritize direct search results with job-like titles/snippets over
  navigation links; use FIFO as a stable tie-breaker.
- Fetch only public HTTP(S) URLs and reject credentials, unsupported schemes,
  unsafe destinations, and policy-disallowed URLs.
- Recheck policy after redirects and before following discovered links.
- Extract only links with job-detail URL patterns (including supported ATS
  paths); do not crawl arbitrary site navigation or paginate.
- The current sequential batch workflow is capped at 10 pages total, including
  career pages and linked postings. It traverses one link level only.

Search result domains previously unknown to the application are candidates for
discovery, not automatic permission to crawl. Each candidate host is checked
against the configured source policy, robots directives, and applicable
provider/source constraints before fetching. Discovery classifies each result
as a direct `jobDetail`, `companySpecificATS`, `jobBoardPosting`, `jobListing`,
`careerPage`, `employerWebsite`, non-job category (`newsArticle`, `forum`,
`encyclopedia`, or `directory`), or `unknown` from URL structure, title, and
snippet evidence.

Job Discovery requires positive target-role and recruitment evidence.
Individual job-board postings may qualify alongside direct-employer and ATS
postings; listing pages remain separate and are not extracted as individual
jobs. Discovery groups likely duplicates only when their normalized titles
contain matching role and explicit employer attribution and their nontrivial
snippets match. Groups with multiple URLs on the same host or multiple direct
employer postings remain separate. The preferred source in a group is direct
employer, then ATS, then job board. Each observation preserves its original
URL and query. Snippet-based matching is preliminary, not proof of a shared
requisition ID. Employer Discovery requires positive company or
career-page evidence. News, forums, encyclopedias, directories, courses,
tutorials, and unrelated roles remain excluded. Vexere's careers
subdomain and careers title count as career-page evidence; newspaper domains
and article routes do not become employer candidates because they mention a
company or technology.

Candidates without enough positive evidence are placed in `reviewCandidates`,
not the primary URL frontier. Each category or eligibility decision retains
the supporting URL/title/snippet value, source URL, and originating query ID.
Discovery deduplicates results and ranks eligible candidates before applying
the strategy-specific frontier capacity. All individual postings receive the
same base score regardless of source category; source preference is used only
within likely duplicate groups. The score prioritizes backend roles,
Intern/Fresher seniority, Hanoi evidence, and preferred technologies. Rejected
records retain category, reasons, counts, and field-level provenance. The
profile denylist remains an additional explicit exclusion, not the sole
precision mechanism.

Discovery uses a normalized Hanoi keyword in title or snippet as preliminary
eligibility evidence, without requiring an explicit job-location phrase.
Discovery does not infer or reject workplace locations or remote-only work.
Results without visible Hanoi keywords remain review candidates, even when
the search query targets Hanoi. Location hints and original text are retained
with provenance; job-level location and remote-work eligibility must be
verified after extraction.
After extraction, only job-level evidence can confirm Hanoi. Country-only
location, a Hanoi office mentioned in employer context, or an unknown location
does not qualify as a confirmed match. Explicit outside-Hanoi and remote-only
leads are excluded from `jobs` and `matches`, retained in
`locationRejectedJobs`, and counted separately. Unknown-location leads are
retained in `unverifiedLocationJobs`. JSON-LD `jobLocationType` can establish
telecommute evidence; HTTP success and employer office locations cannot
establish job location.

## Source policy and rate limits

The request policy layer evaluates each outbound request, redirect, and
follow-on URL. It considers scheme/destination safety, configured source rules,
robots directives where applicable, source terms, rate limits, and run budgets.
When policy cannot be established or access is disallowed, record a policy
outcome and skip the request rather than attempting to bypass controls.

Rate limits are per provider and per host. Honor `Retry-After` where present;
otherwise use bounded exponential backoff with jitter. Do not retry policy
denials, invalid URLs, non-retryable client errors, or parse failures as if
they were transient network errors.

## Outcomes and reporting

Record independent outcomes at provider, query, URL-task, fetch, and parse
levels. A run can therefore state, for example, “two queries succeeded with no
results; one provider failed; three pages were blocked by policy; five pages
were parsed.” The run summary must retain these distinctions.

See [execution architecture](./execution-architecture.md) for cancellation,
retry, and concurrency controls and [invariants](./invariants.md) for
non-negotiable behavior.
