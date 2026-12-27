import type { Priority } from "@shared/types/workspace";
import {
  addDaysISO,
  daysFromCivil,
  daysInMonth,
  epochDayToDow,
  epochDayToISO,
  formatDateISO,
  isoToEpochDay,
} from "./date";

export interface ParsedNaturalInput {
  raw: string;
  title: string;
  dueDate?: string;
  startTime?: string;
  endTime?: string;
  durationMinutes?: number;
  priority?: Priority;
  tags: string[];
  suggestedKind: "event" | "task";
  hasParsedMeta: boolean;
}

interface Span {
  start: number;
  end: number;
}

const MAX_MINUTE_OF_DAY = 23 * 60 + 59; // 1439 -> "23:59"
const DEFAULT_EVENT_DURATION_MINUTES = 60;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatMinutes(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(MAX_MINUTE_OF_DAY, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

function isValidCivilDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1970 || year > 2199) return false;
  if (month < 1 || month > 12) return false;
  return day >= 1 && day <= daysInMonth(year, month);
}

function makeISO(year: number, month: number, day: number): string {
  return epochDayToISO(daysFromCivil(year, month, day));
}

function parseSmallZhNumber(raw: string): number | null {
  if (/^\d+$/.test(raw)) return Number(raw);
  const digits: Record<string, number> = {
    零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4,
    五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
  };
  if (raw === "十") return 10;
  if (raw.length === 1 && raw in digits) return digits[raw];
  if (raw.startsWith("十")) {
    const ones = raw.slice(1);
    return ones in digits ? 10 + digits[ones] : null;
  }
  const tenIdx = raw.indexOf("十");
  if (tenIdx > 0) {
    const tens = digits[raw.slice(0, tenIdx)];
    if (tens === undefined) return null;
    const onesStr = raw.slice(tenIdx + 1);
    if (!onesStr) return tens * 10;
    const ones = digits[onesStr];
    return ones !== undefined ? tens * 10 + ones : null;
  }
  return null;
}

const ZH_WEEKDAY_MAP: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7,
};

const EN_WEEKDAY_MAP: Record<string, number> = {
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
  sun: 7, sunday: 7,
};

function resolveWeekday(
  todayZ: number,
  targetIsoDow: number, // 1=Mon .. 7=Sun
  modifier: "this" | "next" | "upcoming"
): string {
  const dow = epochDayToDow(todayZ);
  const todayIsoDow = dow === 0 ? 7 : dow;
  const mondayZ = todayZ - (todayIsoDow - 1);

  if (modifier === "this") {
    return epochDayToISO(mondayZ + (targetIsoDow - 1));
  }
  if (modifier === "next") {
    return epochDayToISO(mondayZ + 7 + (targetIsoDow - 1));
  }
  const diff = (targetIsoDow - todayIsoDow + 7) % 7;
  return epochDayToISO(todayZ + diff);
}

type PeriodHint = "dawn" | "am" | "noon" | "pm" | "evening" | null;

function adjustHourByPeriod(hour: number, period: PeriodHint): number | null {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  if (!period) return hour;
  if (period === "dawn") {
    if (hour === 12) return 0;
    return hour <= 6 ? hour : hour;
  }
  if (period === "am") {
    if (hour === 12) return 0;
    return hour;
  }
  if (period === "noon") {
    if (hour >= 1 && hour <= 5) return hour + 12;
    return hour;
  }
  if (period === "pm") {
    if (hour >= 1 && hour <= 11) return hour + 12;
    return hour;
  }
  if (period === "evening") {
    if (hour >= 1 && hour <= 11) return hour + 12;
    return hour;
  }
  return hour;
}

function classifyZhPeriod(p?: string): PeriodHint {
  if (!p) return null;
  if (p === "凌晨" || p === "半夜") return "dawn";
  if (p === "早上" || p === "早晨" || p === "早" || p === "上午" || p === "明早" || p === "今早") return "am";
  if (p === "中午" || p === "午") return "noon";
  if (p === "下午" || p === "午后" || p === "午後") return "pm";
  if (p === "傍晚" || p === "晚上" || p === "晚" || p === "夜间" || p === "夜里" || p === "今晚" || p === "明晚") return "evening";
  return null;
}

function spansOverlap(a: Span, b: Span): boolean {
  return a.start < b.end && b.start < a.end;
}

function addSpanIfFree(spans: Span[], start: number, end: number): boolean {
  const candidate: Span = { start, end };
  for (let i = 0; i < spans.length; i++) {
    if (spansOverlap(spans[i], candidate)) return false;
  }
  spans.push(candidate);
  return true;
}

