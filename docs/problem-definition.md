# Problem Definition

## Objective

Discover and rank public Software Engineering Intern, Fresher, and Junior job
opportunities in Vietnam. The initial personal profile is strictly limited to
jobs whose job-level evidence confirms Hanoi. The engine should find postings on configured known sources and
on relevant websites that were not configured in advance.

The engine produces evidence-backed job leads for a person to review. It does
not apply for jobs, contact employers, or claim that a posting is current merely
because a search result exists.

## Users and output

The initial user is a job seeker who wants a reviewable, ranked list rather
than a fully automated application service. A run returns:

- normalized job leads and their source URLs;
- role, experience, and location assessments, including `unknown` where
  evidence is insufficient;
- extraction provenance and the time each source was observed;
- a run summary that distinguishes successful empty searches from failed or
  partial work.

The MVP is a single-process Node.js command-line application. Results are
available as structured output (JSON); durable history and cross-run tracking
are outside the initial scope.

## Scope

### In scope

- Three target experience groups: intern, fresher/entry-level, and junior.
- Software engineering roles and explicitly configured synonyms, including
  English and Vietnamese query variants.
- Vietnam as the initial country scope, with strict Hanoi-only job matching.
- Search-provider results, configured seed URLs, and bounded same-site
  navigation to relevant job listings.
- Static public HTML and structured metadata that can be fetched without
  authentication or browser execution.
- Normalization, evidence-aware classification, deduplication, ranking, and
  explicit reporting of partial and failed work.

### Out of scope

- Applying, messaging, account creation, login-only content, or paywall access.
- Bypassing robots directives, source terms, rate limits, or anti-bot controls.
- Browser automation, JavaScript rendering, CAPTCHA solving, or stealth
  techniques.
- A web application, database, ORM, Redis, distributed workers, or AI service.
- A guarantee of completeness, freshness, or coverage of the entire public web.

## Operating assumptions

1. A search provider is the primary way to discover previously unknown
   websites. The engine does not attempt an unbounded crawl of the public web.
2. A search result is a discovery hint, not proof that its destination is a job
   posting or that the posting remains open.
3. The default profile is Hanoi-only. Hanoi, Ha Noi, Hà Nội, and HN are accepted
   aliases. Explicit outside-Hanoi and remote-only jobs are excluded from
   confirmed jobs and matches; missing or ambiguous location evidence remains
   unknown and is reported separately. An employer's Hanoi office does not
   establish the job location.
4. Missing evidence is not evidence of absence. For example, an unmentioned
   degree requirement is not classified as “no degree required.”
5. Access policy and request budget take precedence over discovery coverage.
   The engine skips sources it cannot access compliantly.

## Proposed MVP acceptance criteria

These are testable initial thresholds, not claims about live-web coverage:

1. The query generator emits at least one query for each of the three target
   experience groups in both English and Vietnamese (at least six queries),
   targets Hanoi for both discovery strategies and removes duplicate queries.
2. A deterministic end-to-end fixture run processes at least 20 mocked search
   and HTML observations, including target roles, unrelated roles, ambiguous
   experience, duplicate postings, and at least one previously unconfigured
   host. Every fixture has the expected classification and run outcome.
3. The run output preserves the fetched source URL and field-level provenance
   for every extracted value; absent evidence remains `unknown` unless the
   source explicitly states absence.
4. With configured defaults, no run exceeds 8 concurrent HTTP requests
   globally, 1 request per host, 10 seconds per request, 2 retries after the
   initial attempt, 5 redirects per request, or 100 fetched pages. Cancellation
   stops scheduling and aborts in-flight fetches.
5. A successful provider response with zero results is reported as an empty
   result. Provider, fetch, parse, and policy failures are reported separately
   and cannot be rendered as an empty result.
6. Ranking is deterministic for the same input and configuration, and target
   postings with stronger role, experience, and location evidence rank ahead
   of otherwise equivalent weaker matches.
7. Automated tests verify Hanoi aliases, country-only unknowns, outside-Hanoi
   and remote-only exclusions, and keep location rejection counts separate.
8. Automated tests use fixtures or local mock HTTP endpoints; the test suite
   does not depend on third-party websites or credentials.

## Success measures after the MVP

Evaluate the engine against a manually labeled sample of at least 100
Vietnam-relevant postings. Report, rather than hide, target-role precision and
recall, experience classification accuracy, duplicate-group accuracy, source
coverage, and the proportion of records with unknown fields. Agree on minimum
production thresholds after establishing this baseline.

## Review decisions

See [unresolved design decisions](./invariants.md#unresolved-design-decisions-for-review).
In particular, confirm location aliases and strict matching semantics, supported providers,
source allow/deny policy, output format, and ranking weights before implementing
the MVP.
