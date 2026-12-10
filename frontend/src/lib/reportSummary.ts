import type { MealTotals, PersonTypeFilter } from "./personTypeTotals";

type BreakdownRow = { filter: PersonTypeFilter; label: string; summary?: boolean; totals: MealTotals };

/**
 * The "By person type" rows that belong to the chosen filter: everything for "All types",
 * dorm + village + all-students for "All students", otherwise just that type's row.
 */
export function breakdownRowsForFilter<T extends BreakdownRow>(rows: readonly T[], filter: PersonTypeFilter): T[] {
  if (filter === "ALL") return [...rows];
  const wanted: PersonTypeFilter[] = filter === "ALL_STUDENTS" ? ["STUDENT", "VILLAGE_STUDENT", "ALL_STUDENTS"] : [filter];
  return rows.filter((row) => wanted.includes(row.filter));
}

function csvCell(value: string | number): string {
  const text = String(value);
  // Neutralise spreadsheet formulas and quote anything with separators.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export type SummaryCsvInput = {
  schoolName?: string;
  from: string;
  to: string;
  rangeLabel: string;
  filterLabel: string;
  mode: string;
  totals: MealTotals;
  scans: number;
  failedScans: number;
  rows: readonly BreakdownRow[];
  // Every type's meals, for the share column (same as on screen).
  grandTotalMeals: number;
};

/** The meal summary (overview tiles + "By person type" table) as CSV, for the chosen filters. */
export function buildSummaryCsv(input: SummaryCsvInput): string {
  const share = (total: number) => (input.grandTotalMeals > 0 ? `${Math.round((total / input.grandTotalMeals) * 100)}%` : "0%");
  const lines: Array<Array<string | number>> = [
    ["Meal summary", input.schoolName ?? ""],
    ["Dates", input.rangeLabel],
    ["From", input.from],
    ["To", input.to],
    ["Person type", input.filterLabel],
    ["Tracking mode", input.mode],
    [],
    ["Meals served", input.totals.total],
    ["People", input.totals.people],
    ["Breakfast", input.totals.breakfasts],
    ["Lunch", input.totals.lunches],
    ["Dinner", input.totals.dinners],
    ["Scans recorded (all types)", input.scans],
    ["Failed scans (all types)", input.failedScans],
    [],
    ["Person type", "People", "Breakfast", "Lunch", "Dinner", "Total", "Share of meals"],
    ...input.rows.map((row) => [
      row.label, row.totals.people, row.totals.breakfasts, row.totals.lunches, row.totals.dinners, row.totals.total,
      row.filter === "ALL" ? "" : share(row.totals.total),
    ]),
  ];
  return lines.map((line) => line.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Saves text as a file in the browser. */
export function downloadTextFile(filename: string, text: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob(["﻿", text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Saves a data: URL (e.g. a PNG made in the browser) as a file. */
export function downloadDataUrl(filename: string, dataUrl: string) {
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
