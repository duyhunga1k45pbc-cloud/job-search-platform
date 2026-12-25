# Invariants and Review Decisions

These rules hold across providers and implementation modules. Tests should
assert them at the boundaries where violations could otherwise be hidden.

## Invariants

### Evidence and provenance

1. Unobserved data is not a negative fact. Only explicit source evidence can
   produce `ConfirmedAbsent`, `notSupported`, `doesNotQualify`, or
   `outOfScope`.
2. Every value used in a classification or rank has provenance that points to
   a source observation. Derived values retain links to their input evidence.
3. Preserve exact source URLs and fetch timestamps even when canonicalizing
   URLs for comparison.
4. A parser or normalizer may add a derived representation but may not
   overwrite the raw observation.
5. A duplicate group must retain each source record and the reason/confidence
   for grouping.
6. Hanoi-only matching requires job-level location evidence. Hanoi, Ha Noi,
   Hà Nội, and HN are aliases; country-only evidence or an employer's office
   location remains unknown. Explicit outside-Hanoi and remote-only leads are
   excluded from confirmed jobs and matches but retain rejection evidence.

### State and outcomes

7. State changes follow the declared transition graph; terminal outcomes do
   not silently return to active states. A retry is an explicit transition.
8. Successful empty provider results are distinct from request errors,
   policy blocks, timeouts, parse errors, cancellations, and exhausted retries.
9. A run with any usable outcomes and failures is partial, not wholly
   successful; a run with no usable search outcome is failed, not empty.
10. Processing a page does not itself imply that it contains a valid, open, or
   relevant job.

### Resource and access controls

11. Global and per-host concurrency, request timeouts, retries, redirect counts,
    crawl depth, and fetched-page totals never exceed configured budgets.
12. Cancellation stops new scheduling and aborts in-flight work promptly.
13. Requests and redirects are subject to URL safety and source-policy checks.
    A policy denial is terminal for that task and is never bypassed by retry.
14. Rate-limit delays are scoped to the provider/host that imposed them; no
    unrelated provider is globally paused without cause.
15. The engine does not fetch non-public destinations, credentials-in-URL, or
    unsupported schemes. DNS and redirect handling must not permit access to
    loopback, link-local, or private network destinations.

### Determinism and privacy

16. Identical inputs, configuration, and provider observations yield stable
    query order, duplicate grouping, and ranking order.
17. Rank explanations expose their features and do not imply confidence beyond
    the underlying evidence.
18. Logs exclude secrets and avoid full page bodies. Retained snippets are
    minimal and tied to a source URL.
19. Tests must not require live third-party services.

## Unresolved design decisions for review

1. **Location aliases:** Should additional locality aliases or a location
   normalization review process be added beyond Hanoi, Ha Noi, Hà Nội, and HN?
2. **Provider selection:** Which search providers are approved, what APIs and
   quotas are available, and what are the provider terms and attribution
   requirements?
3. **Source policy:** Who approves a newly encountered host? Is robots
   compliance alone sufficient, or is an explicit source allowlist required?
   Which source terms must be recorded and checked?
4. **Language and taxonomy ownership:** Who maintains Vietnamese and English
   synonyms, technology terms, and classification examples? How are taxonomy
   versions reviewed?
5. **Ranking:** What weights, tie-breakers, and freshness behavior are desired?
   Should jobs with unknown experience appear below otherwise equivalent known
   matches or simply carry an uncertainty marker?
6. **Duplicate threshold:** What evidence is sufficient to merge cross-domain
   postings automatically versus presenting a possible duplicate for review?
7. **Output and persistence:** Is one JSON document, JSON Lines, or a human
   readable report the primary MVP interface? Is output persisted locally, and
   if so, for how long and where?
8. **Operational limits:** Are the proposed defaults (8 global / 1 per-host
   concurrent requests, 10-second timeout, 2 retries, depth 2, 100 pages/run)
   acceptable? Should there also be a wall-clock run budget?
9. **Content retention:** What description/snippet limits and retention period
   are appropriate, including any source copyright or privacy requirements?
10. **Failure and exit contract:** Which combinations of partial failures
    should produce a non-zero process exit code for automation?

No unresolved decision should be silently encoded as a universal truth.
Implement defaults as validated configuration and document the chosen
assumptions when they are approved.
