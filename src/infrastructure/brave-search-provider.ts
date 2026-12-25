import { z } from "zod";
import type {
  SearchProviderResult,
  SearchQuery,
} from "../domain/models.js";
import type { SearchProvider } from "../discovery/search-provider.js";

const braveCountries = [
  "AR", "AU", "AT", "BE", "BR", "CA", "CL", "DK", "FI", "FR", "DE", "GR",
  "HK", "IN", "ID", "IT", "JP", "KR", "MY", "MX", "NL", "NZ", "NO", "CN",
  "PL", "PT", "PH", "RU", "SA", "ZA", "ES", "SE", "CH", "TW", "TR", "GB",
  "US", "ALL",
] as const;

const freshnessSchema = z.string().refine(
  (value) =>
    ["pd", "pw", "pm", "py"].includes(value) ||
    /^\d{4}-\d{2}-\d{2}to\d{4}-\d{2}-\d{2}$/.test(value),
  "Use pd, pw, pm, py, or a YYYY-MM-DDtoYYYY-MM-DD date range.",
);

const parametersSchema = z
  .object({
    country: z.enum(braveCountries).optional(),
    uiLang: z.string().regex(/^[a-z]{2}-[A-Z]{2}$/).optional(),
    count: z.number().int().min(1).max(20).default(10),
    offset: z.number().int().min(0).max(9).default(0),
    safeSearch: z.enum(["off", "moderate", "strict"]).default("moderate"),
    freshness: freshnessSchema.optional(),
    spellcheck: z.boolean().default(true),
    textDecorations: z.boolean().default(false),
    extraSnippets: z.boolean().default(true),
    operators: z.boolean().default(true),
    operatorsFallback: z.boolean().default(false),
  })
  .strict();

const optionsSchema = z
  .object({
    apiKey: z.string().optional(),
    timeoutMs: z.number().int().min(1).max(120_000).default(10_000),
    maxQueries: z.number().int().min(1).max(100).default(6),
  })
  .strict();

const responseSchema = z
  .object({
    web: z
      .union([
        z.null(),
        z
          .object({
            results: z
              .array(
                z
                  .object({
                    url: z.string(),
                    title: z.string(),
                    description: z.string().optional().nullable(),
                  })
                  .passthrough(),
              )
              .nullable()
              .optional(),
          })
          .passthrough(),
      ])
      .optional(),
  })
  .passthrough();

export interface BraveSearchParameters {
  country?: string;
  uiLang?: string;
  count?: number;
  offset?: number;
  safeSearch?: "off" | "moderate" | "strict";
  freshness?: string;
  spellcheck?: boolean;
  textDecorations?: boolean;
  extraSnippets?: boolean;
  operators?: boolean;
  operatorsFallback?: boolean;
}

export interface BraveSearchProviderOptions {
  apiKey?: string;
  timeoutMs?: number;
  maxQueries?: number;
  parameters?: BraveSearchParameters;
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The request failed.";
}

function providerErrorReason(payload: unknown): string | undefined {
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("error" in payload)
  ) {
    return undefined;
  }

  const error = payload.error;
  if (typeof error === "string") {
    return `Brave Search API error: ${error}`;
  }
  if (typeof error === "object" && error !== null) {
    const code = "code" in error && typeof error.code === "string"
      ? error.code
      : undefined;
    const message =
      "message" in error && typeof error.message === "string"
        ? error.message
        : "detail" in error && typeof error.detail === "string"
          ? error.detail
          : undefined;
    if (message !== undefined) {
      return code === undefined
        ? `Brave Search API error: ${message}`
        : `Brave Search API error (${code}): ${message}`;
    }
  }
  return "Brave Search API returned an error response.";
}

function normalizeResultUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username.length > 0 ||
      url.password.length > 0
    ) {
      return undefined;
    }
    url.hash = "";
    return url.toString();
  } catch {
    return undefined;
  }
}

