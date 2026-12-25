import { describe, expect, it } from "vitest";
import {
  createPublicRequestPolicy,
  isPublicAddress,
} from "../../src/infrastructure/public-request-policy.js";

describe("public outbound request policy", () => {
  it.each([
    ["0.0.0.0", false],
    ["10.0.0.1", false],
    ["127.0.0.1", false],
    ["169.254.10.2", false],
    ["172.16.0.1", false],
    ["192.168.1.1", false],
    ["224.0.0.1", false],
    ["::", false],
    ["::1", false],
    ["fc00::1", false],
    ["fe80::1", false],
    ["ff02::1", false],
    ["::ffff:127.0.0.1", false],
    ["2001:db8::1", false],
    ["8.8.8.8", true],
    ["2606:4700:4700::1111", true],
  ])("classifies %s as public=%s", (address, expected) => {
    expect(isPublicAddress(address)).toBe(expected);
  });

  it("requires a reviewed source host and blocks any private DNS answer", async () => {
    let resolutions = 0;
    const policy = createPublicRequestPolicy(
      ["jobs.example.test"],
      async () => {
        resolutions += 1;
        return [
          { address: "93.184.216.34", family: 4 },
          { address: "10.0.0.5", family: 4 },
        ];
      },
    );

    const deniedHost = await policy.authorize(
      new URL("https://other.example.test/job"),
    );
    expect(deniedHost.status).toBe("blocked");
    expect(resolutions).toBe(0);

    const privateDns = await policy.authorize(
      new URL("https://jobs.example.test/job"),
    );
    expect(privateDns.status).toBe("blocked");
    expect(resolutions).toBe(1);
  });

  it("fails closed when DNS resolution fails", async () => {
    const policy = createPublicRequestPolicy(["jobs.example.test"], async () => {
      throw new Error("NXDOMAIN");
    });
    expect(
      await policy.authorize(new URL("https://jobs.example.test/job")),
    ).toMatchObject({ status: "blocked" });
  });

  it("blocks private IP literals without resolving them", async () => {
    let resolutions = 0;
    const policy = createPublicRequestPolicy(["127.0.0.1"], async () => {
      resolutions += 1;
      return [];
    });

    expect(
      await policy.authorize(new URL("http://127.0.0.1/job")),
    ).toMatchObject({ status: "blocked" });
    expect(resolutions).toBe(0);
  });
});
