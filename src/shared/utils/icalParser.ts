import type { CalendarEvent, EventColor } from "@shared/types/workspace";
import { daysInMonth, formatDateISO } from "./date";

export interface IcalSubscriptionMeta {
  id: string;
  name: string;
  color: EventColor;
}

const MAX_MINUTE_OF_DAY = 23 * 60 + 59; // 1439 -> "23:59"

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatMinutes(total: number): string {
  const clamped = Math.max(0, Math.min(MAX_MINUTE_OF_DAY, Math.round(total)));
  return `${pad2(Math.floor(clamped / 60))}:${pad2(clamped % 60)}`;
}

/** Deterministic 32-bit FNV-1a hash as 8-char lowercase hex. */
function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function unescapeIcsText(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "\\" && i + 1 < raw.length) {
      const next = raw[++i];
      if (next === "n" || next === "N") out += "\n";
      else if (next === "," || next === ";" || next === "\\") out += next;
      else out += next;
    } else {
      out += raw[i];
    }
  }
  return out;
}

interface ParsedIcsDateTime {
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  minutes: number;
  isAllDay: boolean;
}

function parseIcsDateTime(value: string, params: string): ParsedIcsDateTime | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const isValueDate = /(?:^|;)VALUE=DATE(?:;|$)/i.test(params);

  // Full datetime: YYYYMMDDTHHMMSS(Z?) or YYYYMMDDTHHMM(Z?)
  const dtMatch = trimmed.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i);
  if (dtMatch && !isValueDate) {
    const y = Number(dtMatch[1]);
    const mo = Number(dtMatch[2]);
    const d = Number(dtMatch[3]);
    const hh = Number(dtMatch[4]);
    const mm = Number(dtMatch[5]);
    const ss = dtMatch[6] ? Number(dtMatch[6]) : 0;
    const isUtc = Boolean(dtMatch[7]);

    if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || hh > 23 || mm > 59 || ss > 59) {
      return null;
    }

    if (isUtc) {
      const localDate = new Date(Date.UTC(y, mo - 1, d, hh, mm, ss));
      if (Number.isNaN(localDate.getTime())) return null;
      const localMinutes = localDate.getHours() * 60 + localDate.getMinutes();
      return {
        date: formatDateISO(localDate),
        time: formatMinutes(localMinutes),
        minutes: localMinutes,
        isAllDay: false,
      };
    }

    const localMinutes = hh * 60 + mm;
    return {
      date: `${dtMatch[1]}-${dtMatch[2]}-${dtMatch[3]}`,
      time: formatMinutes(localMinutes),
      minutes: localMinutes,
      isAllDay: false,
    };
  }

  // All-day date: YYYYMMDD
  const dateMatch = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateMatch) {
    const y = Number(dateMatch[1]);
    const mo = Number(dateMatch[2]);
    const d = Number(dateMatch[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
    return {
      date: `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`,
      time: "09:00",
      minutes: 9 * 60,
      isAllDay: true,
    };
  }

  return null;
}

/** Parse RFC 5545 DURATION like PT1H30M, PT45M, P1D into minutes. */
function parseIcsDurationMinutes(value: string): number | null {
  const m = value.trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (!m || m[1] === "-") return null;
  const weeks = m[2] ? Number(m[2]) : 0;
  const days = m[3] ? Number(m[3]) : 0;
  const hours = m[4] ? Number(m[4]) : 0;
  const mins = m[5] ? Number(m[5]) : 0;
  const secs = m[6] ? Number(m[6]) : 0;
  const total = ((weeks * 7 + days) * 24 + hours) * 60 + mins + Math.round(secs / 60);
  return total > 0 ? total : null;
}

const MEETING_URL_RE =
  /https?:\/\/(?:[\w-]+\.)?(?:zoom\.us|zoom\.com\.cn|vc\.feishu\.cn|meetings\.feishu\.cn|vc\.larksuite\.com|meetings\.larksuite\.com|meeting\.tencent\.com|voovmeeting\.com|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|meeting\.dingtalk\.com|webex\.com)\/[^\s<>"'()）\]，。;；]+/i;

const GENERIC_URL_RE = /https?:\/\/[^\s<>"'()）\]，。;；]+/i;

function cleanUrl(raw: string): string {
  return raw.trim().replace(/[.,;:!?)\]>'"，。；！？）]+$/, "");
}

function extractMeetingUrl(urlProp: string, location: string, description: string): string | undefined {
  const direct = cleanUrl(urlProp);
  if (/^https?:\/\//i.test(direct)) return direct;

  const combined = `${location}\n${description}`;
  const meetingMatch = combined.match(MEETING_URL_RE);
  if (meetingMatch) return cleanUrl(meetingMatch[0]);

  const genericMatch = combined.match(GENERIC_URL_RE);
  if (genericMatch) return cleanUrl(genericMatch[0]);

  return undefined;
}

/**
 * Pure RFC 5545 `.ics` parser for calendar subscriptions.
 * - Unfolds CRLF/LF + space/tab continuation lines
 * - Parses VEVENT fields while ignoring nested VALARM blocks
 * - Converts UTC timestamps (`...Z`) to local date/time
 * - Produces deterministic IDs and `external` metadata for idempotent re-syncs
 */
export function parseIcalEvents(
  icsText: string,
  sub: IcalSubscriptionMeta
): CalendarEvent[] {
  if (!icsText || !icsText.trim()) return [];

  // RFC 5545 Section 3.1 line unfolding: CRLF or LF followed by single space or horizontal tab
  const unfolded = icsText.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
  const lines = unfolded.split(/\r?\n/);

  const safeSubId = sub.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "sub";
  const byId = new Map<string, CalendarEvent>();
  const order: string[] = [];

  let inEvent = false;
  let inAlarm = false;

  let uid = "";
  let summary = "";
  let dtStartVal = "";
  let dtStartParams = "";
  let dtEndVal = "";
  let dtEndParams = "";
  let durationVal = "";
  let location = "";
  let description = "";
  let urlProp = "";
  let status = "";

  const resetEvent = () => {
    uid = "";
    summary = "";
    dtStartVal = "";
    dtStartParams = "";
    dtEndVal = "";
    dtEndParams = "";
    durationVal = "";
    location = "";
    description = "";
    urlProp = "";
    status = "";
  };

  const finalizeEvent = () => {
    if (status.toUpperCase() === "CANCELLED") return;

    const start = parseIcsDateTime(dtStartVal, dtStartParams);
    if (!start) return;

    const title = summary.replace(/\r?\n/g, " ").trim();
    if (!title) return;

    const end = parseIcsDateTime(dtEndVal, dtEndParams);
    let endTime: string;

    if (start.isAllDay) {
      endTime = "10:00";
    } else if (end && !end.isAllDay) {
      if (end.date === start.date && end.minutes > start.minutes) {
        endTime = end.time;
      } else if (end.date > start.date) {
        endTime = "23:59";
      } else {
        endTime = formatMinutes(Math.min(MAX_MINUTE_OF_DAY, start.minutes + 60));
      }
    } else {
      const durMin = durationVal ? parseIcsDurationMinutes(durationVal) : null;
      const fallbackDur = durMin ?? 60;
      endTime = formatMinutes(Math.min(MAX_MINUTE_OF_DAY, start.minutes + fallbackDur));
    }

    const meetingUrl = extractMeetingUrl(urlProp, location, description);
    const uidKey = uid.trim() || `${start.date}|${start.time}|${title}`;
    const hash = fnv1aHex(`${sub.id}\0${uidKey}`);
    const safeUid = uidKey.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 20);
    const id = safeUid ? `ical-${safeSubId}-${safeUid}-${hash}` : `ical-${safeSubId}-${hash}`;

    const event: CalendarEvent = {
      id,
      title,
      date: start.date,
      startTime: start.time,
      endTime,
      color: sub.color,
      ...(meetingUrl ? { meetingUrl } : {}),
      linkedTaskIds: [],
      linkedNoteIds: [],
      deletedAt: null,
      external: {
        provider: "ical",
        externalId: `${sub.id}:${uidKey}`,
        label: sub.name,
        ...(meetingUrl ? { url: meetingUrl } : {}),
      },
    };

    if (!byId.has(id)) {
      order.push(id);
    }
    byId.set(id, event);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;

    const upper = line.trim().toUpperCase();
    if (upper === "BEGIN:VEVENT") {
      inEvent = true;
      inAlarm = false;
      resetEvent();
      continue;
    }
    if (upper === "END:VEVENT") {
      if (inEvent) finalizeEvent();
      inEvent = false;
      inAlarm = false;
      continue;
    }
    if (!inEvent) continue;

    if (upper === "BEGIN:VALARM") {
      inAlarm = true;
      continue;
    }
    if (upper === "END:VALARM") {
      inAlarm = false;
      continue;
    }
    if (inAlarm) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;

    const header = line.slice(0, colonIdx);
    const value = line.slice(colonIdx + 1);
    const semiIdx = header.indexOf(";");
    const propName = (semiIdx >= 0 ? header.slice(0, semiIdx) : header).trim().toUpperCase();
    const params = semiIdx >= 0 ? header.slice(semiIdx + 1) : "";

    switch (propName) {
      case "UID":
        uid = value.trim();
        break;
      case "SUMMARY":
        summary = unescapeIcsText(value);
        break;
      case "DTSTART":
        dtStartVal = value.trim();
        dtStartParams = params;
        break;
      case "DTEND":
        dtEndVal = value.trim();
        dtEndParams = params;
        break;
      case "DURATION":
        durationVal = value.trim();
        break;
      case "LOCATION":
        location = unescapeIcsText(value);
        break;
      case "DESCRIPTION":
        description = unescapeIcsText(value);
        break;
      case "URL":
        urlProp = value.trim();
        break;
      case "STATUS":
        status = value.trim();
        break;
      default:
        break;
    }
  }

  return order.map((id) => byId.get(id)!);
}
