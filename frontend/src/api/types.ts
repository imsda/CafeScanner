export type MealType = 'BREAKFAST' | 'LUNCH' | 'DINNER';
// Transactions can also record MANUAL overrides and NONE (scans outside any meal window).
export type TransactionMealType = MealType | 'MANUAL' | 'NONE';
export type MealTrackingMode = 'camp_meeting' | 'countdown' | 'tally';
export type MealDay = 'SUN' | 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT';
// STUDENT is a dorm student; VILLAGE_STUDENT follows the same student rules.
export type PersonType = 'STUDENT' | 'STAFF' | 'GUEST' | 'VILLAGE_STUDENT';

export interface ScanPerson {
  personType?: PersonType;
  id?: number;
  firstName: string;
  lastName: string;
  personId?: string;
  breakfastRemaining: number;
  lunchRemaining: number;
  dinnerRemaining: number;
  breakfastCount: number;
  lunchCount: number;
  dinnerCount: number;
  totalMealsCount: number;
  active?: boolean;
}

export interface ScanSuccessResponse {
  ok: true;
  person: ScanPerson;
  mealType: MealType;
  scannedValue?: string;
  mealTrackingMode: MealTrackingMode;
  // Meals recorded by this scan (more than 1 when a quantity was chosen).
  quantity?: number;
  remainingAvailableTodayForMeal?: number;
  remainingAvailableCount?: number;
  selectedPerson?: string;
  selectedEntitlementId?: number;
  sourceRowKey?: string;
  sourceRow?: number | null;
  redeemedEntitlement?: {
    id: number;
    personName?: string | null;
    personId: string;
    mealDay: MealDay;
    mealDate: string;
    sourceRowKey?: string;
    sourceSheetRow?: number | null;
  };
}

export interface ScanPendingSelectionResponse {
  ok: false;
  pendingSelection: true;
  reason: 'MULTIPLE_ENTITLEMENTS_FOUND';
  scannedValue: string;
  originalScannedValue?: string;
  mealType: MealType;
  mealDay: MealDay;
  options: Array<{
    entitlementId: number;
    personName: string;
    sourceRowKey?: string;
    sourceRow?: number | null;
  }>;
}

export type ScanResponse = ScanSuccessResponse | ScanPendingSelectionResponse;

export interface ScanFailureResponse {
  ok: false;
  error: string;
  reason?: string;
  mealType?: MealType;
  person?: ScanPerson;
}

export interface ApiErrorResponse {
  error?: string;
}

export interface Settings {
  id: number;
  schoolName: string;
  timezone: string;
  breakfastStart: string;
  breakfastEnd: string;
  lunchStart: string;
  lunchEnd: string;
  dinnerStart: string;
  dinnerEnd: string;
  scannerCooldownSeconds: number;
  scannerDiagnosticsEnabled: boolean;
  stationName: string;
  enableSounds: boolean;
  allowManualMealOverride: boolean;
  hideInactiveByDefault: boolean;
  mealTrackingMode: MealTrackingMode;
  googleSheetsEnabled: boolean;
  googleSheetId: string | null;
  googleSheetTabName: string;
  googleSyncIntervalMinutes: number;
  googleAutoImportEnabled?: boolean | null;
  campMeetingAutoSelectFirstAvailable?: boolean | null;
  tallyWriteBackMode?: 'lifetime' | 'weekly' | 'both';
  tallyWeeklyRawTabName?: string;
  tallyWeeklyViewTabName?: string | null;
  tallyWeekStartsOn?: 'SUNDAY' | 'MONDAY';
  studentMealWarningDays: number;
  recentScansCount: number;
  googleLastAutoImportAt?: string | null;
  googleLastAutoImportSummary?: string | null;
  updatedAt: string;
}

export interface GoogleSheetsSchedulerStatus {
  schedulerEnabled: boolean;
  lastAutomaticCheckTime: string | null;
  lastAutomaticWriteBackTime: string | null;
  lastAutomaticImportTime: string | null;
  lastAutomaticImportSummary: string | null;
  lastSkipReason: string | null;
  lastSyncError?: string | null;
  lastCycleDurationMs?: number | null;
  lastLogSyncTime?: string | null;
  lastRowsUpdated: number;
  lastCampMeetingWriteBackError: string | null;
  lastScheduledCycleOrder: string | null;
  nextExpectedRunTime: string | null;
  /** Persisted on the server, so these survive restarts. */
  persistedLastSuccessAt?: string | null;
  persistedLastError?: string | null;
  persistedLastErrorAt?: string | null;
}

export interface ReportsSummaryResponse {
  from: string;
  to: string;
  mealTrackingMode: MealTrackingMode;
  stats: {
    scans: number;
    breakfastsServed: number;
    lunchesServed: number;
    dinnersServed: number;
    failedScans: number;
  };
  mealTotalsByPerson: Array<{
    personId: string;
    firstName: string;
    lastName: string;
    personType: PersonType;
    breakfasts: number;
    lunches: number;
    dinners: number;
    total: number;
  }>;
  perPersonUsage: Array<{
    personId: string;
    firstName: string;
    lastName: string;
    personType: PersonType;
    breakfasts: number;
    lunches: number;
    dinners: number;
    total: number;
  }>;
  remainingBalanceSummary: {
    breakfastRemaining: number;
    lunchRemaining: number;
    dinnerRemaining: number;
  };
  entitlementSummary: {
    totalEntitlements: number;
    totalRedeemed: number;
    totalRemaining: number;
  };
  tallySummary: {
    breakfastCount: number;
    lunchCount: number;
    dinnerCount: number;
    totalMealsCount: number;
  };
}

export interface StudentsNotEatingResponse {
  mealTrackingMode: MealTrackingMode;
  warningDays: number;
  villageStudentMealWarningsEnabled: boolean;
  students: Array<{
    id: number;
    personId: string;
    firstName: string;
    lastName: string;
    personType: PersonType;
    missedDays: number;
    lastMealAt: string | null;
    warningSince: string | null;
  }>;
}

export interface SystemUpdateStatus {
  branch: string | null;
  localCommit: string | null;
  remoteCommit: string | null;
  updatesAvailable: boolean;
  updateInProgress: boolean;
  updateScriptDiagnostics: {
    cwd: string;
    repoRoot: string | null;
    resolvedScriptPath: string;
    exists: boolean;
    executable: boolean;
    statMode: string | null;
  };
}

export interface SystemUpdateLog {
  inProgress: boolean;
  result: 'success' | 'failed' | 'running' | 'interrupted' | null;
  startedAt: string | null;
  log: string;
}

/** GET /scan/recent: every station's scans in the current meal period; `limit` rows show before scrolling. */
export interface RecentScansResponse {
  limit: number;
  period: { mealType: MealType | null; since: string };
  /** Every station's totals for the period (each meal of a quantity scan counts). */
  totals: { mealsRecorded: number; refused: number };
  scans: RecentScan[];
}

/** One row of the Scan Station's "Recently scanned" list (GET /scan/recent). */
export interface RecentScan {
  id: number;
  timestamp: string;
  name: string;
  personId: string | null;
  personType: string | null;
  mealType: string | null;
  result: "SUCCESS" | "FAILURE";
  failureReason: string | null;
  quantity: number;
}
