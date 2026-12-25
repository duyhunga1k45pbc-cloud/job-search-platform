export interface HtmlMetadata {
  title?: string;
  titleSource?: "meta" | "document";
  description?: string;
  siteName?: string;
  openGraphType?: string;
}

export interface HtmlApplicationDeadline {
  value: string;
  extractionMethod: "metadata" | "html";
  fieldPath: string;
}

export interface HtmlFieldValue {
  value: string;
  extractionMethod: "metadata" | "html";
  fieldPath: string;
}

export interface ExtractedJobLink {
  url: string;
  anchorText?: string;
}

function decodeEntities(value: string): string {
  const namedEntities: Record<string, string> = {
    amp: "&",
    apos: "'",
    bull: "•",
    cent: "¢",
    copy: "©",
    euro: "€",
    gt: ">",
    hellip: "…",
    laquo: "«",
    lt: "<",
    ldquo: "“",
    lsquo: "‘",
    mdash: "—",
    middot: "·",
    nbsp: " ",
    ndash: "–",
    pound: "£",
    quot: '"',
    raquo: "»",
    rdquo: "”",
    reg: "®",
    rsquo: "’",
    trade: "™",
    yen: "¥",
  };
  return value
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (entity, code: string) => {
      if (code[0] !== "#") {
        return namedEntities[code.toLowerCase()] ?? entity;
      }
      const radix = code[1]?.toLowerCase() === "x" ? 16 : 10;
      const digits = radix === 16 ? code.slice(2) : code.slice(1);
      const point = Number.parseInt(digits, radix);
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff
        ? String.fromCodePoint(point)
        : "\uFFFD";
    });
}

export function textFromHtml(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<[^>]*>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function parseAttributes(attributes: string): Map<string, string> {
  const parsed = new Map<string, string>();
  const attributePattern =
    /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of attributes.matchAll(attributePattern)) {
    const name = match[1]?.toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (name !== undefined) {
      parsed.set(name, decodeEntities(value).trim());
    }
  }
  return parsed;
}

function metaValue(
  html: string,
  keyNames: readonly string[],
): string | undefined {
  return metaEntry(html, keyNames)?.value;
}

function metaEntry(
  html: string,
  keyNames: readonly string[],
): { key: string; value: string } | undefined {
  for (const match of html.matchAll(/<meta\b([^>]*)>/gi)) {
    const attributes = parseAttributes(match[1] ?? "");
    const key =
      attributes.get("property")?.toLowerCase() ??
      attributes.get("name")?.toLowerCase();
    if (key !== undefined && keyNames.includes(key)) {
      const content = attributes.get("content")?.trim();
      if (content !== undefined && content.length > 0) {
        return { key, value: content };
      }
    }
  }
  return undefined;
}

function firstTagText(html: string, tag: string): string | undefined {
  const match = html.match(
    new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, "i"),
  );
  const text = match?.[1] === undefined ? undefined : textFromHtml(match[1]);
  return text === "" ? undefined : text;
}

export function extractHtmlMetadata(html: string): HtmlMetadata {
  const metaTitle = metaValue(html, ["og:title", "twitter:title"]);
  const documentTitle = firstTagText(html, "title");
  const title = metaTitle ?? documentTitle;
  const description = metaValue(html, [
    "description",
    "og:description",
    "twitter:description",
  ]);
  const siteName = metaValue(html, ["og:site_name"]);
  const openGraphType = metaValue(html, ["og:type"]);
  return {
    ...(title === undefined ? {} : { title }),
    ...(title === undefined
      ? {}
      : { titleSource: metaTitle === undefined ? "document" as const : "meta" as const }),
    ...(description === undefined ? {} : { description }),
    ...(siteName === undefined ? {} : { siteName }),
    ...(openGraphType === undefined ? {} : { openGraphType }),
  };
}

export function extractHtmlEmployer(html: string): HtmlFieldValue | undefined {
  const explicitEmployer = metaEntry(html, ["company", "employer"]);
  if (explicitEmployer !== undefined) {
    return {
      value: explicitEmployer.value,
      extractionMethod: "metadata",
      fieldPath: `meta.${explicitEmployer.key}`,
    };
  }
  const metadata = extractHtmlMetadata(html);
  if (
    metadata.siteName !== undefined &&
    (metadata.openGraphType?.toLowerCase() === "job" ||
      metadata.openGraphType?.toLowerCase() === "jobposting")
  ) {
    return {
      value: metadata.siteName,
      extractionMethod: "metadata",
      fieldPath: "meta.og:site_name",
    };
  }
  return undefined;
}

export function extractHtmlHeading(html: string): string | undefined {
  return firstTagText(html, "h1");
}

