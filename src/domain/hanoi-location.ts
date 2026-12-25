import type { Evidence, JobLead } from "./models.js";

export type HanoiLocationStatus =
  | "confirmedHanoi"
  | "outsideHanoi"
  | "remoteOnly"
  | "unknown";

export interface HanoiLocationVerification {
  status: HanoiLocationStatus;
  reason: string;
}

export interface JobLocationVerification extends HanoiLocationVerification {
  leadId: string;
}

export const HANOI_CANONICAL_NAME = "Hanoi";

const outsideHanoiPlaces = [
  "Ho Chi Minh City",
  "Ho Chi Minh",
  "HCMC",
  "Saigon",
  "Sài Gòn",
  "Da Nang",
  "Đà Nẵng",
  "Hai Phong",
  "Hải Phòng",
  "Can Tho",
  "Cần Thơ",
  "Hue",
  "Huế",
  "Nha Trang",
  "Da Lat",
  "Đà Lạt",
  "Binh Duong",
  "Bình Dương",
  "Bac Ninh",
  "Bắc Ninh",
  "Dong Nai",
  "Đồng Nai",
  "Hai Duong",
  "Hải Dương",
  "Hung Yen",
  "Hưng Yên",
  "Nam Dinh",
  "Nam Định",
  "Thai Nguyen",
  "Thái Nguyên",
  "Thanh Hoa",
  "Thanh Hóa",
  "Nghe An",
  "Nghệ An",
  "Quang Ninh",
  "Quảng Ninh",
  "Khanh Hoa",
  "Khánh Hòa",
  "Binh Dinh",
  "Bình Định",
  "Long An",
  "Tien Giang",
  "Tiền Giang",
  "Vung Tau",
  "Vũng Tàu",
  "An Giang",
  "Bac Giang",
  "Bắc Giang",
  "Bac Lieu",
  "Bạc Liêu",
  "Ben Tre",
  "Bến Tre",
  "Binh Phuoc",
  "Bình Phước",
  "Binh Thuan",
  "Bình Thuận",
  "Ca Mau",
  "Cà Mau",
  "Dak Lak",
  "Đắk Lắk",
  "Dak Nong",
  "Đắk Nông",
  "Dien Bien",
  "Điện Biên",
  "Dong Thap",
  "Đồng Tháp",
  "Gia Lai",
  "Ha Giang",
  "Hà Giang",
  "Ha Nam",
  "Hà Nam",
  "Ha Tinh",
  "Hà Tĩnh",
  "Hau Giang",
  "Hậu Giang",
  "Hoa Binh",
  "Hòa Bình",
  "Kien Giang",
  "Kiên Giang",
  "Kon Tum",
  "Lai Chau",
  "Lai Châu",
  "Lam Dong",
  "Lâm Đồng",
  "Lang Son",
  "Lạng Sơn",
  "Lao Cai",
  "Lào Cai",
  "Nam Dinh",
  "Ninh Binh",
  "Ninh Bình",
  "Ninh Thuan",
  "Ninh Thuận",
  "Phu Tho",
  "Phú Thọ",
  "Phu Yen",
  "Phú Yên",
  "Quang Binh",
  "Quảng Bình",
  "Quang Nam",
  "Quảng Nam",
  "Quang Ngai",
  "Quảng Ngãi",
  "Quang Tri",
  "Quảng Trị",
  "Soc Trang",
  "Sóc Trăng",
  "Son La",
  "Sơn La",
  "Tay Ninh",
  "Tây Ninh",
  "Thai Binh",
  "Thái Bình",
  "Tra Vinh",
  "Trà Vinh",
  "Tuyen Quang",
  "Tuyên Quang",
  "Vinh Long",
  "Vĩnh Long",
  "Vinh Phuc",
  "Vĩnh Phúc",
  "Yen Bai",
  "Yên Bái",
  "United States",
  "USA",
  "Hoa Ky",
  "Chicago",
  "Pittsburgh",
  "United Kingdom",
  "UK",
  "London",
  "Canada",
  "Toronto",
  "Vancouver",
  "Australia",
  "Sydney",
  "Melbourne",
  "India",
  "Bengaluru",
  "Bangalore",
  "Hyderabad",
  "Pune",
  "Mumbai",
  "Delhi",
  "Singapore",
  "Japan",
  "Tokyo",
  "Germany",
  "Berlin",
  "France",
  "Paris",
  "Poland",
  "Warsaw",
  "Kenya",
  "Nairobi",
  "Philippines",
  "Manila",
  "Indonesia",
  "Jakarta",
  "Malaysia",
  "Kuala Lumpur",
  "Thailand",
  "Bangkok",
  "Netherlands",
  "Amsterdam",
  "Ireland",
  "Dublin",
  "Dubai",
] as const;

const strongRemoteOnlyPattern =
  /\b(?:fully remote|remote[- ]only|100\s*%\s*remote|remote position|remote role|remote job|work from anywhere|anywhere in (?:the world|vietnam)|work[- ]from[- ]home|wfh)\b|(?:hoàn toàn từ xa|chỉ làm từ xa|làm việc từ xa toàn thời gian|remote toàn thời gian|làm online ở bất kỳ đâu)/i;
