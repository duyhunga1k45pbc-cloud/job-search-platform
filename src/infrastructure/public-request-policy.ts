import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export type AuthorizationResult =
  | { status: "allowed"; addresses: ResolvedAddress[] }
  | { status: "blocked"; reason: string };

export interface OutboundRequestPolicy {
  readonly robotsEnabled: boolean;
  authorize(url: URL): Promise<AuthorizationResult>;
}

type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

function normalizeHostname(hostname: string): string {
  const withoutBrackets =
    hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;
  return withoutBrackets.replace(/\.$/, "").toLowerCase();
}

function ipv4Number(address: string): number | undefined {
  const parts = address.split(".");
  if (parts.length !== 4) {
    return undefined;
  }
  let value = 0;
  for (const part of parts) {
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) {
      return undefined;
    }
    value = value * 256 + octet;
  }
  return value;
}

function inIpv4Range(address: string, network: string, prefix: number): boolean {
  const value = ipv4Number(address);
  const base = ipv4Number(network);
  if (value === undefined || base === undefined) {
    return false;
  }
  const shift = 32 - prefix;
  return Math.floor(value / 2 ** shift) === Math.floor(base / 2 ** shift);
}

function parseIpv6(address: string): bigint | undefined {
  let input = address.toLowerCase();
  if (input.includes(".")) {
    const separator = input.lastIndexOf(":");
    const ipv4 = ipv4Number(input.slice(separator + 1));
    if (ipv4 === undefined) {
      return undefined;
    }
    const high = Math.floor(ipv4 / 65536).toString(16);
    const low = (ipv4 % 65536).toString(16);
    input = `${input.slice(0, separator)}:${high}:${low}`;
  }

  const halves = input.split("::");
  if (halves.length > 2) {
    return undefined;
  }
  const left = halves[0] === "" ? [] : halves[0]!.split(":");
  const right = halves.length === 2 && halves[1] !== "" ? halves[1]!.split(":") : [];
  const fillCount = 8 - left.length - right.length;
  const groups =
    halves.length === 1
      ? left
      : [...left, ...Array(Math.max(0, fillCount)).fill("0"), ...right];
  if (groups.length !== 8) {
    return undefined;
  }

  let value = 0n;
  for (const group of groups) {
    const part = Number.parseInt(group, 16);
    if (!Number.isInteger(part) || part < 0 || part > 0xffff) {
      return undefined;
    }
    value = (value << 16n) | BigInt(part);
  }
  return value;
}

function inIpv6Range(address: bigint, network: bigint, prefix: number): boolean {
  const shift = BigInt(128 - prefix);
  return address >> shift === network >> shift;
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const blockedRanges: Array<[string, number]> = [
      ["0.0.0.0", 8],
      ["10.0.0.0", 8],
      ["100.64.0.0", 10],
      ["127.0.0.0", 8],
      ["169.254.0.0", 16],
      ["172.16.0.0", 12],
      ["192.0.0.0", 24],
      ["192.0.2.0", 24],
      ["192.88.99.0", 24],
      ["192.168.0.0", 16],
      ["198.18.0.0", 15],
      ["198.51.100.0", 24],
      ["203.0.113.0", 24],
      ["224.0.0.0", 4],
      ["240.0.0.0", 4],
    ];
    return !blockedRanges.some(([network, prefix]) =>
      inIpv4Range(address, network, prefix),
    );
  }
  if (family !== 6) {
    return false;
  }

  const value = parseIpv6(address);
  if (value === undefined) {
    return false;
  }
  if (value >> 32n === 0xffffn) {
    const ipv4 = Number(value & 0xffffffffn);
    const mapped = [
      Math.floor(ipv4 / 2 ** 24),
      Math.floor(ipv4 / 2 ** 16) % 256,
      Math.floor(ipv4 / 2 ** 8) % 256,
      ipv4 % 256,
    ].join(".");
    return isPublicAddress(mapped);
  }

  const globalUnicast = value >> 125n === 1n;
  if (!globalUnicast) {
    return false;
  }

  const blockedRanges: Array<[bigint, number]> = [
    [0x20010db8n << 96n, 32],
    [0x20010000000000000000000000000000n, 23],
    [0x20020000000000000000000000000000n, 16],
    [0x3fff0000000000000000000000000000n, 20],
  ];
  return !blockedRanges.some(([network, prefix]) =>
    inIpv6Range(value, network, prefix),
  );
}

async function resolvePublicAddresses(hostname: string): Promise<ResolvedAddress[]> {
  const family = isIP(hostname);
  if (family === 4 || family === 6) {
    return [{ address: hostname, family }];
  }
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => ({
    address: record.address,
    family: record.family as 4 | 6,
  }));
}

export function createPublicRequestPolicy(
  termsReviewedHosts: readonly string[],
  resolver: Resolver = resolvePublicAddresses,
): OutboundRequestPolicy {
  const allowedHosts = new Set(
    termsReviewedHosts.map((hostname) => normalizeHostname(hostname)),
  );

  return {
    robotsEnabled: true,
    async authorize(url) {
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        return { status: "blocked", reason: "Only HTTP(S) sources are allowed." };
      }
      if (url.username.length > 0 || url.password.length > 0) {
        return {
          status: "blocked",
          reason: "URLs with embedded credentials are not allowed.",
        };
      }

      const hostname = normalizeHostname(url.hostname);
      if (!allowedHosts.has(hostname)) {
        return {
          status: "blocked",
          reason: "Source host is not approved by the reviewed-terms allowlist.",
        };
      }

      let addresses: ResolvedAddress[];
      const family = isIP(hostname);
      if (family === 4 || family === 6) {
        if (!isPublicAddress(hostname)) {
          return {
            status: "blocked",
            reason: "The source resolves to a prohibited or non-public address.",
          };
        }
        addresses = [{ address: hostname, family }];
      } else {
        try {
          addresses = await resolver(hostname);
        } catch {
          return {
            status: "blocked",
            reason: "The source host could not be resolved safely.",
          };
        }
      }
      if (
        addresses.length === 0 ||
        addresses.some((record) => !isPublicAddress(record.address))
      ) {
        return {
          status: "blocked",
          reason: "The source resolves to a prohibited or non-public address.",
        };
      }
      return { status: "allowed", addresses };
    },
  };
}
