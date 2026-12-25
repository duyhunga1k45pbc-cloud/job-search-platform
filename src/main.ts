import { readFile, writeFile } from "node:fs/promises";
import { runDiscoveryOnly } from "./application/run-discovery-only.js";
import {
  parseDiscoveryBundle,
  runBatchExtraction,
} from "./application/run-batch-extraction.js";
import { createSingleUrlExtractor } from "./application/extract-single-url.js";
import { runSearch } from "./application/run-search.js";
import {
  loadSearchProfile,
  validateSearchProfile,
} from "./domain/search-profile.js";
import type { PersonalSearchProfile } from "./domain/models.js";
import { createMockSearchProvider } from "./discovery/search-provider.js";
import {
  createBraveSearchProvider,
  type BraveSearchParameters,
  type BraveSearchProviderOptions,
} from "./infrastructure/brave-search-provider.js";
import { startLocalFixtureServer } from "./infrastructure/local-fixture-server.js";
import { fetchLocalFixturePage } from "./infrastructure/native-fetch.js";
import {
  createPublicRequestPolicy,
} from "./infrastructure/public-request-policy.js";
import type { PublicPageFetcherOptions } from "./infrastructure/public-page-fetcher.js";

function braveProviderFromEnvironment(queryBudget: number) {
  const parameters: BraveSearchParameters = {};
  const country = process.env.BRAVE_SEARCH_COUNTRY;
  const uiLang = process.env.BRAVE_SEARCH_UI_LANG;
  const count = process.env.BRAVE_SEARCH_COUNT;
  const offset = process.env.BRAVE_SEARCH_OFFSET;
  const safeSearch = process.env.BRAVE_SEARCH_SAFESEARCH;
  const freshness = process.env.BRAVE_SEARCH_FRESHNESS;

  if (country !== undefined) parameters.country = country;
  if (uiLang !== undefined) parameters.uiLang = uiLang;
  if (count !== undefined) parameters.count = Number(count);
  if (offset !== undefined) parameters.offset = Number(offset);
  if (
    safeSearch === "off" ||
    safeSearch === "moderate" ||
    safeSearch === "strict"
  ) {
    parameters.safeSearch = safeSearch;
  } else if (safeSearch !== undefined) {
    throw new Error("BRAVE_SEARCH_SAFESEARCH must be off, moderate, or strict.");
  }
  if (freshness !== undefined) parameters.freshness = freshness;

  const providerOptions: BraveSearchProviderOptions = { parameters };
  const timeoutMs = process.env.BRAVE_SEARCH_TIMEOUT_MS;
  const maxQueries = process.env.BRAVE_SEARCH_MAX_QUERIES;
  if (timeoutMs !== undefined) providerOptions.timeoutMs = Number(timeoutMs);
  providerOptions.maxQueries =
    maxQueries === undefined ? queryBudget : Number(maxQueries);

  return createBraveSearchProvider(providerOptions);
}

function publicPageFetcherOptionsFromEnvironment(): PublicPageFetcherOptions {
  const reviewedHosts = (process.env.JOB_SOURCE_TERMS_REVIEWED_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter((host) => host.length > 0);
  const options: PublicPageFetcherOptions = {
    policy: createPublicRequestPolicy(reviewedHosts),
  };
  const environmentLimits: Array<
    [string, keyof Pick<
      PublicPageFetcherOptions,
      | "timeoutMs"
      | "maxResponseBytes"
      | "maxRedirects"
      | "requestBudget"
      | "minRequestIntervalMs"
    >]
  > = [
    ["PUBLIC_FETCH_TIMEOUT_MS", "timeoutMs"],
    ["PUBLIC_FETCH_MAX_RESPONSE_BYTES", "maxResponseBytes"],
    ["PUBLIC_FETCH_MAX_REDIRECTS", "maxRedirects"],
    ["PUBLIC_FETCH_REQUEST_BUDGET", "requestBudget"],
    ["PUBLIC_FETCH_MIN_REQUEST_INTERVAL_MS", "minRequestIntervalMs"],
  ];
  for (const [environmentName, optionName] of environmentLimits) {
    const value = process.env[environmentName];
    if (value !== undefined) {
      options[optionName] = Number(value);
    }
  }
  return options;
}

interface CliOptions {
  demo: boolean;
  discoveryOnly: boolean;
  extractUrl?: string;
  extractFile?: string;
  saveDiscovery?: string;
  reportFile?: string;
  maxPages?: number;
  profilePath?: string;
  queryBudget?: number;
}

function parseCliOptions(argv: readonly string[]): CliOptions {
  const options: CliOptions = { demo: false, discoveryOnly: false };
  const seen = new Set<string>();
  const valueOptions = new Set([
    "--extract-url",
    "--extract-file",
    "--save-discovery",
    "--report",
    "--max-pages",
    "--profile",
    "--query-budget",
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (seen.has(argument)) {
      throw new Error(`Option ${argument} may only be specified once.`);
    }
    seen.add(argument);
    if (argument === "--demo") {
      options.demo = true;
      continue;
    }
    if (argument === "--discover-only") {
      options.discoveryOnly = true;
      continue;
    }
    if (!valueOptions.has(argument)) {
      throw new Error(`Unknown option: ${argument}`);
    }

    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`${argument} requires a value.`);
    }
    index += 1;
    if (argument === "--extract-url") options.extractUrl = value;
    else if (argument === "--extract-file") options.extractFile = value;
    else if (argument === "--save-discovery") options.saveDiscovery = value;
    else if (argument === "--report") options.reportFile = value;
    else if (argument === "--profile") options.profilePath = value;
    else if (argument === "--max-pages") {
      const maxPages = Number(value);
      if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 10) {
        throw new Error("--max-pages must be an integer from 1 through 10.");
      }
      options.maxPages = maxPages;
    } else if (argument === "--query-budget") {
      const queryBudget = Number(value);
      if (!Number.isInteger(queryBudget) || queryBudget < 1 || queryBudget > 100) {
        throw new Error("--query-budget must be an integer from 1 through 100.");
      }
      options.queryBudget = queryBudget;
    }
  }

  const modeCount = [
    options.demo,
    options.discoveryOnly,
    options.extractUrl !== undefined,
    options.extractFile !== undefined,
  ].filter(Boolean).length;
  if (modeCount > 1) {
    throw new Error(
      "Choose only one of --demo, --discover-only, --extract-url, or --extract-file.",
    );
  }
  if (options.saveDiscovery !== undefined && !options.discoveryOnly) {
    throw new Error("--save-discovery can only be used with --discover-only.");
  }
  if (
    (options.reportFile !== undefined || options.maxPages !== undefined) &&
    options.extractFile === undefined
  ) {
    throw new Error("--report and --max-pages require --extract-file.");
  }
  if (options.extractFile !== undefined && options.reportFile === undefined) {
    throw new Error("--extract-file requires --report for the output JSON report.");
  }
  if (
    options.profilePath !== undefined &&
    !options.discoveryOnly &&
    options.extractFile === undefined
  ) {
    throw new Error("--profile can only be used with --discover-only or --extract-file.");
  }
  if (options.queryBudget !== undefined && !options.discoveryOnly) {
    throw new Error("--query-budget can only be used with --discover-only.");
  }
  return options;
}

