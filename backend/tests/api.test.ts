import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { useIsolatedDatabase, startTestApp } from './helpers/testApp.js';

// Always use an isolated database; never touch the application's configured data.
const database = useIsolatedDatabase('api');
const { prisma } = await import('../src/db.js');
const bcrypt = (await import('bcryptjs')).default;
const { currentMealPeriod } = await import('../src/services/recentScans.js');
const client = await startTestApp();
const { request, login } = client;

const PASSWORD = 'test-password-123';
const passwordHash = await bcrypt.hash(PASSWORD, 4);
await prisma.setting.create({ data: { id: 1, mealTrackingMode: 'tally', timezone: 'Etc/UTC', allowManualMealOverride: true, scannerCooldownSeconds: 0.5 } });
const owner = await prisma.adminUser.create({ data: { username: 'owner', passwordHash, role: 'OWNER' } });
await prisma.adminUser.create({ data: { username: 'admin', passwordHash, role: 'ADMIN' } });
await prisma.adminUser.create({ data: { username: 'scanner', passwordHash, role: 'SCANNER' } });
const custom = await prisma.adminUser.create({
  data: { username: 'custom', passwordHash, role: 'CUSTOM', pageAccess: { createMany: { data: [{ page: 'SETTINGS' }, { page: 'USER_MANAGEMENT' }] } } }
});

test.after(async () => {
  await client.close();
  await prisma.$disconnect();
  database.cleanup();
});

test('login validates input and never crashes the server', async () => {
  assert.equal((await request('/api/auth/login', { method: 'POST', json: {} })).status, 400);
  const malformed = await request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
  assert.equal(malformed.status, 400);
  assert.equal((await request('/api/auth/login', { method: 'POST', json: { username: 'admin', password: 'wrong' } })).status, 401);
  assert.equal((await request('/api/health')).status, 200);

  const cookie = await login('admin');
  const me = await request('/api/auth/me', { cookie });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).role, 'ADMIN');
  assert.equal((await request('/api/auth/logout', { method: 'POST', cookie })).status, 200);
  assert.equal((await request('/api/auth/me', { cookie })).status, 401);
});

test('CORS: same-origin requests are always allowed; foreign origins are rejected in production', async () => {
  assert.equal((await request('/api/health', { headers: { Origin: client.base } })).status, 200);
  process.env.NODE_ENV = 'production';
  process.env.SESSION_SECRET = 'test-secret';
  const productionApp = await startTestApp();
  try {
    // Browsers send Origin on same-origin module requests; the app must accept its own origin.
    assert.equal((await productionApp.request('/api/health', { headers: { Origin: productionApp.base } })).status, 200);
    const foreign = await productionApp.request('/api/health', { headers: { Origin: 'https://evil.example' } });
    assert.equal(foreign.status, 403);
  } finally {
    delete process.env.NODE_ENV;
    await productionApp.close();
  }
});

test('unknown API routes return JSON 404', async () => {
  const cookie = await login('admin');
  const response = await request('/api/does-not-exist', { cookie });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'Not found.' });
});

test('role and page access matrix', async () => {
  assert.equal((await request('/api/settings')).status, 401);

  const scanner = await login('scanner');
  assert.equal((await request('/api/scan/settings', { cookie: scanner })).status, 200);
  assert.equal((await request('/api/settings', { cookie: scanner })).status, 403);
  assert.equal((await request('/api/users', { cookie: scanner })).status, 403);

  const customCookie = await login('custom');
  const me = await (await request('/api/auth/me', { cookie: customCookie })).json();
  assert.deepEqual(me.allowedPages, ['SETTINGS'], 'USER_MANAGEMENT cannot be granted to CUSTOM users');
  assert.equal((await request('/api/settings', { cookie: customCookie })).status, 200);
  assert.equal((await request('/api/users', { cookie: customCookie })).status, 403);
  for (const action of ['clear-meal-data', 'clear-people-import-data', 'reset-meal-tracking-data', 'clear-database']) {
    assert.equal((await request(`/api/system/${action}`, { method: 'POST', cookie: customCookie })).status, 403, action);
  }
  assert.equal((await request('/api/settings/meal-tracking-mode', { method: 'PUT', cookie: customCookie, json: { mealTrackingMode: 'countdown', confirmationPhrase: 'SWITCH MODE' } })).status, 403);
  assert.equal((await request('/api/system/backups/download', { cookie: customCookie })).status, 403);

  const admin = await login('admin');
  assert.equal((await request('/api/system/clear-meal-data', { method: 'POST', cookie: admin })).status, 200);
  assert.equal((await request('/api/settings/full-wipe/arm', { method: 'POST', cookie: admin, json: { confirmationPhrase: 'ARM FULL WIPE' } })).status, 403);

  const ownerCookie = await login('owner');
  assert.equal((await request('/api/settings/full-wipe/arm', { method: 'POST', cookie: ownerCookie, json: { confirmationPhrase: 'ARM FULL WIPE' } })).status, 200);
});

