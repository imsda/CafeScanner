import { describe, expect, it } from 'vitest';
import { mealTotalsByPersonType } from './personTypeTotals';
import { breakdownRowsForFilter, buildSummaryCsv } from './reportSummary';

const people = [
  { personType: 'STUDENT', breakfasts: 0, lunches: 1, dinners: 0, total: 1 },
  { personType: 'VILLAGE_STUDENT', breakfasts: 1, lunches: 0, dinners: 0, total: 1 },
  { personType: 'STAFF', breakfasts: 0, lunches: 2, dinners: 1, total: 3 },
];
const breakdown = mealTotalsByPersonType(people);

describe('report summary export', () => {
  it('keeps only the rows for the chosen person type', () => {
    expect(breakdownRowsForFilter(breakdown, 'ALL').map((row) => row.label)).toEqual(['Dorm students', 'Village students', 'All students', 'Staff', 'Guests', 'Total']);
    expect(breakdownRowsForFilter(breakdown, 'ALL_STUDENTS').map((row) => row.label)).toEqual(['Dorm students', 'Village students', 'All students']);
    expect(breakdownRowsForFilter(breakdown, 'STAFF').map((row) => row.label)).toEqual(['Staff']);
  });

  it('builds a CSV of the overview and the filtered breakdown', () => {
    const staff = breakdownRowsForFilter(breakdown, 'STAFF');
    const csv = buildSummaryCsv({
      schoolName: 'Test School', from: '2026-12-10', to: '2026-12-10', rangeLabel: 'Thu, Dec 10, 2026', filterLabel: 'Staff', mode: 'Tally Up',
      totals: staff[0].totals, scans: 6, failedScans: 1, rows: staff, grandTotalMeals: 5,
    });
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('Meal summary,Test School');
    expect(lines[1]).toBe('Dates,"Thu, Dec 10, 2026"');
    expect(lines).toContain('Person type,Staff');
    expect(lines).toContain('Meals served,3');
    expect(lines).toContain('Lunch,2');
    expect(lines.at(-1)).toBe('Staff,1,0,2,1,3,60%');
  });
});