function stripSpans(text: string, spans: Span[]): string {
  if (spans.length === 0) return text.trim();
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i];
    if (s.start > cursor) {
      out += text.slice(cursor, s.start);
      out += " ";
    }
    if (s.end > cursor) cursor = s.end;
  }
  if (cursor < text.length) out += text.slice(cursor);

  return out
    .replace(/\s+/g, " ")
    .replace(/^[\s,，、:：;；\-—·~～/]+/, "")
    .replace(/[\s,，、:：;；\-—·~～/]+$/, "")
    .trim();
}

/**
 * Deterministic, zero-dependency Chinese & English natural-language quick-capture parser.
 * Extracts date, time, duration, priority, and #tags while cleanly preserving the core title.
 */
export function parseNaturalInput(raw: string, now: Date = new Date()): ParsedNaturalInput {
  const trimmedRaw = raw.trim();
  if (!trimmedRaw) {
    return {
      raw,
      title: "",
      tags: [],
      suggestedKind: "task",
      hasParsedMeta: false,
    };
  }

  const todayISO = formatDateISO(now);
  const todayZ = isoToEpochDay(todayISO);
  const currentYear = now.getFullYear();

  const spans: Span[] = [];
  const tags: string[] = [];
  const tagSet = new Set<string>();
  let priority: Priority | undefined;
  let dueDate: string | undefined;
  let inferredPeriod: PeriodHint = null;
  let startMinutes: number | undefined;
  let explicitEndMinutes: number | undefined;
  let durationMinutes: number | undefined;

  // 1. Extract #tags (skip URL fragments like http://...#hash by requiring start or whitespace)
  const tagRe = /(?:^|\s)#([^\s#,，。.;；!！?？]+)/gu;
  for (const m of trimmedRaw.matchAll(tagRe)) {
    const full = m[0];
    const tag = m[1].trim();
    if (!tag || m.index === undefined) continue;
    const hashOffset = full.indexOf("#");
    const spanStart = m.index + hashOffset;
    const spanEnd = m.index + full.length;
    if (addSpanIfFree(spans, spanStart, spanEnd)) {
      if (!tagSet.has(tag)) {
        tagSet.add(tag);
        tags.push(tag);
      }
    }
  }

  // 2. Extract priority (!高/!中/!低/!high/!medium/!low/!p1/!p2/!p3/紧急/重要)
  const bangPrioRe = /[!！](高|中|低|紧急|重要|high|medium|med|low|p1|p2|p3)(?=$|[\s,，。.;；!！?？\u4e00-\u9fa5])/gi;
  for (const m of trimmedRaw.matchAll(bangPrioRe)) {
    if (m.index === undefined) continue;
    const token = m[1].toLowerCase();
    let p: Priority | undefined;
    if (token === "高" || token === "紧急" || token === "重要" || token === "high" || token === "p1") p = "high";
    else if (token === "中" || token === "medium" || token === "med" || token === "p2") p = "medium";
    else if (token === "低" || token === "low" || token === "p3") p = "low";
    if (p && addSpanIfFree(spans, m.index, m.index + m[0].length)) {
      priority = p;
      break;
    }
  }

  if (!priority) {
    const zhPrioRe = /(?:^|[\s,，:：;；])(紧急|重要)(?=$|[\s,，:：;；!！])/g;
    for (const m of trimmedRaw.matchAll(zhPrioRe)) {
      if (m.index === undefined) continue;
      const word = m[1];
      const wordOffset = m[0].indexOf(word);
      const start = m.index + wordOffset;
      const end = start + word.length;
      if (addSpanIfFree(spans, start, end)) {
        priority = "high";
        break;
      }
    }
  }

  // 3. Extract explicit dates (YYYY-MM-DD, YYYY/MM/DD, YYYY年M月D日, M月D日/号, M-D, M/D)
  const fullIsoDateRe = /(?<![\d.])(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})[日号]?(?![\d.])/g;
  for (const m of trimmedRaw.matchAll(fullIsoDateRe)) {
    if (m.index === undefined) continue;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (isValidCivilDate(y, mo, d) && addSpanIfFree(spans, m.index, m.index + m[0].length)) {
      dueDate = makeISO(y, mo, d);
      break;
    }
  }

  if (!dueDate) {
    const zhMonthDayRe = /(?<!\d)(\d{1,2})月(\d{1,2})[日号](?!\d)/g;
    for (const m of trimmedRaw.matchAll(zhMonthDayRe)) {
      if (m.index === undefined) continue;
      const mo = Number(m[1]);
      const d = Number(m[2]);
      if (isValidCivilDate(currentYear, mo, d)) {
        let targetISO = makeISO(currentYear, mo, d);
        if (targetISO < todayISO && isValidCivilDate(currentYear + 1, mo, d)) {
          targetISO = makeISO(currentYear + 1, mo, d);
        }
        if (addSpanIfFree(spans, m.index, m.index + m[0].length)) {
          dueDate = targetISO;
          break;
        }
      }
    }
  }

  if (!dueDate) {
    const shortSlashDashDateRe = /(?:^|[\s,，])(\d{1,2})[-/](\d{1,2})(?=$|[\s,，:：;；\u4e00-\u9fa5])/g;
    for (const m of trimmedRaw.matchAll(shortSlashDashDateRe)) {
      if (m.index === undefined) continue;
      const mo = Number(m[1]);
      const d = Number(m[2]);
      const token = `${m[1]}${m[0].includes("-") ? "-" : "/"}${m[2]}`;
      const offset = m[0].indexOf(token);
      const start = m.index + offset;
      const end = start + token.length;
      if (isValidCivilDate(currentYear, mo, d)) {
        let targetISO = makeISO(currentYear, mo, d);
        if (targetISO < todayISO && isValidCivilDate(currentYear + 1, mo, d)) {
          targetISO = makeISO(currentYear + 1, mo, d);
        }
        if (addSpanIfFree(spans, start, end)) {
          dueDate = targetISO;
          break;
        }
      }
    }
  }

  // 4. Extract relative dates (今天/今日/今晚/今早/明天/明日/明早/明晚/后天/大后天/today/tomorrow/tonight)
  if (!dueDate) {
    const zhRelRe = /(大后天|后天|大後天|後天|今天|今日|今晚|今早|明天|明日|明早|明晚)/g;
    for (const m of trimmedRaw.matchAll(zhRelRe)) {
      if (m.index === undefined) continue;
      const word = m[1];
      let delta = 0;
      if (word === "大后天" || word === "大後天") delta = 3;
      else if (word === "后天" || word === "後天") delta = 2;
      else if (word === "明天" || word === "明日" || word === "明早" || word === "明晚") delta = 1;
      else delta = 0;

      if (addSpanIfFree(spans, m.index, m.index + word.length)) {
        dueDate = addDaysISO(todayISO, delta);
        if (word === "今晚" || word === "明晚") inferredPeriod = "evening";
        else if (word === "今早" || word === "明早") inferredPeriod = "am";
        break;
      }
    }
  }

  if (!dueDate) {
    const enRelRe = /\b(today|tomorrow|tonight)\b/gi;
    for (const m of trimmedRaw.matchAll(enRelRe)) {
      if (m.index === undefined) continue;
      const word = m[1].toLowerCase();
      if (addSpanIfFree(spans, m.index, m.index + m[0].length)) {
        if (word === "tomorrow") {
          dueDate = addDaysISO(todayISO, 1);
        } else {
          dueDate = todayISO;
          if (word === "tonight") inferredPeriod = "evening";
        }
        break;
      }
    }
  }

  // 5. Extract weekdays (本周X/这周X/下周X/周X/星期X/礼拜X/this mon/next fri/mon..sun)
  if (!dueDate) {
    const zhWeekRe = /(本周|这周|這周|下个?周|下个?星期|下个?礼拜|周|星期|礼拜)([一二三四五六日天])/g;
    for (const m of trimmedRaw.matchAll(zhWeekRe)) {
      if (m.index === undefined) continue;
      const prefix = m[1];
      const targetIsoDow = ZH_WEEKDAY_MAP[m[2]];
      if (!targetIsoDow) continue;
      const modifier: "this" | "next" | "upcoming" =
        prefix.startsWith("下") ? "next" : prefix.startsWith("本") || prefix.startsWith("这") || prefix.startsWith("這") ? "this" : "upcoming";
      if (addSpanIfFree(spans, m.index, m.index + m[0].length)) {
        dueDate = resolveWeekday(todayZ, targetIsoDow, modifier);
        break;
      }
    }
  }

  if (!dueDate) {
    const enWeekRe = /\b(?:(this|next)\s+)?(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)\b/gi;
    for (const m of trimmedRaw.matchAll(enWeekRe)) {
      if (m.index === undefined) continue;
      const modRaw = m[1]?.toLowerCase();
      const dayRaw = m[2].toLowerCase();
      const targetIsoDow = EN_WEEKDAY_MAP[dayRaw];
      if (!targetIsoDow) continue;
      const modifier: "this" | "next" | "upcoming" =
        modRaw === "next" ? "next" : modRaw === "this" ? "this" : "upcoming";
      if (addSpanIfFree(spans, m.index, m.index + m[0].length)) {
        dueDate = resolveWeekday(todayZ, targetIsoDow, modifier);
        break;
      }
    }
  }

  // 6. Extract duration (1小时30分 / 1h30m / 1.5小时 / 2h / 30分钟 / 45m / 半小时 / 1个半小时)
  const compoundDurRe = /(\d+)\s*(?:个?小时|hrs?|h)\s*(\d+)\s*(?:分钟?|mins?|m)\b/gi;
  for (const m of trimmedRaw.matchAll(compoundDurRe)) {
    if (m.index === undefined) continue;
    const mins = Number(m[1]) * 60 + Number(m[2]);
    if (mins > 0 && addSpanIfFree(spans, m.index, m.index + m[0].length)) {
      durationMinutes = mins;
      break;
    }
  }

  if (durationMinutes === undefined) {
    const zhHalfHourRe = /(?:(\d+)\s*个半小时|半个?小时)/g;
    for (const m of trimmedRaw.matchAll(zhHalfHourRe)) {
      if (m.index === undefined) continue;
      const hrs = m[1] ? Number(m[1]) : 0;
      const mins = hrs * 60 + 30;
      if (addSpanIfFree(spans, m.index, m.index + m[0].length)) {
        durationMinutes = mins;
        break;
      }
    }
  }

  if (durationMinutes === undefined) {
    const singleDurRe = /(?<![\d.:])(\d+(?:\.\d+)?)\s*(个?小时|小时|分钟|hours?|hrs?|h|minutes?|mins?|m)(?=$|[\s,，。.;；!！?？\u4e00-\u9fa5])/gi;
    for (const m of trimmedRaw.matchAll(singleDurRe)) {
      if (m.index === undefined) continue;
      const amount = Number(m[1]);
      const unit = m[2].toLowerCase();
      if (!Number.isFinite(amount) || amount <= 0) continue;
      const isHour = unit.includes("小时") || unit.startsWith("h");
      const mins = Math.max(1, Math.round(isHour ? amount * 60 : amount));
      if (addSpanIfFree(spans, m.index, m.index + m[0].length)) {
        durationMinutes = mins;
        break;
      }
    }
  }

  // 7. Extract time or time range
  // 7a. Explicit colon time range: 14:00-15:30 / 9:00~10:30
  const colonRangeRe = /(?<![\d:])(凌晨|早上|早晨|上午|中午|下午|午后|傍晚|晚上|夜间|夜里)?\s*(\d{1,2}):(\d{2})\s*[-~～到至]\s*(凌晨|早上|早晨|上午|中午|下午|午后|傍晚|晚上|夜间|夜里)?\s*(\d{1,2}):(\d{2})(?!\d)/g;
  for (const m of trimmedRaw.matchAll(colonRangeRe)) {
    if (m.index === undefined) continue;
    const p1 = classifyZhPeriod(m[1]) ?? inferredPeriod;
    const p2 = classifyZhPeriod(m[4]) ?? p1;
    const h1 = adjustHourByPeriod(Number(m[2]), p1);
    const min1 = Number(m[3]);
    const h2 = adjustHourByPeriod(Number(m[5]), p2);
    const min2 = Number(m[6]);
    if (
      h1 !== null && h2 !== null &&
      min1 >= 0 && min1 <= 59 && min2 >= 0 && min2 <= 59
    ) {
      const sMin = h1 * 60 + min1;
      const eMin = Math.min(MAX_MINUTE_OF_DAY, h2 * 60 + min2);
      if (eMin > sMin && addSpanIfFree(spans, m.index, m.index + m[0].length)) {
        startMinutes = sMin;
        explicitEndMinutes = eMin;
        if (durationMinutes === undefined) durationMinutes = eMin - sMin;
        break;
      }
    }
  }

  // 7b. 12h English am/pm: 3pm, 3:30pm, 9:00 am
  if (startMinutes === undefined) {
    const ampmRe = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/gi;
    for (const m of trimmedRaw.matchAll(ampmRe)) {
      if (m.index === undefined) continue;
      let h = Number(m[1]);
      const min = m[2] ? Number(m[2]) : 0;
      const mer = m[3].toLowerCase();
      if (h < 1 || h > 12 || min < 0 || min > 59) continue;
      if (mer === "am") h = h === 12 ? 0 : h;
      else h = h === 12 ? 12 : h + 12;
      if (addSpanIfFree(spans, m.index, m.index + m[0].length)) {
        startMinutes = h * 60 + min;
        break;
      }
    }
  }

  // 7c. Chinese clock time: 上午9点 / 下午3点半 / 晚上8点15 / 14点30分 / 晚上八点半
  if (startMinutes === undefined) {
    const zhClockRe = /(凌晨|早上|早晨|上午|中午|下午|午后|傍晚|晚上|夜间|夜里)?\s*(\d{1,2}|[零〇一二两兩三四五六七八九十]{1,3})[点點](半|一刻|三刻|(\d{1,2})分?|([零〇一二两兩三四五六七八九十]{1,3})分?)?/g;
    for (const m of trimmedRaw.matchAll(zhClockRe)) {
      if (m.index === undefined) continue;
      const isArabicHour = /^\d+$/.test(m[2]);
      const rawH = parseSmallZhNumber(m[2]);
      if (rawH === null || rawH < 0 || rawH > 23) continue;
      const period = classifyZhPeriod(m[1]) ?? inferredPeriod;
      // Avoid false positives on idioms like "一点想法" / "三点建议" when using Chinese numerals without period or minute suffix
      if (!isArabicHour && !period && !m[3]) continue;
      const h = adjustHourByPeriod(rawH, period);
      if (h === null) continue;

      let min = 0;
      const tail = m[3];
      if (tail === "半") min = 30;
      else if (tail === "一刻") min = 15;
      else if (tail === "三刻") min = 45;
      else if (m[4]) min = Number(m[4]);
      else if (m[5]) {
        const parsedMin = parseSmallZhNumber(m[5]);
        if (parsedMin === null) continue;
        min = parsedMin;
      }
      if (min < 0 || min > 59) continue;

      if (addSpanIfFree(spans, m.index, m.index + m[0].length)) {
        startMinutes = h * 60 + min;
        break;
      }
    }
  }

  // 7d. 24h / colon time: 14:30 / 9:00 / 下午 3:30
  if (startMinutes === undefined) {
    const colonTimeRe = /(?<![\d:])(凌晨|早上|早晨|上午|中午|下午|午后|傍晚|晚上|夜间|夜里)?\s*(\d{1,2}):(\d{2})(?!\d)/g;
    for (const m of trimmedRaw.matchAll(colonTimeRe)) {
      if (m.index === undefined) continue;
      const rawH = Number(m[2]);
      const min = Number(m[3]);
      if (rawH < 0 || rawH > 23 || min < 0 || min > 59) continue;
      const period = classifyZhPeriod(m[1]) ?? inferredPeriod;
      const h = adjustHourByPeriod(rawH, period);
      if (h === null) continue;
      if (addSpanIfFree(spans, m.index, m.index + m[0].length)) {
        startMinutes = h * 60 + min;
        break;
      }
    }
  }

  let startTime: string | undefined;
  let endTime: string | undefined;

  if (startMinutes !== undefined) {
    const safeStart = Math.max(0, Math.min(MAX_MINUTE_OF_DAY, startMinutes));
    startTime = formatMinutes(safeStart);
    const dur = durationMinutes ?? DEFAULT_EVENT_DURATION_MINUTES;
    const rawEnd = explicitEndMinutes !== undefined ? explicitEndMinutes : safeStart + dur;
    const safeEnd = Math.max(safeStart, Math.min(MAX_MINUTE_OF_DAY, rawEnd));
    endTime = formatMinutes(safeEnd);
    if (!dueDate) {
      dueDate = todayISO;
    }
  }

  const strippedTitle = stripSpans(trimmedRaw, spans);
  const title = strippedTitle.length > 0 ? strippedTitle : trimmedRaw;

  const suggestedKind: "event" | "task" = startTime ? "event" : "task";
  const hasParsedMeta = Boolean(
    dueDate ||
      startTime ||
      endTime ||
      durationMinutes !== undefined ||
      priority ||
      tags.length > 0
  );

  return {
    raw,
    title,
    ...(dueDate ? { dueDate } : {}),
    ...(startTime ? { startTime } : {}),
    ...(endTime ? { endTime } : {}),
    ...(durationMinutes !== undefined ? { durationMinutes } : {}),
    ...(priority ? { priority } : {}),
    tags,
    suggestedKind,
    hasParsedMeta,
  };
}