function retryAfterMilliseconds(value: string | null): number | undefined {
  if (value === null) {
    return undefined;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function makeSearchUrl(
  query: SearchQuery,
  parameters: z.infer<typeof parametersSchema>,
  freshness?: string,
): string {
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", query.text);
  url.searchParams.set("search_lang", query.intent.language);
  url.searchParams.set("result_filter", "web");
  url.searchParams.set("count", String(parameters.count));
  url.searchParams.set("offset", String(parameters.offset));
  url.searchParams.set("safesearch", parameters.safeSearch);
  url.searchParams.set("spellcheck", String(parameters.spellcheck));
  url.searchParams.set("text_decorations", String(parameters.textDecorations));
  url.searchParams.set("extra_snippets", String(parameters.extraSnippets));
  url.searchParams.set("operators", String(parameters.operators));
  url.searchParams.set(
    "operators_fallback",
    String(parameters.operatorsFallback),
  );
  if (parameters.country !== undefined) {
    url.searchParams.set("country", parameters.country);
  }
  if (parameters.uiLang !== undefined) {
    url.searchParams.set("ui_lang", parameters.uiLang);
  }
  if (freshness !== undefined) {
    url.searchParams.set("freshness", freshness);
  }
  return url.toString();
}

export function createBraveSearchProvider(
  options: BraveSearchProviderOptions = {},
): SearchProvider {
  const {
    fetchImpl: injectedFetch,
    parameters: rawParameters,
    ...providerOptions
  } = options;
  const config = optionsSchema.parse({
    ...providerOptions,
    apiKey: providerOptions.apiKey ?? process.env.BRAVE_SEARCH_API_KEY,
  });
  const parameters = parametersSchema.parse(rawParameters ?? {});
  const fetchImpl = injectedFetch ?? ((url, init) => fetch(url, init));
  let queriesStarted = 0;

  return {
    name: "brave-web-search",
    async search(
      query: SearchQuery,
      signal?: AbortSignal,
    ): Promise<SearchProviderResult> {
      if (signal?.aborted) {
        return { status: "cancelled", reason: "Search was cancelled." };
      }

      const apiKey = config.apiKey?.trim();
      if (apiKey === undefined || apiKey.length === 0) {
        return {
          status: "failure",
          reason: "BRAVE_SEARCH_API_KEY is not configured.",
        };
      }
      const queryWordCount = query.text.trim().split(/\s+/).length;
      if (
        query.text.trim().length === 0 ||
        query.text.length > 600 ||
        queryWordCount > 75
      ) {
        return {
          status: "failure",
          reason: "Brave queries must contain 1 to 600 characters and no more than 75 words.",
        };
      }
      const freshness =
        query.freshness === null
          ? undefined
          : query.freshness ?? parameters.freshness;
      if (
        freshness !== undefined &&
        !freshnessSchema.safeParse(freshness).success
      ) {
        return {
          status: "failure",
          reason: "Freshness must be pd, pw, pm, py, or a YYYY-MM-DDtoYYYY-MM-DD date range.",
        };
      }
      if (queriesStarted >= config.maxQueries) {
        return {
          status: "failure",
          reason: `Brave query budget of ${config.maxQueries} is exhausted.`,
        };
      }

      queriesStarted += 1;
      const timeoutSignal = AbortSignal.timeout(config.timeoutMs);
      const requestSignal =
        signal === undefined
          ? timeoutSignal
          : AbortSignal.any([signal, timeoutSignal]);
      let response: Response;
      try {
        response = await fetchImpl(makeSearchUrl(query, parameters, freshness), {
          method: "GET",
          headers: {
            Accept: "application/json",
            "X-Subscription-Token": apiKey,
          },
          signal: requestSignal,
        });
      } catch (error) {
        if (signal?.aborted) {
          return { status: "cancelled", reason: "Search was cancelled." };
        }
        if (timeoutSignal.aborted) {
          return {
            status: "failure",
            reason: `Brave request timed out after ${config.timeoutMs} ms.`,
          };
        }
        return {
          status: "failure",
          reason: `Brave request failed: ${errorMessage(error)}`,
        };
      }

      if (response.status === 429) {
        const retryAfterMs = retryAfterMilliseconds(
          response.headers.get("retry-after"),
        );
        return {
          status: "rateLimited",
          reason: "Brave Search API rate limit reached.",
          ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
        };
      }
      if (!response.ok) {
        return {
          status: "failure",
          reason: `Brave Search API returned HTTP ${response.status}.`,
        };
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch (error) {
        if (signal?.aborted) {
          return { status: "cancelled", reason: "Search was cancelled." };
        }
        if (timeoutSignal.aborted) {
          return {
            status: "failure",
            reason: `Brave request timed out after ${config.timeoutMs} ms.`,
          };
        }
        return {
          status: "failure",
          reason: `Brave returned invalid JSON: ${errorMessage(error)}`,
        };
      }

      const providerError = providerErrorReason(payload);
      if (providerError !== undefined) {
        return { status: "failure", reason: providerError };
      }

      const parsed = responseSchema.safeParse(payload);
      if (!parsed.success) {
        return {
          status: "failure",
          reason: "Brave returned a response with an invalid web-results shape.",
        };
      }

      const results: Array<{ url: string; title?: string; snippet?: string }> = [];
      for (const result of parsed.data.web?.results ?? []) {
        const normalizedUrl = normalizeResultUrl(result.url);
        if (normalizedUrl === undefined) {
          return {
            status: "failure",
            reason: "Brave returned a result with an invalid HTTP(S) URL.",
          };
        }
        results.push({
          url: normalizedUrl,
          title: result.title,
          ...(result.description == null
            ? {}
            : { snippet: result.description }),
        });
      }

      const observedAt = new Date().toISOString();
      return results.length === 0
        ? { status: "empty", observedAt }
        : { status: "success", results, observedAt };
    },
  };
}
