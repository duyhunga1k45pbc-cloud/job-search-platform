# Domain Model

The domain model describes observations and decisions separately. A job lead
is a conclusion assembled from one or more source observations; it is not the
same thing as a URL, a search result, or a single HTML fetch.

## Core concepts

| Concept | Meaning |
| --- | --- |
| `SearchRun` | One bounded execution with a configuration snapshot, start/end times, cancellation state, counters, and per-provider outcomes. |
| `PersonalSearchProfile` | Validated roles, seniorities, technology tiers, strict Hanoi-only location constraint, domain denylist, and a hard query budget used by discovery and matching. |
| `SearchQuery` | A job- or employer-discovery query with an explicit strategy, language, Hanoi targeting, and optional Brave freshness window. Job intents retain role/technology; seniority is classified downstream, and the local domain denylist is not embedded in query text. Employer intents retain sector groups. |
| `SearchObservation` | A provider's result for a query, including result URLs and provider metadata. |
| `SearchResultCategory` | Positive-evidence classification of a result as a job detail, career page, employer site, company-specific ATS, aggregator, news, forum, encyclopedia, directory, or unknown. |
| `ReviewCandidate` | An ambiguous result that remains visible with reasons and query/field provenance but does not consume primary frontier capacity. |
| `EmployerCandidate` | A distinct employer-domain or career-page candidate with positive company/career evidence, sector evidence, and originating query observations. It is not a job lead or a fetch authorization. |
| `UrlTask` | A normalized URL in the frontier, its source, priority, crawl depth, attempt count, and lifecycle state. |
| `PageObservation` | A fetch attempt and response (or failure), timestamp, status, content type, final URL, and policy decision. |
| `JobLead` | A normalized candidate posting with independent role, experience, and location assessments. |
| `SourceRecord` | A URL-level record linked to a lead, retaining the exact observed URL and extraction evidence. |
| `SourceAvailability` | The verification outcome for a source URL, independent from a posting's application availability. |
| `DuplicateGroup` | A reversible relation between likely representations of the same job; it does not erase source records. |

## Evidence and missing data

Every extracted field uses a three-state evidence model:

- **Unobserved**: the source did not supply usable evidence. This includes
  unmentioned, missing, or unparsable fields.
- **Observed(value)**: the source supplied a value, including explicit values
  such as “remote” or “no degree required.”
- **ConfirmedAbsent**: the source explicitly states that a fact or requirement
  is absent, such as “no experience required.” This is not equivalent to an
  empty field.

Conceptually:

```text
Evidence<T> =
  | Unobserved
  | Observed { value: T, provenance: Provenance }
  | ConfirmedAbsent { statement: string, provenance: Provenance }
```

For each value, provenance records at least the source URL, observation time,
extraction method (for example JSON-LD, Base.vn embedded data, metadata, or a
named HTML rule), and a selector or evidence snippet where available. Snippets
should be minimal and avoid retaining unrelated page content.

## Job lead shape

The implementation should model, validate, and serialize a lead with fields
equivalent to:

| Field | Type/meaning |
| --- | --- |
| `leadId` | Stable within a run; derived from the canonical posting identity, not from mutable title text alone. |
| `title` | `Evidence<string>`; preserve the observed title before normalization. |
| `employer` | `Evidence<string>`; do not infer an employer from a domain name. |
| `description` | `Evidence<string>` or a bounded normalized text representation. |
| `location` | `Evidence<Location>`; job-level city/region and remote/hybrid/on-site evidence. Employer office metadata is not job-location evidence. |
| `employmentType` | `Evidence<EmploymentType>` such as internship or full-time. |
| `experienceRequirement` | `Evidence<ExperienceRequirement>` with ranges, explicit entry-level wording, or explicit lack of requirement. |
| `postedAt` / `expiresAt` | `Evidence<DateTime>`; retain parse uncertainty rather than inventing a date. |
| `applicationDeadline` | `Evidence<DateTime>` with source provenance; an unavailable or unparsable date remains unknown. |
| `publicationStatus` | `Evidence<published | unpublished>`; a publication date may support `published` but says nothing about whether applications remain open. |
| `availability` | `Evidence<open | expired | closed>`; unknown is represented by `Evidence`'s unknown state. |
| `sourceRecords` | One or more source URLs and their page observations. |
| `classification` | Software-engineering assessment and evidence references. |
| `match` | Experience and location assessments plus deterministic rank features. |
| `lifecycle` | Current lead state and transition history for this run. |

Use explicit enumerated outcomes rather than booleans:

- Role classification: `supported`, `notSupported`, `insufficientEvidence`.
- Experience fit: `qualifies`, `doesNotQualify`, `unknown`.
- Location verification: `confirmedHanoi`, `outsideHanoi`, `remoteOnly`, `unknown`.