test('settings responses never expose full-wipe token state', async () => {
  const admin = await login('admin');
  for (const response of [
    await request('/api/settings', { cookie: admin }),
    await request('/api/settings', { method: 'PUT', cookie: admin, json: { schoolName: 'Test Academy' } })
  ]) {
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(Object.keys(body).some((key) => key.startsWith('fullWipe')), false);
    assert.equal(typeof body.studentMealWarningDays, 'number');
  }
  const invalid = await request('/api/settings', { method: 'PUT', cookie: admin, json: { scannerCooldownSeconds: 'soon' } });
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /scannerCooldownSeconds/);
});

test('role changes and deletions take effect on existing sessions', async () => {
  const customCookie = await login('custom');
  assert.equal((await request('/api/settings', { cookie: customCookie })).status, 200);

  const admin = await login('admin');
  assert.equal((await request(`/api/users/${custom.id}`, { method: 'PATCH', cookie: admin, json: { role: 'SCANNER' } })).status, 200);
  assert.equal((await request('/api/settings', { cookie: customCookie })).status, 403);

  const temp = await request('/api/users', { method: 'POST', cookie: admin, json: { username: 'temp', password: PASSWORD, role: 'ADMIN' } });
  assert.equal(temp.status, 201);
  const tempCookie = await login('temp');
  assert.equal((await request(`/api/users/${(await temp.json()).id}`, { method: 'DELETE', cookie: admin })).status, 200);
  assert.equal((await request('/api/settings', { cookie: tempCookie })).status, 401);

  // Restore for later tests.
  await request(`/api/users/${custom.id}`, { method: 'PATCH', cookie: admin, json: { role: 'CUSTOM', allowedPages: ['SETTINGS'] } });
});

test('user management validation', async () => {
  const admin = await login('admin');
  assert.equal((await request('/api/users', { method: 'POST', cookie: admin, json: { username: 'admin', password: PASSWORD, role: 'ADMIN' } })).status, 409);
  assert.equal((await request('/api/users', { method: 'POST', cookie: admin, json: { username: 'short', password: 'abc', role: 'ADMIN' } })).status, 400);
  assert.equal((await request('/api/users', { method: 'POST', cookie: admin, json: { username: 'boss', password: PASSWORD, role: 'OWNER' } })).status, 403);
  assert.equal((await request('/api/users', { method: 'POST', cookie: admin, json: { username: 'x', password: PASSWORD, role: 'SUPERUSER' } })).status, 400);
  assert.equal((await request(`/api/users/${owner.id}`, { method: 'DELETE', cookie: admin })).status, 403);
  assert.equal((await request('/api/users/abc', { method: 'DELETE', cookie: admin })).status, 400);
});