const remoteModePattern = /\bremote\b|\bwork from home\b|\bwfh\b|từ xa/i;
const remoteTitleLabelPattern =
  /(?:^|[\s([|,;])(?:fully\s+)?remote(?:$|[\s)\]|,;])/i;
const nonRemoteModePattern =
  /\b(?:hybrid|on[- ]?site|in[- ]office|office[- ]based)\b|(?:kết hợp|tại văn phòng)/i;

export function normalizeLocationText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[.#/+_-]+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function containsHanoiAlias(value: string): boolean {
  const normalized = ` ${normalizeLocationText(value)} `;
  return [" hanoi ", " ha noi ", " hn "].some((alias) =>
    normalized.includes(alias),
  );
}

export function isHanoiName(value: string): boolean {
  return ["hanoi", "ha noi", "hn"].includes(normalizeLocationText(value));
}

function isRemoteOnlyLocation(value: string, isLocationField = false): boolean {
  if (strongRemoteOnlyPattern.test(value)) return true;
  if (!isLocationField) return false;
  return (
    remoteModePattern.test(value) &&
    !nonRemoteModePattern.test(value)
  );
}

function containsOutsideHanoiPlace(value: string): string | undefined {
  const normalized = ` ${normalizeLocationText(value)} `;
  return outsideHanoiPlaces.find((place) =>
    normalized.includes(` ${normalizeLocationText(place)} `),
  );
}

export function verifyHanoiLocation(
  location: Evidence<string>,
  description?: Evidence<string>,
): HanoiLocationVerification {
  const descriptionText =
    description?.status === "observed" ? description.value : "";
  if (
    (location.status === "observed" &&
      isRemoteOnlyLocation(location.value, true)) ||
    isRemoteOnlyLocation(descriptionText)
  ) {
    return {
      status: "remoteOnly",
      reason: "The job is explicitly described as remote-only.",
    };
  }
  if (location.status !== "observed") {
    return {
      status: "unknown",
      reason: "Job-level location evidence is missing.",
    };
  }
  const outsidePlace = containsOutsideHanoiPlace(location.value);
  if (outsidePlace !== undefined) {
    return {
      status: "outsideHanoi",
      reason: `Job-level location evidence identifies ${outsidePlace}, outside Hanoi.`,
    };
  }
  if (containsHanoiAlias(location.value)) {
    return {
      status: "confirmedHanoi",
      reason: "Job-level location evidence identifies Hanoi.",
    };
  }
  return {
    status: "unknown",
    reason: "Observed location does not confirm Hanoi or another specific location.",
  };
}

export function verifyJobLeadLocation(
  lead: Pick<JobLead, "id" | "location" | "description">,
): JobLocationVerification {
  return {
    leadId: lead.id,
    ...verifyHanoiLocation(lead.location, lead.description),
  };
}

function searchTitleHasLocation(title: string, place: string): boolean {
  const text = normalizeLocationText(title);
  const term = normalizeLocationText(place).replace(/\s+/g, "\\s+");
  return new RegExp(`(?:^|\\s)${term}(?:$|\\s)`, "i").test(text);
}

function searchSnippetHasJobLocation(snippet: string, place: string): boolean {
  const text = normalizeLocationText(snippet);
  const term = normalizeLocationText(place).replace(/\s+/g, "\\s+");
  return new RegExp(
    `(?:job\\s+)?(?:work\\s+)?location\\b[^.!?\\n]{0,50}\\b${term}\\b|\\b(?:role|position|job)\\b[^.!?\\n]{0,60}\\b(?:in|at|based\\s+in|located\\s+in)\\s+${term}\\b|(?:dia diem(?: lam viec)?|noi lam viec)\\b[^.!?\\n]{0,50}\\b${term}\\b`,
    "i",
  ).test(text);
}

export function classifySearchResultLocation(
  title: string,
  snippet: string,
): HanoiLocationStatus {
  if (
    strongRemoteOnlyPattern.test(title) ||
    strongRemoteOnlyPattern.test(snippet) ||
    remoteTitleLabelPattern.test(title) ||
    /(?:^|[|,;])\s*(?:location\s*[:：-]\s*)?(?:remote|work from home|wfh)(?:$|[|,;.])/i.test(
      snippet,
    )
  ) {
    return "remoteOnly";
  }

  const outsidePlace = outsideHanoiPlaces.find((place) =>
    searchTitleHasLocation(title, place) ||
    searchSnippetHasJobLocation(snippet, place),
  );
  if (outsidePlace !== undefined) return "outsideHanoi";

  const hanoiMentionedInTitle = searchTitleHasLocation(title, "Hanoi") ||
    searchTitleHasLocation(title, "Ha Noi") ||
    searchTitleHasLocation(title, "HN");
  const hanoiMentionedInSnippet =
    searchSnippetHasJobLocation(snippet, "Hanoi") ||
    searchSnippetHasJobLocation(snippet, "Ha Noi") ||
    searchSnippetHasJobLocation(snippet, "HN");
  return hanoiMentionedInTitle || hanoiMentionedInSnippet
    ? "confirmedHanoi"
    : "unknown";
}

export function hanoiQueryLocation(language: "en" | "vi"): string {
  return language === "en"
    ? '("Hanoi" OR "Ha Noi" OR "Hà Nội" OR "HN") Vietnam'
    : '("Hanoi" OR "Ha Noi" OR "Hà Nội" OR "HN") Việt Nam';
}