The reason and evidence references accompany each decision. `notSupported`,
`doesNotQualify`, and `outOfScope` require positive contradictory evidence;
unobserved fields produce `insufficientEvidence` or `unknown`.
Hanoi aliases are Hanoi, Ha Noi, Hà Nội, and HN. Only `confirmedHanoi` jobs
enter the report's confirmed `jobs` and `matches`; unknown jobs are separated
from explicitly outside-Hanoi or remote-only leads. Both discovery query
strategies target Hanoi, but search-result location evidence is preliminary:
job-level location must be verified after extraction.

Publication status and application availability are independent. HTTP 200 and
an Apply button do not prove a posting is open. An explicit application status
or a usable deadline may support open/expired; a publication date alone only
supports `publicationStatus: published`.

Search freshness is also independent from source and application availability.
Each query records its Brave freshness window (`pd`, `pw`, `pm`, `py`, or a
date range); `null` means that query is unrestricted. A profile reserves a
configurable share of its query budget for unrestricted searches. Freshness
limits which search results Brave returns, but neither a recent result nor its
snippet verifies that the page still exists or that applications are open.

The profile's domain denylist applies locally to result hostnames before
frontier enqueue; domains are not excluded in query text. Recruitment platforms
are not blanket-denylisted: individual board postings are distinct from job
listing pages and non-job content. Preliminary rejection uses the result URL,
title, and snippet, but only treats explicit evidence as negative: unmentioned
seniority or location stays uncertain and does not by itself reject a
candidate. Rejections retain their reason and query provenance. Known ATS
hostnames are classified separately from job-board postings.

Discovery applies a configurable strategy allocation (default two thirds job
discovery and one third employer discovery). A 12-query run therefore plans
eight job queries and four employer queries. Employer sectors include software,
SaaS, fintech, cybersecurity, and technology; bilingual query provenance is
preserved. Employer candidates remain distinct from job candidates and may be
classified as `careerPage`, `employerWebsite`, or `unknown`. Unknown employer
domains remain eligible for review and are never trusted solely because they
were discovered.

In the current batch slice, only career-page candidates are traversed. Job
links carry both the originating search observations and a link observation
containing the career-page URL, observation time, and anchor text. The batch
page budget is shared across job candidates, career pages, and linked jobs;
traversal is sequential and stops after one link level. Every fetched seed or
link is rechecked by the same reviewed-host, robots, redirect, DNS, timeout,
and response-size policy.

Source verification reports `available`, `notFound` (HTTP 404), `gone` (HTTP
410), `unavailable`, `blocked`, or `unverified`. A completed 404/410 check is
an explicit source state, not an extraction outcome or an application status.
Extraction outcome (`notAttempted`, `success`, `empty`, or `failure`) is
reported separately. Batch URL results also report application availability
separately; it remains `unknown` whenever the source cannot be verified or
extraction provides no explicit status or usable deadline.

## Lifecycle and state transitions

### URL task

```text
discovered -> queued -> fetching -> fetched
                   ^       |
                   |       +-> retryScheduled -> queued
                   |       +-> blockedByPolicy
                   |       +-> permanentFailure
                   |       +-> cancelled
                   +---------- retry budget remains
```

`fetched` means the request completed and a response was observed; it does not
mean the response contains a job or was parseable. A redirect creates an
observation of the final URL and is subject to redirect limits and policy
revalidation.

### Lead processing

```text
candidate -> extracted -> normalized -> classified -> matched
                                      \-> rejected
```

Any stage can end in `processingFailure` with a stage-specific reason. A lead
that is a duplicate is linked to a `DuplicateGroup`; it is not silently
discarded. Reprocessing an observation creates new evidence and decisions
instead of overwriting its original provenance.

### Search run

```text
created -> running -> completed
                   \-> completedWithFailures
                   \-> failed
                   \-> cancelled
```

`completed` may include successful empty queries. `completedWithFailures`
means some work produced usable outcomes but at least one provider, fetch, or
processing task failed. `failed` means no usable search outcome was obtained.
Cancellation is distinct from failure.

## Identity and deduplication

1. Normalize safe URL syntax and remove fragments and known tracking parameters
   for comparison; preserve the exact source URL separately.
2. Identical canonical posting URLs are strong duplicate candidates.
3. Cross-URL candidates may be grouped using normalized title, employer,
   location, and description fingerprints. Missing fields are not treated as
   matching values.
4. Similarity-based groups retain their confidence and supporting fields for
   review. They do not merge source records irreversibly.
5. Stable identity across runs and the exact fingerprint policy are unresolved
   until persistence requirements are agreed.

## Ranking

Ranking is a transparent ordering, not a claim of suitability. The MVP should
expose separate role, experience, and location contributions, with evidence
references and stable tie-breakers. Contradictory evidence can disqualify a
lead; missing evidence must not be assigned a negative value by implication.
The current profile matcher reports rule-based role, seniority, location, and
technology points with an evidence explanation for each factor. Unknown factors
award no points but are not negative matches. Preferred technology evidence
outranks lower-priority technology evidence; mentioning a lower-priority
language does not exclude a job. Application availability is not part of the
match score.
