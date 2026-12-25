import { Agent, fetch as undiciFetch } from "undici";
import type {
  RequestInit as UndiciRequestInit,
  Response as UndiciResponse,
} from "undici";
import type { LookupFunction } from "node:net";
import { z } from "zod";
import type {
  OutboundRequestPolicy,
  ResolvedAddress,
} from "./public-request-policy.js";
import { evaluateRobotsPolicy } from "./robots-policy.js";

type PinnedFetch = (
  url: string,
  init: UndiciRequestInit,
) => Promise<UndiciResponse>;

const configSchema = z
  .object({
    timeoutMs: z.number().int().min(1).max(120_000).default(10_000),
    maxResponseBytes: z.number().int().min(1).max(10_000_000).default(1_000_000),
    maxRedirects: z.number().int().min(0).max(10).default(5),
    requestBudget: z.number().int().min(1).max(100).default(12),
    minRequestIntervalMs: z.number().int().min(0).max(60_000).default(1_000),
    maxRobotsDelayMs: z.number().int().min(0).max(600_000).default(60_000),
    userAgent: z.string().min(1).max(100).default("JobDiscoveryEngine/0.1"),
  })
  .strict();

export interface PublicPageFetcherOptions {
  policy: OutboundRequestPolicy;
  timeoutMs?: number;
  maxResponseBytes?: number;
  maxRedirects?: number;
  requestBudget?: number;
  minRequestIntervalMs?: number;
  maxRobotsDelayMs?: number;
  userAgent?: string;
  fetchImpl?: PinnedFetch;
}

export type PublicFetchOutcome =
  | {
      status: "fetched";
      requestedUrl: string;
      finalUrl: string;
      observedAt: string;
      contentType: string;
      httpStatus: number;
      html: string;
      redirects: number;
    }
  | {
      status:
        | "httpError"
        | "notFound"
        | "gone"
        | "policyBlocked"
        | "unsupportedContent"
        | "responseTooLarge"
        | "requestBudgetExceeded"
        | "redirectLimit"
        | "rateLimited"
        | "timeout"
        | "cancelled"
        | "networkError";
      url: string;
      reason: string;
      httpStatus?: number;
      contentType?: string | null;
      retryAfterMs?: number;
      maxBytes?: number;
      maxRequests?: number;
      maxRedirects?: number;
    };

type TransportResult =
  | {
      status: "response";
      url: URL;
      httpStatus: number;
      headers: { get(name: string): string | null };
      body?: string;
      redirects: number;
    }
  | Exclude<PublicFetchOutcome, { status: "fetched" }>;

type RobotsResult =
  | { status: "ready"; text: string }
  | { status: "failure"; outcome: Exclude<PublicFetchOutcome, { status: "fetched" }> };

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) {
    return undefined;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? undefined : Math.max(0, timestamp - Date.now());
}

function pinnedLookup(address: ResolvedAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (typeof options === "object" && options.all) {
      callback(null, [{ address: address.address, family: address.family }]);
      return;
    }
    callback(null, address.address, address.family);
  };
}

async function cancelBody(response: UndiciResponse): Promise<void> {
  if (response.body !== null) {
    await response.body.cancel();
  }
}

async function readBody(
  response: UndiciResponse,
  maxBytes: number,
): Promise<{ status: "read"; text: string } | { status: "tooLarge" }> {
  const lengthHeader = response.headers.get("content-length");
  if (lengthHeader !== null) {
    const length = Number(lengthHeader);
    if (Number.isFinite(length) && length > maxBytes) {
      await cancelBody(response);
      return { status: "tooLarge" };
    }
  }

  if (response.body === null) {
    return { status: "read", text: "" };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return { status: "tooLarge" };
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel(error);
    throw error;
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { status: "read", text: new TextDecoder().decode(bytes) };
}

function resolveHttpUrl(urlText: string): URL | undefined {
  try {
    const url = new URL(urlText);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username.length > 0 ||
      url.password.length > 0
    ) {
      return undefined;
    }
    return url;
  } catch {
    return undefined;
  }
}

