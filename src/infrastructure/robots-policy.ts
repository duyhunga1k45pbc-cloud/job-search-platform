interface RobotsRule {
  type: "allow" | "disallow";
  value: string;
}

interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
  crawlDelayMs?: number;
}

export interface RobotsDecision {
  allowed: boolean;
  crawlDelayMs: number;
  reason?: string;
}

function ruleMatches(rule: string, path: string): boolean {
  const endAnchored = rule.endsWith("$");
  const pattern = endAnchored ? rule.slice(0, -1) : rule;
  const escaped = pattern
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${escaped}${endAnchored ? "$" : ""}`).test(path);
}

export function evaluateRobotsPolicy(
  robotsText: string,
  url: URL,
  userAgent = "JobDiscoveryEngine",
): RobotsDecision {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup = { agents: [], rules: [] };

  const finishGroup = (): void => {
    if (current.agents.length > 0) {
      groups.push(current);
    }
    current = { agents: [], rules: [] };
  };

  for (const rawLine of robotsText.split(/\r?\n/)) {
    const line = rawLine.split("#", 1)[0]?.trim();
    if (line === undefined || line.length === 0) {
      continue;
    }
    const separator = line.indexOf(":");
    if (separator < 0) {
      continue;
    }
    const directive = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();

    if (directive === "user-agent") {
      if (current.rules.length > 0 || current.crawlDelayMs !== undefined) {
        finishGroup();
      }
      current.agents.push(value.toLowerCase());
    } else if (current.agents.length > 0) {
      if ((directive === "allow" || directive === "disallow") && value !== "") {
        current.rules.push({ type: directive, value });
      } else if (directive === "crawl-delay") {
        const seconds = Number(value);
        if (Number.isFinite(seconds) && seconds >= 0) {
          current.crawlDelayMs = seconds * 1000;
        }
      }
    }
  }
  finishGroup();

  const agentToken = userAgent.toLowerCase().split(/[\s/]/, 1)[0] ?? "";
  const specificGroups = groups.filter((group) =>
    group.agents.some((agent) => agent !== "*" && agentToken.includes(agent)),
  );
  const matchedGroups =
    specificGroups.length > 0
      ? specificGroups
      : groups.filter((group) => group.agents.includes("*"));
  const rules = matchedGroups.flatMap((group) => group.rules);
  const crawlDelayMs = Math.max(
    0,
    ...matchedGroups.map((group) => group.crawlDelayMs ?? 0),
  );
  const path = `${url.pathname}${url.search}`;
  const matchedRules = rules
    .filter((rule) => ruleMatches(rule.value, path))
    .sort((left, right) => {
      const lengthDifference =
        right.value.replace(/[ *$]/g, "").length -
        left.value.replace(/[ *$]/g, "").length;
      if (lengthDifference !== 0) {
        return lengthDifference;
      }
      return left.type === "allow" ? -1 : 1;
    });
  const winningRule = matchedRules[0];
  if (winningRule?.type === "disallow") {
    return {
      allowed: false,
      crawlDelayMs,
      reason: `Robots policy disallows ${path}.`,
    };
  }
  return { allowed: true, crawlDelayMs };
}