test('village student meal warnings can be toggled by admins only', async () => {
  const customCookie = await login('custom');
  const body = { villageStudentMealWarningsEnabled: false };
  assert.equal((await request('/api/reports/students-not-eating/settings', { method: 'PUT', cookie: customCookie, json: body })).status, 403);

  const admin = await login('admin');
  const off = await request('/api/reports/students-not-eating/settings', { method: 'PUT', cookie: admin, json: body });
  assert.equal(off.status, 200);
  assert.equal((await off.json()).villageStudentMealWarningsEnabled, false);
  assert.equal((await (await request('/api/settings', { cookie: admin })).json()).villageStudentMealWarningsEnabled, false);
  assert.equal((await request('/api/reports/students-not-eating/settings', { method: 'PUT', cookie: admin, json: { villageStudentMealWarningsEnabled: 'no' } })).status, 400);
  const on = await request('/api/reports/students-not-eating/settings', { method: 'PUT', cookie: admin, json: { villageStudentMealWarningsEnabled: true } });
  assert.equal((await on.json()).villageStudentMealWarningsEnabled, true);
});

test('meta and badges endpoints work without SETTINGS or PEOPLE access', async () => {
  const admin = await login('admin');
  await request(`/api/users/${custom.id}`, { method: 'PATCH', cookie: admin, json: { role: 'CUSTOM', allowedPages: ['BADGES'] } });
  await prisma.person.create({ data: { firstName: 'Badge', lastName: 'Holder', personId: 'b-1', codeValue: 'code-b-1' } });

  const customCookie = await login('custom');
  const meta = await request('/api/meta', { cookie: customCookie });
  assert.equal(meta.status, 200);
  assert.equal((await meta.json()).mealTrackingMode, 'tally');
  const badges = await request('/api/meta/badges', { cookie: customCookie });
  assert.equal(badges.status, 200);
  assert.ok((await badges.json()).some((person: { codeValue: string }) => person.codeValue === 'code-b-1'));
  assert.equal((await request('/api/people', { cookie: customCookie })).status, 403);

  const scanner = await login('scanner');
  assert.equal((await request('/api/meta/badges', { cookie: scanner })).status, 403);
  await request(`/api/users/${custom.id}`, { method: 'PATCH', cookie: admin, json: { role: 'CUSTOM', allowedPages: ['SETTINGS'] } });
});

test('scan cooldown blocks a repeat scan, then allows it once the delay passes', async () => {
  await prisma.person.create({ data: { firstName: 'Cool', lastName: 'Down', personId: 'guest-1', codeValue: 'guest-1', personType: 'GUEST' } });
  const scanner = await login('scanner');
  const scan = () => request('/api/scan', { method: 'POST', cookie: scanner, json: { personId: 'guest-1', manualMealOverride: 'LUNCH' } });

  assert.equal((await scan()).status, 200);
  const blocked = await scan();
  assert.equal(blocked.status, 400);
  assert.equal((await blocked.json()).reason, 'COOLDOWN_ACTIVE');
  // Blocked attempts restart the cooldown, so wait out the full delay after the last attempt.
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal((await scan()).status, 200);
});

test('backup download and restore round-trip through the API', async () => {
  const admin = await login('admin');
  await prisma.person.create({ data: { firstName: 'Before', lastName: 'Backup', personId: 'keep-me', codeValue: 'keep-me' } });

  const download = await request('/api/system/backups/download', { cookie: admin });
  assert.equal(download.status, 200);
  const backup = Buffer.from(await download.arrayBuffer());
  assert.equal(backup.subarray(0, 15).toString('utf8'), 'SQLite format 3');

  await prisma.person.create({ data: { firstName: 'After', lastName: 'Backup', personId: 'drop-me', codeValue: 'drop-me' } });

  const upload = (bytes: Buffer, name = 'backup.db') => {
    const form = new FormData();
    form.append('backup', new Blob([bytes]), name);
    return request('/api/system/backups/restore', { method: 'POST', cookie: admin, body: form });
  };
  assert.equal((await upload(Buffer.from('not a database'))).status, 400);
  assert.equal((await upload(backup, 'backup.txt')).status, 400);

  const restored = await upload(backup);
  assert.equal(restored.status, 200, await restored.clone().text());
  assert.ok(await prisma.person.findUnique({ where: { personId: 'keep-me' } }));
  assert.equal(await prisma.person.findUnique({ where: { personId: 'drop-me' } }), null);
  assert.ok(readFileSync(process.env.DATABASE_URL!.slice('file:'.length)).length > 0);
});

