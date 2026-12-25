type JsonRecord = Record<string, unknown>;

export type BaseVnJobDataResult =
  | { status: "found"; data: JsonRecord; warnings: string[] }
  | { status: "missing" }
  | { status: "invalid"; reason: string };

class DataLiteralParser {
  private index: number;
  private nodes = 0;

  constructor(
    private readonly source: string,
    start: number,
  ) {
    this.index = start;
  }

  parse(): unknown {
    return this.readValue(0);
  }

  private readValue(depth: number): unknown {
    this.skipTrivia();
    this.nodes += 1;
    if (depth > 48 || this.nodes > 20_000) {
      throw new Error("Embedded job data exceeds parser limits.");
    }

    const character = this.source[this.index];
    if (character === "{") {
      return this.readObject(depth + 1);
    }
    if (character === "[") {
      return this.readArray(depth + 1);
    }
    if (character === '"' || character === "'") {
      return this.readString();
    }
    if (character !== undefined && /[-0-9]/.test(character)) {
      return this.readNumber();
    }

    const identifier = this.readIdentifier();
    if (identifier === "true") return true;
    if (identifier === "false") return false;
    if (identifier === "null" || identifier === "undefined") return null;
    throw new Error("Unsupported JavaScript expression in embedded job data.");
  }

  private readObject(depth: number): JsonRecord {
    this.index += 1;
    const entries: Array<[string, unknown]> = [];
    this.skipTrivia();
    while (this.source[this.index] !== "}") {
      const keyCharacter = this.source[this.index];
      const key =
        keyCharacter === '"' || keyCharacter === "'"
          ? this.readString()
          : this.readIdentifier();
      if (typeof key !== "string") {
        throw new Error("Embedded object keys must be strings.");
      }
      this.skipTrivia();
      if (this.source[this.index] !== ":") {
        throw new Error("Expected a colon in embedded job data.");
      }
      this.index += 1;
      entries.push([key, this.readValue(depth)]);
      this.skipTrivia();
      if (this.source[this.index] === ",") {
        this.index += 1;
        this.skipTrivia();
        continue;
      }
      if (this.source[this.index] !== "}") {
        throw new Error("Expected a comma or closing brace in embedded job data.");
      }
    }
    this.index += 1;
    return Object.fromEntries(entries);
  }

  private readArray(depth: number): unknown[] {
    this.index += 1;
    const values: unknown[] = [];
    this.skipTrivia();
    while (this.source[this.index] !== "]") {
      values.push(this.readValue(depth));
      this.skipTrivia();
      if (this.source[this.index] === ",") {
        this.index += 1;
        this.skipTrivia();
        continue;
      }
      if (this.source[this.index] !== "]") {
        throw new Error("Expected a comma or closing bracket in embedded job data.");
      }
    }
    this.index += 1;
    return values;
  }

  private readString(): string {
    const quote = this.source[this.index];
    if (quote !== '"' && quote !== "'") {
      throw new Error("Expected a quoted string in embedded job data.");
    }
    this.index += 1;
    let value = "";
    while (this.index < this.source.length) {
      const character = this.source[this.index]!;
      this.index += 1;
      if (character === quote) return value;
      if (character !== "\\") {
        if (character === "\n" || character === "\r") {
          throw new Error("Unescaped newline in embedded job data string.");
        }
        value += character;
        continue;
      }

      const escaped = this.source[this.index];
      if (escaped === undefined) break;
      this.index += 1;
      const simpleEscapes: Record<string, string> = {
        "0": "\0",
        b: "\b",
        f: "\f",
        n: "\n",
        r: "\r",
        t: "\t",
        v: "\v",
      };
      if (escaped in simpleEscapes) {
        value += simpleEscapes[escaped]!;
      } else if (escaped === "u" || escaped === "x") {
        const digitCount = escaped === "u" ? 4 : 2;
        const digits = this.source.slice(this.index, this.index + digitCount);
        if (!new RegExp(`^[0-9a-fA-F]{${digitCount}}$`).test(digits)) {
          throw new Error("Invalid escape in embedded job data string.");
        }
        value += String.fromCodePoint(Number.parseInt(digits, 16));
        this.index += digitCount;
      } else {
        value += escaped;
      }
    }
    throw new Error("Unterminated string in embedded job data.");
  }