async function profileFromOptions(
  options: CliOptions,
  applyProviderBudget = false,
): Promise<PersonalSearchProfile> {
  const profile = await loadSearchProfile(
    options.profilePath ?? "config/personal-search-profile.json",
  );
  let queryBudget = options.queryBudget ?? profile.queryBudget;
  const providerBudget = applyProviderBudget
    ? process.env.BRAVE_SEARCH_MAX_QUERIES
    : undefined;
  if (providerBudget !== undefined) {
    const parsedBudget = Number(providerBudget);
    if (!Number.isInteger(parsedBudget) || parsedBudget < 1 || parsedBudget > 100) {
      throw new Error("BRAVE_SEARCH_MAX_QUERIES must be an integer from 1 through 100.");
    }
    queryBudget = Math.min(queryBudget, parsedBudget);
  }
  const freshnessWindow = applyProviderBudget
    ? process.env.BRAVE_SEARCH_FRESHNESS
    : undefined;
  return validateSearchProfile({
    ...profile,
    queryBudget,
    ...(freshnessWindow === undefined
      ? {}
      : {
          querySelection: {
            ...profile.querySelection,
            freshnessWindow,
          },
        }),
  });
}

async function main(): Promise<void> {
  const options = parseCliOptions(process.argv.slice(2));

  if (options.extractUrl !== undefined) {
    const result = await createSingleUrlExtractor(
      publicPageFetcherOptionsFromEnvironment(),
    )(options.extractUrl);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (
      result.fetch.status !== "fetched" ||
      result.extraction.status === "failure"
    ) {
      process.exitCode = 1;
    }
    return;
  }

  if (options.extractFile !== undefined) {
    const discoveryText = await readFile(options.extractFile, "utf8");
    const discovery = parseDiscoveryBundle(discoveryText);
    const report = await runBatchExtraction({
      discoveredUrls: discovery.discoveredUrls,
      employerCandidates: discovery.employerCandidates,
      fetcher: publicPageFetcherOptionsFromEnvironment(),
      profile: await profileFromOptions(options),
      ...(options.maxPages === undefined ? {} : { maxPages: options.maxPages }),
    });
    const reportText = `${JSON.stringify(report, null, 2)}\n`;
    await writeFile(options.reportFile!, reportText, "utf8");
    process.stdout.write(reportText);
    if (report.status !== "completed") process.exitCode = 1;
    return;
  }

  if (options.discoveryOnly) {
    const profile = await profileFromOptions(options, true);
    const result = await runDiscoveryOnly({
      provider: braveProviderFromEnvironment(profile.queryBudget),
      profile,
    });
    if (options.saveDiscovery !== undefined) {
      await writeFile(
        options.saveDiscovery,
        `${JSON.stringify(result, null, 2)}\n`,
        "utf8",
      );
    }
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (result.run.status === "failed" || result.run.status === "completedWithFailures") {
      process.exitCode = 1;
    }
    return;
  }

  const fixtureServer = options.demo ? await startLocalFixtureServer() : undefined;

  try {
    const provider = createMockSearchProvider(
      fixtureServer === undefined ? [] : [fixtureServer.url],
    );
    const result = await runSearch({
      provider,
      ...(fixtureServer === undefined
        ? {}
        : { fetchPage: fetchLocalFixturePage }),
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } finally {
    await fixtureServer?.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "The run failed.";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