export function createPublicPageFetcher(options: PublicPageFetcherOptions) {
  const {
    policy,
    fetchImpl: injectedFetch,
    ...configInput
  } = options;
  const config = configSchema.parse(configInput);
  const fetchImpl: PinnedFetch =
    injectedFetch ?? ((url, init) => undiciFetch(url, init));
  const robotsCache = new Map<string, Promise<RobotsResult>>();
  const lastRequestAt = new Map<string, number>();
  let requestsStarted = 0;

  async function waitForRateSlot(
    origin: string,
    intervalMs: number,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const last = lastRequestAt.get(origin);
    const waitMs =
      last === undefined
        ? 0
        : Math.max(0, last + intervalMs - Date.now());
    if (waitMs > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, waitMs);
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
    }
    if (signal?.aborted) {
      return false;
    }
    lastRequestAt.set(origin, Date.now());
    return true;
  }

  async function requestOnce(
    url: URL,
    addresses: ResolvedAddress[],
    signal: AbortSignal | undefined,
    mode: "page" | "robots",
    crawlDelayMs = 0,
  ): Promise<TransportResult> {
    if (requestsStarted >= config.requestBudget) {
      return {
        status: "requestBudgetExceeded",
        url: url.toString(),
        reason: "Outbound request budget exhausted.",
        maxRequests: config.requestBudget,
      };
    }
    requestsStarted += 1;

    const intervalMs = Math.max(config.minRequestIntervalMs, crawlDelayMs);
    if (!(await waitForRateSlot(url.origin, intervalMs, signal))) {
      return {
        status: "cancelled",
        url: url.toString(),
        reason: "Request was cancelled while waiting for the host rate limit.",
      };
    }

    const address = addresses[0];
    if (address === undefined) {
      return {
        status: "policyBlocked",
        url: url.toString(),
        reason: "No validated destination address is available.",
      };
    }

    const dispatcher = new Agent({
      connect: { lookup: pinnedLookup(address) },
    });
    const timeoutSignal = AbortSignal.timeout(config.timeoutMs);
    const requestSignal =
      signal === undefined
        ? timeoutSignal
        : AbortSignal.any([signal, timeoutSignal]);
    const init: UndiciRequestInit = {
      method: "GET",
      redirect: "manual",
      headers: {
        Accept:
          mode === "robots"
            ? "text/plain, */*;q=0.1"
            : "text/html,application/xhtml+xml",
        "User-Agent": config.userAgent,
      },
      signal: requestSignal,
      dispatcher,
    };

    try {
      const response = await fetchImpl(url.toString(), init);
      if (
        isRedirect(response.status) ||
        response.status < 200 ||
        response.status >= 300
      ) {
        await cancelBody(response);
        return {
          status: "response",
          url,
          httpStatus: response.status,
          headers: response.headers,
          redirects: 0,
        };
      }

      const contentType = response.headers.get("content-type");
      if (
        mode === "page" &&
        !["text/html", "application/xhtml+xml"].includes(
          contentType?.split(";")[0]?.trim().toLowerCase() ?? "",
        )
      ) {
        await cancelBody(response);
        return {
          status: "unsupportedContent",
          url: url.toString(),
          reason: "Response content type is not HTML.",
          contentType,
        };
      }

      const body = await readBody(response, config.maxResponseBytes);
      if (body.status === "tooLarge") {
        return {
          status: "responseTooLarge",
          url: url.toString(),
          reason: `Response exceeded ${config.maxResponseBytes} bytes.`,
          maxBytes: config.maxResponseBytes,
        };
      }
      return {
        status: "response",
        url,
        httpStatus: response.status,
        headers: response.headers,
        body: body.text,
        redirects: 0,
      };
    } catch (error) {
      if (signal?.aborted) {
        return {
          status: "cancelled",
          url: url.toString(),
          reason: "Request was cancelled.",
        };
      }
      if (timeoutSignal.aborted) {
        return {
          status: "timeout",
          url: url.toString(),
          reason: `Request timed out after ${config.timeoutMs} ms.`,
        };
      }
      return {
        status: "networkError",
        url: url.toString(),
        reason:
          error instanceof Error
            ? `${error.message}${error.cause instanceof Error ? `: ${error.cause.message}` : ""}`
            : "Request failed.",
      };
    } finally {
      await dispatcher.close();
    }
  }

  async function requestFollowingRedirects(
    initialUrl: URL,
    signal: AbortSignal | undefined,
    mode: "page" | "robots",
  ): Promise<TransportResult> {
    let url = initialUrl;
    let redirects = 0;

    while (true) {
      if (signal?.aborted) {
        return {
          status: "cancelled",
          url: url.toString(),
          reason: "Request was cancelled.",
        };
      }
      const authorization = await policy.authorize(url);
      if (authorization.status === "blocked") {
        return {
          status: "policyBlocked",
          url: url.toString(),
          reason: authorization.reason,
        };
      }

      let crawlDelayMs = 0;
      if (mode === "page" && policy.robotsEnabled) {
        const robots = await loadRobots(url.origin, signal);
        if (robots.status === "failure") {
          return robots.outcome;
        }
        const decision = evaluateRobotsPolicy(robots.text, url, config.userAgent);
        if (!decision.allowed) {
          return {
            status: "policyBlocked",
            url: url.toString(),
            reason: decision.reason ?? "Robots policy disallows this URL.",
          };
        }
        if (decision.crawlDelayMs > config.maxRobotsDelayMs) {
          return {
            status: "policyBlocked",
            url: url.toString(),
            reason: "Robots crawl-delay exceeds the configured maximum wait.",
          };
        }
        crawlDelayMs = decision.crawlDelayMs;
      }

      const response = await requestOnce(
        url,
        authorization.addresses,
        signal,
        mode,
        crawlDelayMs,
      );
      if (response.status !== "response") {
        return response;
      }
      if (!isRedirect(response.httpStatus)) {
        return { ...response, redirects };
      }

      const location = response.headers.get("location");
      if (location === null) {
        return { ...response, redirects };
      }
      if (redirects >= config.maxRedirects) {
        return {
          status: "redirectLimit",
          url: url.toString(),
          reason: "Maximum redirect count exceeded.",
          maxRedirects: config.maxRedirects,
        };
      }
      let redirectTarget: URL;
      try {
        redirectTarget = new URL(location, url);
      } catch {
        return {
          status: "policyBlocked",
          url: location,
          reason: "Redirect target is not a valid HTTP(S) URL.",
        };
      }
      const nextUrl = resolveHttpUrl(redirectTarget.toString());
      if (nextUrl === undefined) {
        return {
          status: "policyBlocked",
          url: location,
          reason: "Redirect target is not a valid HTTP(S) URL.",
        };
      }
      url = nextUrl;
      redirects += 1;
    }
  }

  async function loadRobots(
    origin: string,
    signal?: AbortSignal,
  ): Promise<RobotsResult> {
    const cached = robotsCache.get(origin);
    if (cached !== undefined) {
      return cached;
    }

    const pending = (async (): Promise<RobotsResult> => {
      const robotsUrl = new URL("/robots.txt", origin);
      const result = await requestFollowingRedirects(
        robotsUrl,
        signal,
        "robots",
      );
      if (result.status !== "response") {
        return { status: "failure", outcome: result };
      }
      if (result.httpStatus === 404) {
        return { status: "ready", text: "" };
      }
      if (result.httpStatus === 401 || result.httpStatus === 403) {
        return {
          status: "ready",
          text: "User-agent: *\nDisallow: /",
        };
      }
      if (result.httpStatus === 429) {
        const retryAfterMs = parseRetryAfter(
          result.headers.get("retry-after"),
        );
        return {
          status: "failure",
          outcome: {
            status: "rateLimited",
            url: robotsUrl.toString(),
            reason: "Robots request was rate limited.",
            ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
          },
        };
      }
      if (result.httpStatus < 200 || result.httpStatus >= 300) {
        return {
          status: "failure",
          outcome: {
            status: "policyBlocked",
            url: robotsUrl.toString(),
            reason: `Robots policy could not be verified (HTTP ${result.httpStatus}).`,
            httpStatus: result.httpStatus,
          },
        };
      }
      return { status: "ready", text: result.body ?? "" };
    })();
    robotsCache.set(origin, pending);
    return pending;
  }

  return async function fetchPublicPage(
    urlText: string,
    signal?: AbortSignal,
  ): Promise<PublicFetchOutcome> {
    const requestedUrl = resolveHttpUrl(urlText);
    if (requestedUrl === undefined) {
      return {
        status: "policyBlocked",
        url: urlText,
        reason: "Only valid HTTP(S) URLs without credentials are allowed.",
      };
    }
    const result = await requestFollowingRedirects(
      requestedUrl,
      signal,
      "page",
    );
    if (result.status !== "response") {
      return result;
    }
    if (result.httpStatus === 429) {
      const retryAfterMs = parseRetryAfter(
        result.headers.get("retry-after"),
      );
      return {
        status: "rateLimited",
        url: result.url.toString(),
        reason: "Source returned HTTP 429.",
        httpStatus: 429,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      };
    }
    if (result.httpStatus === 404 || result.httpStatus === 410) {
      const status = result.httpStatus === 404 ? "notFound" : "gone";
      return {
        status,
        url: result.url.toString(),
        reason: `Source returned HTTP ${result.httpStatus}.`,
        httpStatus: result.httpStatus,
      };
    }
    if (result.httpStatus < 200 || result.httpStatus >= 300) {
      return {
        status: "httpError",
        url: result.url.toString(),
        reason: `Source returned HTTP ${result.httpStatus}.`,
        httpStatus: result.httpStatus,
      };
    }
    const contentType = result.headers.get("content-type");
    if (result.body === undefined || contentType === null) {
      return {
        status: "unsupportedContent",
        url: result.url.toString(),
        reason: "Source did not return a readable HTML document.",
        contentType,
      };
    }
    return {
      status: "fetched",
      requestedUrl: requestedUrl.toString(),
      finalUrl: result.url.toString(),
      observedAt: new Date().toISOString(),
      contentType,
      httpStatus: result.httpStatus,
      html: result.body,
      redirects: result.redirects,
    };
  };
}