test('people, transactions and imports validate input and export safe CSV', async () => {
  const admin = await login('admin');
  const created = await request('/api/people', { method: 'POST', cookie: admin, json: { firstName: '=cmd|calc', lastName: 'Inject', personId: 'csv-1', personType: 'GUEST' } });
  assert.equal(created.status, 201);
  const person = await created.json();
  assert.equal((await request(`/api/people/${person.id}`, { method: 'DELETE', cookie: admin, json: { confirmationPhrase: 'DELETE USER' } })).status, 400);
  assert.equal((await request('/api/people/abc', { method: 'PUT', cookie: admin, json: {} })).status, 400);
  assert.equal((await request(`/api/people/adjust-balance/${person.id}`, { method: 'POST', cookie: admin, json: { lunchDelta: 'lots' } })).status, 400);
  assert.equal((await request(`/api/people/adjust-balance/${person.id}`, { method: 'POST', cookie: admin, json: { lunchDelta: 2 } })).status, 200);

  await prisma.scanTransaction.create({ data: { scannedValue: 'csv-1', personId: person.id, mealType: 'LUNCH', result: 'SUCCESS' } });
  assert.equal((await request('/api/transactions?from=garbage', { cookie: admin })).status, 400);
  assert.equal((await request('/api/transactions?mealType=SNACK', { cookie: admin })).status, 400);
  const today = new Date().toISOString().slice(0, 10);
  const filtered = await request(`/api/transactions?from=${today}&to=${today}&mealType=LUNCH`, { cookie: admin });
  assert.equal(filtered.status, 200);
  assert.ok((await filtered.json()).some((row: { scannedValue: string }) => row.scannedValue === 'csv-1'));

  const csv = await (await request('/api/transactions/export.csv', { cookie: admin })).text();
  assert.ok(csv.includes("'=cmd|calc"), 'formula-like names are escaped in exports');
  assert.equal(csv.includes(',=cmd|calc'), false);

  const form = new FormData();
  form.append('file', new Blob(['firstName,lastName,personId\n"unterminated,x,y\n']), 'people.csv');
  assert.equal((await request('/api/import/commit', { method: 'POST', cookie: admin, body: form })).status, 400);

  assert.equal((await request(`/api/people/${person.id}`, { method: 'DELETE', cookie: admin, json: { confirmationPhrase: 'DELETE PERSON' } })).status, 200);
});

test('meal totals CSV can be filtered by person type', async () => {
  const admin = await login('admin');
  const people = [
    ['dorm-csv', 'STUDENT'], ['village-csv', 'VILLAGE_STUDENT'], ['staff-csv', 'STAFF'], ['guest-csv', 'GUEST']
  ] as const;
  for (const [personId, personType] of people) {
    const person = await prisma.person.create({ data: { firstName: personId, lastName: 'Csv', personId, codeValue: personId, personType } });
    await prisma.scanTransaction.create({ data: { scannedValue: personId, personId: person.id, mealType: 'LUNCH', result: 'SUCCESS' } });
  }
  const exportFor = async (personType?: string) => {
    const query = new URLSearchParams({ from: '2000-01-01', ...(personType ? { personType } : {}) });
    const response = await request(`/api/reports/meal-totals.csv?${query}`, { cookie: admin });
    assert.equal(response.status, 200);
    return (await response.text()).split('\r\n').filter((line) => line.includes('-csv'));
  };
  assert.equal((await exportFor()).length, 4);
  assert.deepEqual((await exportFor('VILLAGE_STUDENT')).map((line) => line.split(',')[1]), ['village-csv']);
  assert.deepEqual((await exportFor('ALL_STUDENTS')).map((line) => line.split(',')[1]).sort(), ['dorm-csv', 'village-csv']);
  assert.equal((await request('/api/reports/meal-totals.csv?personType=ALIEN', { cookie: admin })).status, 400);
});