export function extractCanonicalUrl(html: string): string | undefined {
  for (const match of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attributes = parseAttributes(match[1] ?? "");
    const rel = attributes.get("rel")?.toLowerCase().split(/\s+/) ?? [];
    const href = attributes.get("href");
    if (rel.includes("canonical") && href !== undefined && href.length > 0) {
      return href;
    }
  }
  return undefined;
}

function matchingElementEnd(
  html: string,
  tag: string,
  contentStart: number,
): number | undefined {
  const tokenPattern = new RegExp(`<\\/?${tag}\\b[^>]*>`, "gi");
  tokenPattern.lastIndex = contentStart;
  let depth = 1;
  for (const match of html.matchAll(tokenPattern)) {
    const token = match[0];
    if (/^<\//.test(token)) {
      depth -= 1;
    } else if (!/\/>$/.test(token)) {
      depth += 1;
    }
    if (depth === 0) return match.index + token.length;
  }
  return undefined;
}

function removeMatchingElements(
  html: string,
  shouldRemove: (tag: string, attributes: string) => boolean,
): string {
  const openingPattern = /<([a-z][\w:-]*)\b([^>]*)>/gi;
  let cursor = 0;
  let result = "";
  let match: RegExpExecArray | null;
  while ((match = openingPattern.exec(html)) !== null) {
    const tag = match[1]?.toLowerCase();
    if (tag === undefined || !shouldRemove(tag, match[2] ?? "")) continue;
    const end = matchingElementEnd(html, tag, openingPattern.lastIndex);
    if (end === undefined) continue;
    result += html.slice(cursor, match.index) + " ";
    cursor = end;
    openingPattern.lastIndex = end;
  }
  return result + html.slice(cursor);
}

function removeNonJobRegions(html: string): string {
  const withoutSemanticRegions = removeMatchingElements(
    html,
    (tag) =>
      ["script", "style", "noscript", "template", "nav", "aside", "footer", "header", "form"].includes(
        tag,
      ),
  );
  return removeMatchingElements(withoutSemanticRegions, (_tag, attributes) =>
    /(?:breadcrumb|sidebar|related|similar|recommended|other[-_ ]?jobs|job[-_ ]?(?:list|card)|pagination|social[-_ ]?share|application[-_ ]?(?:form|widget|panel)|apply[-_ ]?(?:form|widget))/i.test(
      attributes,
    ),
  );
}

function primaryHtml(html: string): string {
  return (
    html.match(/<(main|article)\b[^>]*>([\s\S]*?)<\/\1\s*>/i)?.[2] ?? html
  );
}

export function extractMainText(html: string): string | undefined {
  const text = textFromHtml(removeNonJobRegions(primaryHtml(html)));
  return text.length > 0 ? text : undefined;
}

function markedDescription(html: string): string | undefined {
  const openingPattern = /<(section|div|article)\b([^>]*)>/gi;
  const marker =
    /(?:job[-_ ]?(?:description|content)|description[-_ ]?content|responsibilities|job[-_ ]?detail[-_ ]?content|detail[-_ ]?job[-_ ]?content)/i;
  let match: RegExpExecArray | null;
  while ((match = openingPattern.exec(html)) !== null) {
    if (!marker.test(match[2] ?? "")) continue;
    const tag = match[1]!.toLowerCase();
    const end = matchingElementEnd(html, tag, openingPattern.lastIndex);
    if (end === undefined) continue;
    const cleaned = removeNonJobRegions(
      html.slice(openingPattern.lastIndex, end - tag.length - 3),
    );
    const text = textFromHtml(cleaned);
    if (text.length > 0) return text;
  }
  return undefined;
}

function descriptionAfterHeading(html: string): string | undefined {
  const headings = [...html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)];
  for (const heading of headings) {
    const headingText = textFromHtml(heading[2] ?? "")
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase();
    if (
      !/(?:job description|responsibilities|mo ta cong viec|nhiem vu cong viec)/.test(
        headingText,
      )
    ) {
      continue;
    }
    const level = Number(heading[1]);
    const start = heading.index + heading[0].length;
    const nextHeading = headings.find(
      (candidate) =>
        candidate.index > start && Number(candidate[1]) <= level,
    );
    const fragment = html.slice(start, nextHeading?.index ?? html.length);
    const text = textFromHtml(removeNonJobRegions(fragment));
    if (text.length > 0) return text;
  }
  return undefined;
}

