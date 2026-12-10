import type { MealType } from '@prisma/client';
import { prisma } from '../db.js';
import { localDateKey, resolveTimezone, startOfLocalDay } from '../utils/timezone.js';

// Upper bound for the "Recently scanned" rows-visible setting (Settings → Scanner).
export const MAX_RECENT_SCANS = 20;
// The list scrolls back through the whole meal period; this caps one response.
const MAX_PERIOD_ENTRIES = 500;
// Rows of the same badge, meal and outcome this close together belong to one quantity scan.
const SAME_SCAN_WINDOW_MS = 1000;

export type RecentScan = {
  id: number;
  timestamp: string;
  name: string;
  personId: string;
  personType: string | null;
  mealType: string;
  result: 'SUCCESS' | 'FAILURE';
  failureReason: string | null;
  // Meals recorded by this scan (more than 1 for a quantity scan).
  quantity: number;
};

export type MealPeriod = {
  // The meal whose period this is, or null before the first meal of the day starts.
  mealType: MealType | null;
  since: string;
};

type MealStartSettings = {
  timezone: string | null;
  breakfastStart: string; lunchStart: string; dinnerStart: string;
};

function minutesOf(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function localMinutes(date: Date, timezone: string): number {
  const [hour, minute] = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(date).split(':').map(Number);
  return (hour % 24) * 60 + minute;
}

/**
 * The meal period `now` falls in: from the start time of the latest meal that has begun today
 * until the next meal starts (so refused scans just after a window closes still belong to it).
 * Before breakfast starts, the period is the day so far.
 */
export function currentMealPeriod(now: Date, settings: MealStartSettings): MealPeriod {
  const timezone = resolveTimezone(settings.timezone);
  const dayStart = startOfLocalDay(localDateKey(now, timezone), timezone);
  const nowMinutes = localMinutes(now, timezone);
  const starts: Array<[MealType, number | null]> = [
    ['BREAKFAST', minutesOf(settings.breakfastStart)],
    ['LUNCH', minutesOf(settings.lunchStart)],
    ['DINNER', minutesOf(settings.dinnerStart)]
  ];
  let current: [MealType, number] | null = null;
  for (const [mealType, start] of starts) {
    if (start !== null && start <= nowMinutes && (!current || start >= current[1])) current = [mealType, start];
  }
  if (!current) return { mealType: null, since: dayStart.toISOString() };
  // Local wall-clock start of the meal; never earlier than local midnight.
  const since = new Date(Math.max(dayStart.getTime(), now.getTime() - (nowMinutes - current[1]) * 60_000 - (now.getTime() % 60_000)));
  return { mealType: current[0], since: since.toISOString() };
}

/**
 * Scans from every station since `since`, newest first, with the rows of a quantity scan
 * combined into one entry.
 */
export async function getRecentScans(since: Date): Promise<RecentScan[]> {
  const rows = await prisma.scanTransaction.findMany({
    where: { timestamp: { gte: since } },
    orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
    // A quantity scan is several rows; read extra so the cap applies to list entries.
    take: MAX_PERIOD_ENTRIES * 4,
    select: {
      id: true, timestamp: true, scannedValue: true, mealType: true, result: true, failureReason: true,
      entitlementPersonName: true,
      person: { select: { firstName: true, lastName: true, personId: true, personType: true } }
    }
  });

  const scans: RecentScan[] = [];
  for (const row of rows) {
    const previous = scans[scans.length - 1];
    if (
      previous
      && previous.personId === (row.person?.personId ?? row.scannedValue)
      && previous.mealType === row.mealType
      && previous.result === row.result
      && previous.result === 'SUCCESS'
      && new Date(previous.timestamp).getTime() - row.timestamp.getTime() <= SAME_SCAN_WINDOW_MS
    ) {
      previous.quantity += 1;
      continue;
    }
    if (scans.length === MAX_PERIOD_ENTRIES) break;
    const personName = row.person ? `${row.person.firstName} ${row.person.lastName}`.trim() : '';
    scans.push({
      id: row.id,
      timestamp: row.timestamp.toISOString(),
      name: row.entitlementPersonName || personName || row.scannedValue,
      personId: row.person?.personId ?? row.scannedValue,
      personType: row.person?.personType ?? null,
      mealType: row.mealType,
      result: row.result,
      failureReason: row.failureReason,
      quantity: 1
    });
  }
  return scans;
}

export type MealPeriodTotals = {
  // Meals recorded (a quantity scan counts each meal).
  mealsRecorded: number;
  // Scans that were refused.
  refused: number;
};

/** Totals for every station since `since`; not limited by the list's length. */
export async function getMealPeriodTotals(since: Date): Promise<MealPeriodTotals> {
  const groups = await prisma.scanTransaction.groupBy({
    by: ['result'],
    where: { timestamp: { gte: since } },
    _count: { _all: true }
  });
  const count = (result: string) => groups.find((group) => group.result === result)?._count._all ?? 0;
  return { mealsRecorded: count('SUCCESS'), refused: count('FAILURE') };
}
