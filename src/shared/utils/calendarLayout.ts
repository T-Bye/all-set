import type { ExpandedCalendarEvent } from "./recurrence";

export const START_HOUR = 6;
export const END_HOUR = 23;
export const HOUR_HEIGHT = 54;

export function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function formatMinutesClamped(
  total: number,
  minBound = START_HOUR * 60,
  maxBound = END_HOUR * 60
): string {
  const clamped = Math.max(minBound, Math.min(maxBound, total));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export interface PositionedEvent {
  event: ExpandedCalendarEvent;
  startMin: number;
  endMin: number;
  topPx: number;
  heightPx: number;
  leftPct: number;
  widthPct: number;
  colCount: number;
}

/**
 * Overlap-free column packing layout algorithm for a single day's events.
 * Uses per-column interval buckets for fast O(K log K) placement + right-expansion.
 */
export function layoutDayEvents(
  events: ExpandedCalendarEvent[]
): PositionedEvent[] {
  const rangeStart = START_HOUR * 60;
  const rangeEnd = END_HOUR * 60;

  const items: { event: ExpandedCalendarEvent; startMin: number; endMin: number }[] = [];
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    const rawStart = parseMinutes(event.startTime);
    const rawEnd = Math.max(rawStart + 30, parseMinutes(event.endTime));
    if (rawEnd <= rangeStart || rawStart >= rangeEnd) continue;
    const startMin = Math.max(rangeStart, rawStart);
    const endMin = Math.min(rangeEnd, Math.max(startMin + 30, rawEnd));
    items.push({ event, startMin, endMin });
  }

  if (items.length === 0) return [];

  items.sort((a, b) =>
    a.startMin !== b.startMin
      ? a.startMin - b.startMin
      : b.endMin !== a.endMin
        ? b.endMin - a.endMin
        : a.event.id.localeCompare(b.event.id)
  );

  const positioned: PositionedEvent[] = [];
  let clusterStart = 0;
  let clusterMaxEnd = items[0].endMin;

  const flushCluster = (from: number, to: number) => {
    const colEnds: number[] = [];
    const colBuckets: { startMin: number; endMin: number }[][] = [];
    const placed: { idx: number; col: number }[] = [];

    for (let i = from; i < to; i++) {
      const it = items[i];
      let assigned = -1;
      for (let c = 0; c < colEnds.length; c++) {
        if (colEnds[c] <= it.startMin) {
          assigned = c;
          colEnds[c] = it.endMin;
          colBuckets[c].push({ startMin: it.startMin, endMin: it.endMin });
          break;
        }
      }
      if (assigned === -1) {
        assigned = colEnds.length;
        colEnds.push(it.endMin);
        colBuckets.push([{ startMin: it.startMin, endMin: it.endMin }]);
      }
      placed.push({ idx: i, col: assigned });
    }

    const colCount = colEnds.length;
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      const it = items[p.idx];
      let span = 1;
      while (p.col + span < colCount) {
        const bucket = colBuckets[p.col + span];
        // Binary search in sorted non-overlapping bucket
        let lo = 0;
        let hi = bucket.length - 1;
        let collides = false;
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1;
          const b = bucket[mid];
          if (b.endMin <= it.startMin) lo = mid + 1;
          else if (b.startMin >= it.endMin) hi = mid - 1;
          else {
            collides = true;
            break;
          }
        }
        if (collides) break;
        span++;
      }

      const topPx = ((it.startMin - rangeStart) / 60) * HOUR_HEIGHT;
      const heightPx = Math.max(
        28,
        ((it.endMin - it.startMin) / 60) * HOUR_HEIGHT - 3
      );

      positioned.push({
        event: it.event,
        startMin: it.startMin,
        endMin: it.endMin,
        topPx,
        heightPx,
        leftPct: (p.col / colCount) * 100,
        widthPct: (span / colCount) * 100,
        colCount,
      });
    }
  };

  for (let i = 1; i < items.length; i++) {
    if (items[i].startMin < clusterMaxEnd) {
      if (items[i].endMin > clusterMaxEnd) clusterMaxEnd = items[i].endMin;
    } else {
      flushCluster(clusterStart, i);
      clusterStart = i;
      clusterMaxEnd = items[i].endMin;
    }
  }
  flushCluster(clusterStart, items.length);

  return positioned;
}
