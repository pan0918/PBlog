import { formatSiteDate, getSiteDateParts } from '../datetime';

export interface MonthBucket {
  /** "2026-11" */
  key: string;
  /** "11月" */
  label: string;
  /** "2026年11月" */
  fullLabel: string;
  count: number;
}

const MONTHS = 12;

/** The last twelve calendar months in the site time zone, oldest first, all at zero. */
export function lastTwelveMonths(now: Date = new Date()): MonthBucket[] {
  const parts = getSiteDateParts(now);
  if (!parts) throw new Error('Invalid date');
  let year = Number(parts.year);
  let month = Number(parts.month);
  const buckets: MonthBucket[] = [];
  for (let i = 0; i < MONTHS; i += 1) {
    buckets.unshift({
      key: `${year}-${String(month).padStart(2, '0')}`,
      label: `${month}月`,
      fullLabel: `${year}年${month}月`,
      count: 0,
    });
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
  }
  return buckets;
}

/** The first instant of the oldest month in lastTwelveMonths (Asia/Shanghai has no DST). */
export function chartStart(now: Date = new Date()): Date {
  return new Date(`${lastTwelveMonths(now)[0].key}-01T00:00:00+08:00`);
}

/** Counts publish dates into the last twelve months; dates outside the window are ignored. */
export function countByMonth(dates: Array<string | null | undefined>, now: Date = new Date()): MonthBucket[] {
  const buckets = lastTwelveMonths(now);
  const byKey = new Map(buckets.map((bucket) => [bucket.key, bucket]));
  for (const date of dates) {
    if (!date) continue;
    const parts = getSiteDateParts(date);
    const bucket = parts && byKey.get(`${parts.year}-${parts.month}`);
    if (bucket) bucket.count += 1;
  }
  return buckets;
}

/** Whole-number axis ticks from 0 that cover `max`, at most five of them. */
export function axisTicks(max: number): number[] {
  const top = Math.max(1, Math.ceil(max));
  const step = [1, 2, 5, 10, 20, 50, 100].find((candidate) => top / candidate <= 4) ?? Math.ceil(top / 4);
  const ticks: number[] = [];
  for (let value = 0; value < top + step; value += step) {
    ticks.push(value);
    if (value >= top) break;
  }
  return ticks;
}

/** "刚刚", "5 分钟前", "3 小时前", "2 天前", then the date. */
export function formatRelative(value: string | null | undefined, now: Date = new Date()): string {
  if (!value) return '';
  const date = new Date(value);
  const diff = now.getTime() - date.getTime();
  if (Number.isNaN(diff)) return '';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天前`;
  return formatSiteDate(date);
}

/** The first character of a name, for an avatar placeholder. */
export function initialOf(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toUpperCase() : '?';
}
