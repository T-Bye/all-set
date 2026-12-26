export function formatDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseDateISO(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function getTodayISO(): string {
  return formatDateISO(new Date());
}

export function addDaysISO(iso: string, delta: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + delta);
  return formatDateISO(dt);
}

export function getLastNDates(n: number, baseISO: string = getTodayISO()): string[] {
  const result: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    result.push(addDaysISO(baseISO, -i));
  }
  return result;
}

export function getWeekDates(anchorISO: string): string[] {
  const [y, m, d] = anchorISO.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay(); // 0=Sun
  const diffToMon = day === 0 ? -6 : 1 - day;
  dt.setDate(dt.getDate() + diffToMon);
  const start = formatDateISO(dt);
  return Array.from({ length: 7 }, (_, i) => addDaysISO(start, i));
}

export function getMonthGridDates(anchorISO: string): string[] {
  const [y, m] = anchorISO.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const startDay = first.getDay() === 0 ? 6 : first.getDay() - 1; // Mon=0
  const startDate = new Date(y, m - 1, 1 - startDay);
  return Array.from({ length: 35 }, (_, i) => {
    const cur = new Date(startDate);
    cur.setDate(startDate.getDate() + i);
    return formatDateISO(cur);
  });
}

export function formatShortLabel(iso: string, locale: "zh-CN" | "en-US" = "zh-CN"): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  if (locale === "en-US") {
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return `${m}/${d} ${days[dt.getDay()]}`;
  }
  const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
  return `${m}/${d} 周${weekdays[dt.getDay()]}`;
}

export function computeStreak(completedDates: string[], todayISO = getTodayISO()): {
  current: number;
  best: number;
} {
  const set = new Set(completedDates);
  let current = 0;
  let cursor = set.has(todayISO) ? todayISO : addDaysISO(todayISO, -1);
  while (set.has(cursor)) {
    current++;
    cursor = addDaysISO(cursor, -1);
  }
  const sorted = Array.from(set).sort();
  let best = 0;
  let run = 0;
  for (let i = 0; i < sorted.length; i++) {
    if (i === 0 || addDaysISO(sorted[i - 1], 1) === sorted[i]) {
      run++;
    } else {
      run = 1;
    }
    if (run > best) best = run;
  }
  return { current, best };
}

export function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}
