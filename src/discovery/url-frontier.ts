import type { UrlTask } from "../domain/models.js";

export type EnqueueResult =
  | { status: "accepted"; task: UrlTask; canonicalUrl: string }
  | { status: "duplicate"; canonicalUrl: string }
  | { status: "capacityReached" }
  | { status: "invalidUrl" };

export interface UrlFrontier {
  enqueue(input: Omit<UrlTask, "id" | "status">): EnqueueResult;
  takeNext(): UrlTask | undefined;
  finish(taskId: string, outcome: "fetched" | "failed"): boolean;
  readonly pendingCount: number;
}

function canonicalize(urlText: string): string | undefined {
  try {
    const url = new URL(urlText);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username.length > 0 ||
      url.password.length > 0
    ) {
      return undefined;
    }

    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (
        key.toLowerCase().startsWith("utm_") ||
        key.toLowerCase() === "fbclid" ||
        key.toLowerCase() === "gclid"
      ) {
        url.searchParams.delete(key);
      }
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

export function createUrlFrontier(capacity: number): UrlFrontier {
  if (!Number.isInteger(capacity) || capacity < 1) {
    throw new RangeError("Frontier capacity must be a positive integer.");
  }

  const pending: Array<{ task: UrlTask; sequence: number }> = [];
  const active = new Map<string, UrlTask>();
  const seen = new Set<string>();
  let sequence = 0;

  return {
    enqueue(input) {
      const canonicalUrl = canonicalize(input.url);
      if (canonicalUrl === undefined) {
        return { status: "invalidUrl" };
      }
      if (seen.has(canonicalUrl)) {
        return { status: "duplicate", canonicalUrl };
      }
      if (pending.length + active.size >= capacity) {
        return { status: "capacityReached" };
      }

      const task: UrlTask = {
        ...input,
        id: `url-${sequence}`,
        status: "queued",
      };
      seen.add(canonicalUrl);
      pending.push({ task, sequence });
      sequence += 1;
      return { status: "accepted", task, canonicalUrl };
    },

    takeNext() {
      if (pending.length === 0) {
        return undefined;
      }

      pending.sort(
        (left, right) =>
          right.task.priority - left.task.priority ||
          left.sequence - right.sequence,
      );
      const next = pending.shift();
      if (next === undefined) {
        return undefined;
      }

      const task = { ...next.task, status: "fetching" as const };
      active.set(task.id, task);
      return task;
    },

    finish(taskId, outcome) {
      const task = active.get(taskId);
      if (task === undefined) {
        return false;
      }
      active.delete(taskId);
      task.status = outcome;
      return true;
    },

    get pendingCount() {
      return pending.length;
    },
  };
}