export function extractHtmlJobDescription(html: string): string | undefined {
  const content = primaryHtml(html);
  const marked = markedDescription(content);
  if (marked !== undefined) return marked;
  const byHeading = descriptionAfterHeading(removeNonJobRegions(content));
  if (byHeading !== undefined) return byHeading;
  const primaryText = extractMainText(content);
  return primaryText !== undefined &&
    /responsibilities|qualifications|requirements|job description|job details|mô tả công việc|yêu cầu công việc|quyền lợi/i.test(
      primaryText,
    )
    ? primaryText
    : undefined;
}

export function normalizeJobDescriptionHtml(html: string): string | undefined {
  const extracted = extractHtmlJobDescription(html);
  if (extracted !== undefined) return extracted;
  const text = textFromHtml(removeNonJobRegions(html));
  return text.length > 0 ? text : undefined;
}

export function extractHtmlLabeledValue(
  html: string,
  labels: readonly string[],
): string | undefined {
  const labelPattern = labels
    .map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const source =
    html.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i)?.[1] ?? html;
  const lines = decodeEntities(
    source
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<(?:br|\/(?:p|div|li|section|article|h[1-6]|dt|dd|tr|td))\b[^>]*>/gi, "\n")
      .replace(/<[^>]*>/g, " ")
      .replace(/[ \t]+/g, " "),
  )
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const inlineLabel = new RegExp(
    `^(?:${labelPattern})\\s*(?:[:：-]\\s*)?(.+)$`,
    "i",
  );
  const onlyLabel = new RegExp(`^(?:${labelPattern})\\s*[:：-]?\\s*$`, "i");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const match = line.match(inlineLabel);
    const value = match?.[1]?.split(/\s*[|•]\s*/)[0]?.trim();
    if (value !== undefined && value.length > 0) return value;
    if (onlyLabel.test(line)) {
      const next = lines[index + 1];
      if (next !== undefined) return next;
    }
  }
  return undefined;
}

export function hasApplicationForm(html: string): boolean {
  for (const match of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form\s*>/gi)) {
    const attributes = parseAttributes(match[1] ?? "");
    const formHtml = match[2] ?? "";
    const formText = textFromHtml(formHtml);
    const action = attributes.get("action") ?? "";
    const isApplicationForm =
      /apply|application|resume|curriculum|ứng tuyển|ung tuyen|nộp hồ sơ|nop ho so/i.test(
        `${action} ${formText} ${formHtml}`,
      );
    if (isApplicationForm && /<(?:input|button|select|textarea)\b/i.test(formHtml)) {
      return true;
    }
  }
  return false;
}

function applicationDeadlineFromMetadata(html: string): HtmlApplicationDeadline | undefined {
  for (const match of html.matchAll(/<(meta|time)\b([^>]*)>/gi)) {
    const tag = match[1]?.toLowerCase();
    const attributes = parseAttributes(match[2] ?? "");
    const keys = [
      attributes.get("itemprop"),
      attributes.get("property"),
      attributes.get("name"),
    ]
      .filter((value): value is string => value !== undefined)
      .map((value) => value.toLowerCase());
    if (
      !keys.some((key) =>
        ["validthrough", "application:deadline", "job:validthrough", "deadline"].includes(key),
      )
    ) {
      continue;
    }
    const value =
      attributes.get(tag === "time" ? "datetime" : "content") ??
      attributes.get("datetime");
    if (value !== undefined && value.length > 0) {
      return {
        value,
        extractionMethod: "metadata",
        fieldPath: "validThrough",
      };
    }
  }
  return undefined;
}

export function extractApplicationDeadline(
  html: string,
): HtmlApplicationDeadline | undefined {
  const metadataDeadline = applicationDeadlineFromMetadata(html);
  if (metadataDeadline !== undefined) {
    return metadataDeadline;
  }

  const pageText = extractMainText(html) ?? textFromHtml(html);
  const label =
    /(?:application\s+deadline|closing\s+date|apply\s+before|deadline|hạn\s*(?:nộp\s*hồ\s*sơ|ứng\s*tuyển)?|thời\s*(?:hạn|gian)\s*ứng\s*tuyển|ngày\s*hết\s*hạn)/i;
  const date =
    /(?:\d{4}-\d{2}-\d{2}(?:[tT][0-9:.+\-Z]+)?|\d{1,2}[./-]\d{1,2}(?:[./-]\d{4})?)/g;
  for (const match of pageText.matchAll(new RegExp(`${label.source}[\\s:：-]{0,20}([^.!?]{0,100})`, "gi"))) {
    const dateMatches = [...(match[1] ?? "").matchAll(date)].map((item) => item[0]);
    if (dateMatches.length > 0) {
      const rawValue =
        dateMatches.length > 1
          ? `${dateMatches[0]} — ${dateMatches.at(-1)}`
          : dateMatches[0]!;
      const value = normalizeDeadlineDate(rawValue);
      return {
        value,
        extractionMethod: "html",
        fieldPath: "applicationDeadline",
      };
    }
  }
  return undefined;
}