test('scan quantity records several meals for staff/guests but never for students', async () => {
  const scanner = await login('scanner');
  const staff = await prisma.person.create({ data: { firstName: 'Family', lastName: 'Staff', personId: 'qty-staff', codeValue: 'qty-staff', personType: 'STAFF' } });
  await prisma.person.create({ data: { firstName: 'Solo', lastName: 'Student', personId: 'qty-student', codeValue: 'qty-student', personType: 'STUDENT' } });
  const scan = (personId: string, quantity?: unknown) =>
    request('/api/scan', { method: 'POST', cookie: scanner, json: { personId, manualMealOverride: 'LUNCH', ...(quantity !== undefined ? { quantity } : {}) } });

  const family = await scan('qty-staff', 3);
  assert.equal(family.status, 200);
  const body = await family.json();
  assert.equal(body.quantity, 3);
  assert.equal(body.person.lunchCount, 3);
  assert.equal(body.person.totalMealsCount, 3);
  assert.equal(await prisma.scanTransaction.count({ where: { personId: staff.id, result: 'SUCCESS', mealType: 'LUNCH' } }), 3);

  const student = await scan('qty-student', 2);
  assert.equal(student.status, 400);
  assert.equal((await student.json()).reason, 'STUDENT_QUANTITY_NOT_ALLOWED');
  assert.equal((await prisma.person.findUniqueOrThrow({ where: { personId: 'qty-student' } })).lunchCount, 0);

  for (const invalid of [0, 21, 1.5, '3']) assert.equal((await scan('qty-staff', invalid)).status, 400, String(invalid));
});

test('recent scans list every station\'s scans for the current meal period, newest first, with totals', async () => {
  const admin = await login('admin');
  const kiosk = await prisma.adminUser.create({ data: { username: 'recent-kiosk', passwordHash, role: 'SCANNER' } });
  const cookie = await login('recent-kiosk');
  // A scan from before today's meal period is not listed.
  await prisma.scanTransaction.create({ data: { adminUserId: kiosk.id, scannedValue: 'yesterday', mealType: 'DINNER', result: 'SUCCESS', timestamp: new Date(Date.now() - 36 * 3600_000) } });
  const names = ['Ann', 'Ben', 'Cal', 'Dee', 'Eve', 'Fay', 'Gus'];
  for (const name of names) {
    await prisma.person.create({ data: { firstName: name, lastName: 'Recent', personId: `recent-${name}`, codeValue: `recent-${name}`, personType: 'STAFF' } });
    const scanned = await request('/api/scan', { method: 'POST', cookie, json: { personId: `recent-${name}`, manualMealOverride: 'LUNCH', ...(name === 'Gus' ? { quantity: 3 } : {}) } });
    assert.equal(scanned.status, 200, name);
  }
  // A failed scan shows up too.
  assert.equal((await request('/api/scan', { method: 'POST', cookie, json: { personId: 'nobody-here', manualMealOverride: 'LUNCH' } })).status, 400);
  // Another station's scans are listed too.
  const other = await login('scanner');
  await request('/api/scan', { method: 'POST', cookie: other, json: { personId: 'recent-Ann', manualMealOverride: 'DINNER' } });

  const recent = await (await request('/api/scan/recent', { cookie })).json();
  assert.equal(recent.limit, 5, 'rows visible before the list scrolls');
  assert.ok(recent.period.since, 'the meal period start is reported');
  // Every scan of the period from every station is returned (the list scrolls), not just the visible rows.
  // Earlier tests in this file also scanned during this period, so check the newest entries.
  assert.deepEqual(recent.scans.slice(0, 9).map((scan: { name: string }) => scan.name),
    ['recent-Ann', 'nobody-here', 'Gus Recent', 'Fay Recent', 'Eve Recent', 'Dee Recent', 'Cal Recent', 'Ben Recent', 'Ann Recent']);
  assert.equal(recent.scans[0].personId, 'recent-Ann', 'the other station\'s scan (refused, so listed by the scanned ID)');
  assert.equal(recent.scans[1].result, 'FAILURE');
  assert.equal(recent.scans[1].failureReason, 'INVALID_PERSON_ID');
  assert.equal(recent.scans[2].quantity, 3, 'a quantity scan is one entry');
  assert.ok(!recent.scans.some((scan: { name: string }) => scan.name === 'yesterday'), 'scans before the period are not listed');
  // Totals cover every station and count each meal of a quantity scan.
  const since = new Date(recent.period.since);
  assert.deepEqual(recent.totals, {
    mealsRecorded: await prisma.scanTransaction.count({ where: { timestamp: { gte: since }, result: 'SUCCESS' } }),
    refused: await prisma.scanTransaction.count({ where: { timestamp: { gte: since }, result: 'FAILURE' } })
  });
  assert.ok(recent.totals.mealsRecorded >= 10, 'includes the 3 meals of the quantity scan');

  // Admins change the visible rows for every station; 0 hides the list.
  assert.equal((await request('/api/settings', { method: 'PUT', cookie: admin, json: { recentScansCount: 2 } })).status, 200);
  const two = await (await request('/api/scan/recent', { cookie })).json();
  assert.equal(two.limit, 2);
  assert.equal(two.scans.length, recent.scans.length);
  assert.equal((await (await request('/api/scan/settings', { cookie })).json()).recentScansCount, 2);
  assert.equal((await request('/api/settings', { method: 'PUT', cookie: admin, json: { recentScansCount: 0 } })).status, 200);
  assert.deepEqual((await (await request('/api/scan/recent', { cookie })).json()).scans, []);
  for (const invalid of [-1, 21, 2.5]) {
    assert.equal((await request('/api/settings', { method: 'PUT', cookie: admin, json: { recentScansCount: invalid } })).status, 400, String(invalid));
  }
  assert.equal((await request('/api/settings', { method: 'PUT', cookie, json: { recentScansCount: 9 } })).status, 403, 'scanner accounts cannot change it');
  await request('/api/settings', { method: 'PUT', cookie: admin, json: { recentScansCount: 5 } });
});

