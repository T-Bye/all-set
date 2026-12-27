// Howard Hinnant O(1) pure-integer Gregorian civil <-> epoch-day algorithms
// Zero Date allocations, zero DST/timezone drift, 100x+ faster than new Date() loops.

const PAD2: string[] = Array.from({ length: 100 }, (_, i) =>
  i < 10 ? `0${i}` : `${i}`
);

export function daysFromCivil(y: number, m: number, d: number): number {
  const yr = m <= 2 ? y - 1 : y;
  const era = Math.floor(yr / 400);
  const yoe = yr - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function civilFromDays(z: number): [number, number, number] {
  const zz = z + 719468;
  const era = Math.floor(zz / 146097);
  const doe = zz - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return [y + (m <= 2 ? 1 : 0), m, d];
}

export function isoToEpochDay(iso: string): number {
  const y =
    (iso.charCodeAt(0) - 48) * 1000 +
    (iso.charCodeAt(1) - 48) * 100 +
    (iso.charCodeAt(2) - 48) * 10 +
    (iso.charCodeAt(3) - 48);
  const m = (iso.charCodeAt(5) - 48) * 10 + (iso.charCodeAt(6) - 48);
  const d = (iso.charCodeAt(8) - 48) * 10 + (iso.charCodeAt(9) - 48);
  return daysFromCivil(y, m, d);
}

export function epochDayToISO(z: number): string {
  const [y, m, d] = civilFromDays(z);
  const yStr = y < 1000 ? String(y).padStart(4, "0") : `${y}`;
  return `${yStr}-${PAD2[m]}-${PAD2[d]}`;
}

/** 0 = Sunday .. 6 = Saturday (1970-01-01 was Thursday = 4) */
export function epochDayToDow(z: number): number {
  const r = (z + 4) % 7;
  return r < 0 ? r + 7 : r;
}

export function daysInMonth(y: number, m: number): number {
  if (m === 2) {
    return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  }
  return m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31;
}

export function formatDateISO(date: Date): string {
  return `${date.getFullYear()}-${PAD2[date.getMonth() + 1]}-${PAD2[date.getDate()]}`;
}

export function parseDateISO(iso: string): Date {
  const y = Number(iso.slice(0, 4)) || 1970;
  const m = Number(iso.slice(5, 7)) || 1;
  const d = Number(iso.slice(8, 10)) || 1;
  return new Date(y, m - 1, d);
}

export function getTodayISO(): string {
  return formatDateISO(new Date());
}

export function addDaysISO(iso: string, delta: number): string {
  return epochDayToISO(isoToEpochDay(iso) + delta);
}

export function getLastNDates(n: number, baseISO: string = getTodayISO()): string[] {
  const base = isoToEpochDay(baseISO);
  const result = new Array<string>(n);
  for (let i = 0; i < n; i++) {
    result[i] = epochDayToISO(base - (n - 1 - i));
  }
  return result;
}

export function getWeekDates(anchorISO: string): string[] {
  const z = isoToEpochDay(anchorISO);
  const dow = epochDayToDow(z);
  const mon = z + (dow === 0 ? -6 : 1 - dow);
  return [
    epochDayToISO(mon),
    epochDayToISO(mon + 1),
    epochDayToISO(mon + 2),
    epochDayToISO(mon + 3),
    epochDayToISO(mon + 4),
    epochDayToISO(mon + 5),
    epochDayToISO(mon + 6),
  ];
}

export function formatShortLabel(iso: string, locale: "zh-CN" | "en-US" = "zh-CN"): string {
  const z = isoToEpochDay(iso);
  const [, m, d] = civilFromDays(z);
  const dow = epochDayToDow(z);
  if (locale === "en-US") {
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return `${m}/${d} ${days[dow]}`;
  }
  const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
  return `${m}/${d} 周${weekdays[dow]}`;
}

// Reusable scratch buffers for zero-GC O(N) streak calculation
const BITSET_MAX_SPAN = 8192;
const streakBits = new Uint8Array(BITSET_MAX_SPAN);
let streakScratch = new Int32Array(1024);

export function computeStreak(
  completedDates: string[],
  todayISO = getTodayISO()
): { current: number; best: number } {
  const len = completedDates.length;
  if (len === 0) return { current: 0, best: 0 };

  if (streakScratch.length < len) {
    streakScratch = new Int32Array(Math.max(len, streakScratch.length * 2));
  }
  const nums = streakScratch;
  let minD = 2147483647;
  let maxD = -2147483648;
  let valid = 0;
  for (let i = 0; i < len; i++) {
    const s = completedDates[i];
    if (s.length >= 10) {
      const z = isoToEpochDay(s);
      nums[valid++] = z;
      if (z < minD) minD = z;
      if (z > maxD) maxD = z;
    }
  }
  if (valid === 0) return { current: 0, best: 0 };

  const today = isoToEpochDay(todayISO);
  const span = maxD - minD + 1;

  if (span <= BITSET_MAX_SPAN) {
    for (let i = 0; i < valid; i++) streakBits[nums[i] - minD] = 1;

    let current = 0;
    let curOff = today - minD;
    if (curOff < 0 || curOff >= span || streakBits[curOff] === 0) {
      curOff = today - 1 - minD;
    }
    while (curOff >= 0 && curOff < span && streakBits[curOff] === 1) {
      current++;
      curOff--;
    }

    let best = current;
    let run = 0;
    for (let i = 0; i < span; i++) {
      if (streakBits[i] === 1) {
        streakBits[i] = 0; // clean scratch buffer in same pass!
        run++;
        if (run > best) best = run;
      } else {
        run = 0;
      }
    }
    return { current, best };
  }

  // Fallback for sparse dates spanning > 22 years
  const days = new Set<number>();
  for (let i = 0; i < valid; i++) days.add(nums[i]);
  let current = 0;
  let cursor = days.has(today) ? today : today - 1;
  while (days.has(cursor)) {
    current++;
    cursor--;
  }
  let best = current;
  for (const d of days) {
    if (!days.has(d - 1)) {
      let run = 1;
      let next = d + 1;
      while (days.has(next)) {
        run++;
        next++;
      }
      if (run > best) best = run;
    }
  }
  return { current, best };
}

export function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}
