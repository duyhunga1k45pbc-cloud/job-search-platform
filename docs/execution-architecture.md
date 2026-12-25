# Execution Architecture

## Shape

Use a modular monolith: one Node.js process, one invocation-scoped run context,
and modules separated by domain responsibility. Dependencies point inward:
infrastructure implements ports consumed by application orchestration; domain
types and rules do not import provider, filesystem, or HTTP implementations.

```text
src/
  main.ts                 explicit composition root and process entry point
  domain/                 taxonomy, evidence, lead, classification, transitions
  discovery/              query generation, provider port, frontier, scheduler
  extraction/             parsing, field extraction, normalization
  matching/               role/experience/location decisions, dedupe, ranking
  application/            run orchestration and outcome aggregation
  infrastructure/         fetch, provider adapters, policy, output, logging
tests/
```

The existing scaffold currently has `domain`, `discovery`, and
`infrastructure` directories. The other boundaries above are proposed module
directories, not a requirement to create empty folders before implementation.
No framework, database, ORM, Redis, browser runtime, or dependency injection
container is needed.

## Composition root

`src/main.ts` is the only composition root. It should:

1. Parse and validate configuration with Zod, including limits, location
   preference, provider selection, seeds, and output mode.
2. Construct the HTTP client wrapper using the Node.js global `fetch`, then
   construct provider, policy, extraction, matching, and output adapters.
3. Pass explicit dependencies to a single run orchestrator; do not use
   service-locator globals or a container.
4. Register process cancellation handling and invoke the orchestrator.
5. Emit a typed run result and set a non-zero exit status only for defined
   operational failures. A partial run remains distinguishable from a clean
   empty run in both output and exit/report semantics.

Configuration is snapshotted at run start so results can identify the
taxonomy/configuration version used. Secrets, if a future provider requires
them, are read from the environment and never logged.

## Run pipeline

1. Validate configuration and create a `SearchRun`.
2. Allocate the query budget between job discovery and employer discovery
   (default 12:0 within a 12-query run) and generate deterministic bilingual
   queries for the selected strategies.
3. Invoke the provider sequentially under its query budget and retain separate
   outcomes and coverage for each strategy.
4. Classify each search result using URL/title/snippet evidence. Reject
   unsupported sources, retain ambiguous candidates in a review collection,
   and rank positive job/employer candidates before applying strategy-specific
   frontier capacity.
5. In batch mode, enqueue job candidates and reviewed career-page candidates
   into the shared bounded frontier. After a successful career-page fetch,
   extract job-detail links and enqueue them at depth 1 only.
6. Parse static HTML/structured metadata and attach field-level provenance.
7. Normalize candidate values without erasing raw evidence.
8. Classify role, experience, and location; group duplicates; rank matches.
9. Aggregate per-stage outcomes and emit JSON results plus concise operational
   logs to stderr.

The default execution keeps run state in memory and emits results to stdout.
Persistence, resumable jobs, and cross-run deduplication require a separate
decision.

## Concurrency, timeout, cancellation, and retries

Proposed future scheduler defaults (not implemented in the current sequential
vertical slice):

| Control | Default | Rule |
| --- | ---: | --- |
| Global HTTP concurrency | 8 | Never exceed the run-wide semaphore. |
| Per-host concurrency | 1 | Enforce in addition to global concurrency. |
| Request timeout | 10 seconds | Each attempt has its own abortable deadline. |
| Retries | 2 | Maximum retries after the initial attempt; retry only transient failures. |
| Redirects | 5 | Revalidate destination policy for every redirect. |
| Fetched page budget | 100 | Stop scheduling pages when the run budget is exhausted. |
| Crawl depth | 2 | Search result/seed is depth 0; limit follow-on links accordingly. |

The scheduler owns limits and attempt accounting; individual adapters must not
create unbounded parallel work. Combine a run-level `AbortSignal` with a
per-request timeout signal. On SIGINT/SIGTERM, stop accepting new tasks, abort
in-flight fetches, mark remaining tasks `cancelled`, and emit a cancelled run
summary.

Retry only timeouts, connection resets, selected transient server responses,
and rate limits after the applicable delay. Respect `Retry-After`; otherwise
use capped exponential backoff with jitter. A retry consumes the same bounded
attempt and run budgets. Do not retry parsing, validation, policy, or
non-retryable client failures. Exhausted retries become explicit terminal
outcomes.

The current batch workflow instead processes one URL at a time and enforces a
maximum of 10 total pages per run. It reserves a page slot for a linked posting
when reviewed career pages are supplied, applies the same public request policy
to every seed and link, and does not recurse beyond that first link level.
Unknown employer domains are retained in discovery output but are not fetched
unless their hosts are reviewed by the request policy.

## Extraction and HTTP

Use native `fetch` behind a small infrastructure port for timeout, redirect,
request-budget, policy, and outcome handling. Keep provider-specific HTTP
behavior in provider adapters. Static HTML parsing may use a small parser
dependency selected during implementation; it must not execute page scripts.
Validate untrusted structured data and configuration at module boundaries
with Zod. Do not add a browser or HTTP-client dependency unless an evaluated
requirement justifies it.

## Observability and failure semantics

Each run has a run ID and emits structured stage events/counters to stderr:
queries attempted/succeeded/empty/failed, URLs queued/fetched/blocked/failed,
leads extracted/classified/deduplicated, retries, and cancellation. Avoid
logging full page bodies or secrets.

Represent provider failure, HTTP failure, policy block, parse failure,
validation failure, and successful empty result as distinct typed outcomes.
The output includes partial results and failure counts when some work succeeds.
Do not silently substitute defaults or an empty result for an error.

## Output contract

The MVP output is a versioned JSON document on stdout containing the run
summary, leads, source records, assessments, provenance, and per-stage
outcomes. Operational logs go to stderr so stdout remains machine-readable.
The exact output schema and whether JSON Lines is preferable are unresolved
review decisions.