test('the meal period runs from a meal\'s start until the next meal starts', () => {
  const settings = { timezone: 'America/Chicago', breakfastStart: '07:00', lunchStart: '11:30', dinnerStart: '17:00' };
  // 2026-12-02 is CST (UTC-6).
  const at = (local: string) => new Date(`2026-12-02T${local}:00-06:00`);
  assert.deepEqual(currentMealPeriod(at('12:45'), settings), { mealType: 'LUNCH', since: at('11:30').toISOString() });
  assert.deepEqual(currentMealPeriod(at('15:10'), settings), { mealType: 'LUNCH', since: at('11:30').toISOString() }, 'after the window closes');
  assert.deepEqual(currentMealPeriod(at('17:00'), settings), { mealType: 'DINNER', since: at('17:00').toISOString() });
  assert.deepEqual(currentMealPeriod(at('23:59'), settings), { mealType: 'DINNER', since: at('17:00').toISOString() });
  assert.deepEqual(currentMealPeriod(at('06:15'), settings), { mealType: null, since: at('00:00').toISOString() }, 'before breakfast: the day so far');
});

// Runs last: it exhausts the login rate limit for 127.0.0.1 in this process.
test('login attempts are rate limited per client IP', async () => {
  let lastStatus = 0;
  for (let attempt = 0; attempt < 21; attempt++) {
    lastStatus = (await request('/api/auth/login', { method: 'POST', json: { username: 'admin', password: 'nope' } })).status;
  }
  assert.equal(lastStatus, 429);

  // The test client connects from 127.0.0.1, which the default TRUST_PROXY=loopback treats as a
  // trusted proxy. With proxies untrusted, a spoofed X-Forwarded-For must not reset the limit.
  process.env.TRUST_PROXY = 'false';
  const direct = await startTestApp();
  try {
    const spoofed = await direct.request('/api/auth/login', { method: 'POST', headers: { 'X-Forwarded-For': '203.0.113.9' }, json: { username: 'admin', password: PASSWORD } });
    assert.equal(spoofed.status, 429);
  } finally {
    delete process.env.TRUST_PROXY;
    await direct.close();
  }
});