function normalizeDeadlineDate(value: string): string {
  const dates = [
    ...value.matchAll(
      /(?:\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{4})/g,
    ),
  ];
  const candidate = dates.at(-1)?.[0];
  if (candidate === undefined) return value;
  const iso = candidate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const localized = candidate.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  const parts =
    iso === null
      ? localized === null
        ? undefined
        : [localized[3], localized[2], localized[1]]
      : [iso[1], iso[2], iso[3]];
  if (parts === undefined) return value;
  const [yearText, monthText, dayText] = parts;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return value;
  }
  return `${yearText!.padStart(4, "0")}-${monthText!.padStart(2, "0")}-${dayText!.padStart(2, "0")}`;
}

export function extractHtmlPublishedDate(html: string): HtmlFieldValue | undefined {
  for (const match of html.matchAll(/<(meta|time)\b([^>]*)>/gi)) {
    const tag = match[1]?.toLowerCase();
    const attributes = parseAttributes(match[2] ?? "");
    const keys = [
      attributes.get("itemprop"),
      attributes.get("property"),
      attributes.get("name"),
    ]
      .filter((value): value is string => value !== undefined)
      .map((value) => value.toLowerCase());
    if (
      !keys.some((key) =>
        ["datepublished", "dateposted", "article:published_time", "published_time"].includes(key),
      )
    ) {
      continue;
    }
    const value =
      attributes.get(tag === "time" ? "datetime" : "content") ??
      attributes.get("datetime");
    if (value !== undefined && value.length > 0) {
      return {
        value,
        extractionMethod: "metadata",
        fieldPath: "datePosted",
      };
    }
  }

  const value = extractHtmlLabeledValue(html, [
    "date posted",
    "published on",
    "ngày đăng",
    "đăng ngày",
  ]);
  return value === undefined
    ? undefined
    : { value, extractionMethod: "html", fieldPath: "datePosted" };
}

export function extractJobLinkCount(html: string): number {
  let count = 0;
  for (const match of html.matchAll(/<a\b([^>]*)>/gi)) {
    const attributes = parseAttributes(match[1] ?? "");
    const href = attributes.get("href")?.toLowerCase();
    if (href !== undefined && /\/(jobs?|careers?|openings?|positions?)(\/|[?#]|$)/.test(href)) {
      count += 1;
    }
  }
  return count;
}

function isSpecificJobLink(url: URL): boolean {
  const path = url.pathname;
  const segments = path.split("/").filter(Boolean);
  return (
    /\/(?:jobs?|positions?|openings?|vacancies)\/[^/?#]+/i.test(path) ||
    /\/careers?\/[^/?#]+/i.test(path) ||
    (/^jobs\.lever\.co$/i.test(url.hostname) && segments.length >= 2) ||
    (/myworkdayjobs\.com$/i.test(url.hostname) && /\/job\//i.test(path)) ||
    (/greenhouse\.io$/i.test(url.hostname) && /\/jobs?\//i.test(path))
  );
}

export function extractJobLinks(
  html: string,
  baseUrl: string,
  maxLinks = 50,
): ExtractedJobLink[] {
  if (!Number.isInteger(maxLinks) || maxLinks < 1 || maxLinks > 100) {
    throw new RangeError("The maximum extracted job-link count must be 1 through 100.");
  }
  const links: ExtractedJobLink[] = [];
  const seen = new Set<string>();
  const content = removeNonJobRegions(
    html.replace(/<!--[\s\S]*?-->/g, " "),
  );
  for (const match of content.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const attributes = parseAttributes(match[1] ?? "");
    const href = attributes.get("href");
    if (href === undefined || href.length === 0) continue;

    let url: URL;
    try {
      url = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username.length > 0 ||
      url.password.length > 0 ||
      !isSpecificJobLink(url)
    ) {
      continue;
    }
    url.hash = "";
    const normalizedUrl = url.toString();
    if (seen.has(normalizedUrl)) continue;
    seen.add(normalizedUrl);
    const anchorText = textFromHtml(match[2] ?? "");
    links.push({
      url: normalizedUrl,
      ...(anchorText.length === 0 ? {} : { anchorText }),
    });
    if (links.length >= maxLinks) break;
  }
  return links;
}

export function getJsonLdBlocks(html: string): string[] {
  const blocks: string[] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attributes = parseAttributes(match[1] ?? "");
    if (attributes.get("type")?.split(";")[0]?.toLowerCase() === "application/ld+json") {
      blocks.push(match[2] ?? "");
    }
  }
  return blocks;
}
