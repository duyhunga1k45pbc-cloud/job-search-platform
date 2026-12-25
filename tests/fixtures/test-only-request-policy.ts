import type {
  OutboundRequestPolicy,
  ResolvedAddress,
} from "../../src/infrastructure/public-request-policy.js";

export function createLocalFixtureRequestPolicy(
  allowedOrigins: readonly string[],
): OutboundRequestPolicy {
  const origins = new Set(allowedOrigins.map((value) => new URL(value).origin));

  return {
    robotsEnabled: false,
    async authorize(url) {
      if (!origins.has(url.origin)) {
        return {
          status: "blocked",
          reason: "Test-only policy rejected an unregistered fixture origin.",
        };
      }

      const hostname = url.hostname.replace(/^\[|\]$/g, "");
      let addresses: ResolvedAddress[];
      if (hostname === "127.0.0.1") {
        addresses = [{ address: "127.0.0.1", family: 4 }];
      } else if (hostname === "::1") {
        addresses = [{ address: "::1", family: 6 }];
      } else if (hostname === "localhost") {
        addresses = [{ address: "127.0.0.1", family: 4 }];
      } else {
        return {
          status: "blocked",
          reason: "Test-only policy only permits loopback fixtures.",
        };
      }
      return { status: "allowed", addresses };
    },
  };
}
