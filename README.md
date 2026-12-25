# Job Search Platform

A configurable job discovery and extraction engine built with **Node.js and TypeScript**.

The engine helps identify relevant software engineering opportunities from public search results, extract structured job details, and rank them against a candidate's search profile. The default profile focuses on early-career backend and full-stack roles in Hanoi, Vietnam.

## Features

- **Profile-driven discovery** — generates bilingual search queries from target roles, technologies, and locations.
- **Candidate filtering and deduplication** — distinguishes individual job postings from listing pages, unrelated content, and ambiguous results.
- **Two-stage processing** — separates search discovery from page fetching and extraction, allowing saved search results to be reused without additional API calls.
- **Evidence-based matching** — scores role, seniority, location, and technology fit with explicit reasons and field-level provenance.
- **Controlled fetching** — enforces reviewed-host policies, robots directives, DNS validation, timeouts, and request budgets.
- **Structured JSON reports** — preserves candidate decisions, extraction outcomes, and uncertainty about job location and application availability.

## Architecture

```mermaid
flowchart TD
    A[Search profile] --> B[Query generation]
    B --> C[Brave Search API]
    C --> D[Classification and deduplication]
    D --> E[Saved discovery results]
    D --> F[Review candidates]
    E --> G[Public page fetching]
    G --> H[Job detail extraction]
    H --> I[Profile matching]
    I --> J[JSON job report]
```

Discovery and extraction run independently. Discovery does not fetch destination pages; extraction can consume an existing discovery report without calling Brave.

## Getting started

**Requirements:** Node.js 20+ and npm.

```bash
git clone https://github.com/duyhunga1k45pbc-cloud/job-search-platform.git
cd job-search-platform
npm ci
npm run build
```

### 1. Run a local demo

```bash
node dist/main.js --demo
```

The demo uses a deterministic mock search provider and a local HTTP fixture. No Brave API key is required.

### 2. Discover job candidates

Set your own [Brave Search API](https://api-dashboard.search.brave.com/) key locally. The following Bash commands read the key without displaying it or saving it in shell history:

```bash
read -rsp "Brave API key: " BRAVE_SEARCH_API_KEY
echo
export BRAVE_SEARCH_API_KEY

node dist/main.js --discover-only \
  --profile config/personal-search-profile.json \
  --query-budget 12 \
  --save-discovery discovered-jobs.json
```

Never commit API keys or credential files.

### 3. Extract and match saved candidates

```bash
JOB_SOURCE_TERMS_REVIEWED_HOSTS=jobs.example.com \
  node dist/main.js --extract-file discovered-jobs.json \
  --profile config/personal-search-profile.json \
  --report job-extraction-report.json --max-pages 10
```

Replace `jobs.example.com` with an actual host **only after reviewing its source terms**. Extraction checks the exact host allowlist and robots directives.

To inspect a single public job page:

```bash
JOB_SOURCE_TERMS_REVIEWED_HOSTS=jobs.example.com \
  node dist/main.js --extract-url https://jobs.example.com/jobs/123
```

## Search configuration

Edit `config/personal-search-profile.json` to customize discovery without changing source code.

| Setting | Default |
| --- | --- |
| Location | Hanoi, Vietnam |
| Role families | Backend Developer, Software Engineer, Full-stack Developer |
| Primary technologies | Python, Go/Golang, Node.js/TypeScript |
| Languages | English and Vietnamese |
| Query budget | 12 queries |
| Freshness | Past month, with 25% unrestricted |
| Discovery strategy | Job discovery; optional employer discovery |

Generated queries combine role, technology, location, and recruitment intent. Seniority is assessed downstream rather than enforced as a search keyword, improving recall.

Example:

```text
intitle:backend inbody:Python Hanoi jobs
```

Useful environment variables:

| Variable | Purpose |
| --- | --- |
| `BRAVE_SEARCH_API_KEY` | Authenticate Brave Search API requests |
| `BRAVE_SEARCH_MAX_QUERIES` | Set an upper bound on query usage |
| `BRAVE_SEARCH_FRESHNESS` | Override the configured freshness window |
| `BRAVE_SEARCH_TIMEOUT_MS` | Set search request timeout |
| `JOB_SOURCE_TERMS_REVIEWED_HOSTS` | Allow exact, reviewed source hosts |
| `PUBLIC_FETCH_REQUEST_BUDGET` | Limit public page requests |
| `PUBLIC_FETCH_MIN_REQUEST_INTERVAL_MS` | Control per-host request pacing |

The query budget can be overridden with `--query-budget` (1–100), subject to the configured API cap. Extraction accepts `--max-pages` (1–10).

## Output and matching

| Output | Contents |
| --- | --- |
| Discovery report | Query coverage, provider outcomes, eligible URLs, review candidates, employer candidates, and rejections |
| Extraction report | Extracted leads, source and application availability, location verification, match factors, and per-URL outcomes |

Results are classified using URL, title, snippet, structured metadata, and visible page evidence. Matching returns separate scores and reasons for role, seniority, location, and technology.

The engine deliberately distinguishes:

- A discovered URL from a verified job posting.
- A reachable source page from an application that is still open.
- A company's office location from a job's actual workplace.
- Missing evidence from explicit mismatch.

Uncertain candidates are retained separately for review rather than treated as confirmed Hanoi job matches.

## Project structure

```text
src/
├── application/     # Discovery and extraction use cases
├── domain/          # Models, profiles, and query generation
├── discovery/       # Result filtering and URL selection
├── extraction/      # Job classification and HTML / JSON-LD extraction
├── infrastructure/ # Search, fetching, and source policies
├── matching/       # Profile-based classification and scoring
└── main.ts         # CLI entry point

config/             # Search profiles
docs/               # Design and architecture documents
tests/              # Unit, integration, and local E2E tests
```

## Development and testing

```bash
npm run dev        # TypeScript entry point in watch mode
npm run build      # Compile TypeScript
npm run typecheck  # Strict type checking
npm test           # Run the Vitest suite
```

Tests cover query generation, URL selection, provider integration, extraction, classification, matching, request policies, and local end-to-end fixtures.

## Design documentation

- [Problem definition](docs/problem-definition.md)
- [Domain model](docs/domain-model.md)
- [Discovery model](docs/discovery-model.md)
- [Execution architecture](docs/execution-architecture.md)
- [Invariants](docs/invariants.md)
- [Testing strategy](docs/testing-strategy.md)

## Current limitations

- Extraction is sequential, with a maximum of 10 pages per run and one level of career-page traversal.
- Robots parsing and fallback HTML extraction are intentionally limited; source terms require manual review.
- Search snippets and page metadata may be incomplete or stale.
- There is no concurrent scheduler, persistent database, or live-provider smoke test.

The project is a CLI-based discovery and extraction tool, not a guarantee that a job listing is current or that an application will be accepted.
