import { prisma } from '../db.js';

// Upper bound for the "Recently scanned" setting (Settings → Scanner).
export const MAX_RECENT_SCANS = 20;
// One scan with a quantity is stored as several transaction rows; read enough rows to fill the list.
const ROWS_PER_ENTRY = 20;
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

/**
 * Most recent scans made by one scanner account, newest first, with the rows of a
 * quantity scan combined into one entry.
 */
export async function getRecentScans(adminUserId: number, limit: number): Promise<RecentScan[]> {
  const count = Math.min(MAX_RECENT_SCANS, Math.max(0, Math.trunc(limit)));
  if (count === 0) return [];

  const rows = await prisma.scanTransaction.findMany({
    where: { adminUserId },
    orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
    take: count * ROWS_PER_ENTRY,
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
    if (scans.length === count) break;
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