  private readNumber(): number {
    const match = this.source
      .slice(this.index)
      .match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
    if (match === null) {
      throw new Error("Invalid number in embedded job data.");
    }
    this.index += match[0].length;
    const value = Number(match[0]);
    if (!Number.isFinite(value)) {
      throw new Error("Non-finite number in embedded job data.");
    }
    return value;
  }

  private readIdentifier(): string {
    this.skipTrivia();
    const match = this.source.slice(this.index).match(/^[A-Za-z_$][\w$]*/);
    if (match === null) {
      throw new Error("Expected an identifier in embedded job data.");
    }
    this.index += match[0].length;
    return match[0];
  }

  private skipTrivia(): void {
    while (this.index < this.source.length) {
      if (/\s/.test(this.source[this.index]!)) {
        this.index += 1;
      } else if (this.source.startsWith("//", this.index)) {
        const newline = this.source.indexOf("\n", this.index + 2);
        this.index = newline < 0 ? this.source.length : newline + 1;
      } else if (this.source.startsWith("/*", this.index)) {
        const end = this.source.indexOf("*/", this.index + 2);
        if (end < 0) throw new Error("Unterminated comment in embedded job data.");
        this.index = end + 2;
      } else {
        return;
      }
    }
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findJobRecord(value: unknown): JsonRecord | undefined {
  if (!isRecord(value)) return undefined;
  for (const key of ["job", "jobDetail", "jobPosting"]) {
    const field = Object.entries(value).find(
      ([name]) => name.replace(/[_-]/g, "").toLowerCase() === key.toLowerCase(),
    )?.[1];
    if (isRecord(field)) return field;
  }
  const nestedData = Object.entries(value).find(
    ([name]) => name.replace(/[_-]/g, "").toLowerCase() === "data",
  )?.[1];
  return nestedData === undefined ? undefined : findJobRecord(nestedData);
}

function parseAssignmentValue(source: string, start: number): unknown {
  const jsonParseCall = source
    .slice(start)
    .match(/^\s*JSON\.parse\s*\(/);
  if (jsonParseCall === null) {
    return new DataLiteralParser(source, start).parse();
  }
  const payload = new DataLiteralParser(
    source,
    start + jsonParseCall[0].length,
  ).parse();
  if (typeof payload !== "string") {
    throw new Error("JSON.parse payload must be a quoted string.");
  }
  return new DataLiteralParser(payload, 0).parse();
}

export function extractBaseVnJobData(html: string): BaseVnJobDataResult {
  const scripts = html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi);
  const assignment =
    /\bClient\s*\.\s*pageData(\s*\.\s*job|\s*\[\s*['"]job['"]\s*\])?\s*=/g;
  const failures: string[] = [];
  let assignmentFound = false;
  for (const match of scripts) {
    const source = match[1] ?? "";
    for (const occurrence of source.matchAll(assignment)) {
      assignmentFound = true;
      const start = occurrence.index + occurrence[0].length;
      try {
        const value = parseAssignmentValue(source, start);
        const job = occurrence[1] === undefined ? findJobRecord(value) : value;
        if (isRecord(job)) return { status: "found", data: job, warnings: failures };
        failures.push("Client.pageData must contain a job object.");
      } catch (error) {
        failures.push(
          error instanceof Error
            ? `Client.pageData.job could not be parsed: ${error.message}`
            : "Client.pageData.job could not be parsed.",
        );
      }
    }
  }
  return assignmentFound
    ? { status: "invalid", reason: failures.join(" ") }
    : { status: "missing" };
}

export function getBaseVnField(
  data: JsonRecord | undefined,
  names: readonly string[],
): { value: unknown; fieldPath: string } | undefined {
  if (data === undefined) return undefined;
  for (const name of names) {
    const normalizedName = name.replace(/[_-]/g, "").toLowerCase();
    for (const [key, value] of Object.entries(data)) {
      if (
        key.replace(/[_-]/g, "").toLowerCase() === normalizedName &&
        value !== null &&
        value !== undefined
      ) {
        return { value, fieldPath: `Client.pageData.job.${key}` };
      }
    }
  }
  return undefined;
}
