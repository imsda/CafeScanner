import { MealType } from '@prisma/client';
import { asyncRouter } from '../utils/asyncRouter.js';
import { z } from 'zod';
import { prisma } from '../db.js';
import { MAX_SCAN_QUANTITY, processScan } from '../services/scanService.js';
import { getStudentWarningStatus } from '../services/studentMealWarningService.js';

import { searchPeople } from '../services/searchPeople.js';
import { currentMealPeriod, getMealPeriodTotals, getRecentScans } from '../services/recentScans.js';

const router = asyncRouter();

// These routes inherit SCAN access, not administrative SETTINGS access.
router.get('/settings', async (req, res) => {
  try {
    const [settings, user] = await Promise.all([
      prisma.setting.findUniqueOrThrow({ where: { id: 1 } }),
      prisma.adminUser.findUniqueOrThrow({ where: { id: req.session.adminUserId! }, select: { scannerCooldownSeconds: true } })
    ]);
    return res.json({
      scannerCooldownSeconds: user.scannerCooldownSeconds ?? settings.scannerCooldownSeconds,
      personalScanDelay: user.scannerCooldownSeconds,
      defaultScanDelay: settings.scannerCooldownSeconds,
      mealTrackingMode: settings.mealTrackingMode,
      scannerDiagnosticsEnabled: settings.scannerDiagnosticsEnabled,
      recentScansCount: settings.recentScansCount
    });
  } catch { return res.status(500).json({ error: 'Unable to load scanner preferences.' }); }
});

const preferenceSchema = z.object({ scannerCooldownSeconds: z.number().min(0.5).max(10).nullable() }).strict();
router.put('/settings', async (req, res) => {
  const parsed = preferenceSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a delay from 0.5 to 10 seconds, or use the default.' });
  try {
    const user = await prisma.adminUser.update({
      where: { id: req.session.adminUserId! }, data: parsed.data,
      select: { scannerCooldownSeconds: true }
    });
    return res.json({ personalScanDelay: user.scannerCooldownSeconds });
  } catch { return res.status(500).json({ error: 'Unable to save scanner preferences.' }); }
});

// Scans from every station during the current meal period, for the Scan Station's
// scrolling "Recently scanned" list. `limit` is how many rows show before the list scrolls (0 hides it).
router.get('/recent', async (req, res) => {
  const settings = await prisma.setting.findUniqueOrThrow({
    where: { id: 1 },
    select: { recentScansCount: true, timezone: true, breakfastStart: true, lunchStart: true, dinnerStart: true }
  });
  const period = currentMealPeriod(new Date(), settings);
  if (settings.recentScansCount === 0) return res.json({ limit: 0, period, totals: { mealsRecorded: 0, refused: 0 }, scans: [] });
  const since = new Date(period.since);
  const [scans, totals] = await Promise.all([getRecentScans(since), getMealPeriodTotals(since)]);
  res.json({ limit: settings.recentScansCount, period, totals, scans });
});

router.get('/people', async (req, res) => {
  try {
    return res.json(await searchPeople(typeof req.query.q === 'string' ? req.query.q : ''));
  } catch (error) {
    console.error('[SCAN_SEARCH]', error);
    return res.status(500).json({ error: 'Unable to search people. Please try again.' });
  }
});

router.get('/warnings/status', async (_req, res) => {
  // Polled by every scan station; served from a short-lived cache.
  return res.json({ hasWarnings: await getStudentWarningStatus() });
});

const scanRequestSchema = z.object({
  personId: z.string().optional(),
  scannedValue: z.string().optional(),
  manualMealOverride: z.enum(MealType).optional(),
  entitlementId: z.number().int().positive().optional(),
  quantity: z.number().int().min(1).max(MAX_SCAN_QUANTITY).optional()
}).refine((payload) => Boolean(payload.personId ?? payload.scannedValue), {
  message: 'personId is required',
  path: ['personId']
});

router.post('/', async (req, res) => {
  const startedAt = Date.now();
  try {
    const payload = scanRequestSchema.parse(req.body);
    const personId = (payload.personId ?? payload.scannedValue ?? '').trim();
    const result = await processScan(personId, {
      manualMealOverride: payload.manualMealOverride,
      entitlementId: payload.entitlementId,
      quantity: payload.quantity,
      adminUserId: req.session.adminUserId
    });
    if (!result.ok && !('pendingSelection' in result && result.pendingSelection)) return res.status(400).json(result);
    console.log(`[SCAN] processed in ${Date.now() - startedAt} ms`);
    return res.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({
        ok: false,
        error: error.issues[0]?.message || 'Invalid scan payload.'
      });
    }

    const message = error instanceof Error && error.message
      ? error.message
      : 'Unable to process scan right now.';
    console.error('[SCAN] Failed to process scan request.', error);
    console.log(`[SCAN] processed in ${Date.now() - startedAt} ms`);
    return res.status(500).json({ ok: false, error: message });
  }
});

export default router;
