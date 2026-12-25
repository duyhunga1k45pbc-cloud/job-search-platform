import type { PageObservation } from "../domain/models.js";

export async function fetchLocalFixturePage(
  urlText: string,
  signal?: AbortSignal,
  timeoutMs = 10_000,
): Promise<PageObservation> {
  const observedAt = new Date().toISOString();
  let url: URL;
  try {
    url = new URL(urlText);
  } catch {
    return {
      status: "networkFailure",
      requestedUrl: urlText,
      finalUrl: urlText,
      observedAt,
      reason: "The URL is invalid.",
    };
  }

  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.username.length > 0 ||
    url.password.length > 0
  ) {
    return {
      status: "networkFailure",
      requestedUrl: urlText,
      finalUrl: urlText,
      observedAt,
      reason: "Only credential-free loopback HTTP fixture URLs are supported.",
    };
  }

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const requestSignal =
    signal === undefined
      ? timeoutSignal
      : AbortSignal.any([signal, timeoutSignal]);

  try {
    const response = await fetch(url, {
      signal: requestSignal,
      redirect: "manual",
    });
    const finalUrl = response.url || url.toString();
    if (!response.ok) {
      return {
        status:
          response.status === 404
            ? "notFound"
            : response.status === 410
              ? "gone"
              : "httpFailure",
        requestedUrl: urlText,
        finalUrl,
        observedAt,
        httpStatus: response.status,
        reason: `The server returned HTTP ${response.status}.`,
      };
    }

    return {
      status: "success",
      requestedUrl: urlText,
      finalUrl,
      observedAt,
      httpStatus: response.status,
      contentType: response.headers.get("content-type"),
      html: await response.text(),
    };
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : "The request failed.";
    if (signal?.aborted) {
      return {
        status: "cancelled",
        requestedUrl: urlText,
        finalUrl: urlText,
        observedAt,
        reason: "The request was cancelled.",
      };
    }
    if (timeoutSignal.aborted) {
      return {
        status: "timeout",
        requestedUrl: urlText,
        finalUrl: urlText,
        observedAt,
        reason: `The request timed out after ${timeoutMs} ms.`,
      };
    }
    return {
      status: "networkFailure",
      requestedUrl: urlText,
      finalUrl: urlText,
      observedAt,
      reason,
    };
  }
}
