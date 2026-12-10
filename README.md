# CafeScanner

CafeScanner is a self-hostable school cafeteria meal tracking system with **barcode-first** check-in for camera scanners and USB handheld scanners.

## Quick Start (Fresh Clone)

```bash
git clone <your-repo-url>
cd CafeScanner
./scripts/setup.sh
```

## Prerequisites to install separately

Install these once on the host before running `./scripts/setup.sh`:

- **Git** (required)
  - Used to clone and update this repository.
  - Example: `sudo apt-get install -y git`
- **sudo/root access + apt** (required on Ubuntu/Debian)
  - `setup.sh` installs missing app-runtime packages (Node.js/npm/npx and openssl) with `apt-get` when needed.
- **Node.js 22.13 or newer** (Node.js 24 LTS recommended)
  - `setup.sh` installs Node.js 24 when Node.js is missing or older than 22; `update-service.sh` stops before changing anything if the installed Node.js is too old.
  - To upgrade an existing Ubuntu/Debian server: `curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt-get install -y nodejs`, then `node -v` and run `./scripts/update-service.sh`.
- **Database service for non-SQLite deployments** (required only if `DATABASE_URL` points to an external database)
  - `setup.sh` runs Prisma migrations and seeding, but does not install/manage PostgreSQL/MySQL server daemons.
- **Docker** (optional)
  - Useful for containerized deployment workflows; not required for normal local setup with `scripts/setup.sh`.
- **Nginx or another reverse proxy** (optional, production)
  - Needed only for production TLS/domain reverse-proxy setups; intentionally not configured by `scripts/setup.sh`.

## What `./scripts/setup.sh` handles automatically

- Checks required app dependencies and installs missing runtime tools on Ubuntu/Debian when appropriate:
  - Node.js (modern LTS via NodeSource), npm, npx
  - openssl
- Bootstraps `backend/.env` and `frontend/.env` from example files.
- Merges newly added env keys from `*.env.example` into existing env files without overwriting existing values.
- Generates a secure `SESSION_SECRET` automatically when the placeholder value is still present.
- Validates required environment values and fails with clear messages when values are missing/placeholders.
- Installs all npm workspace dependencies (root, backend, frontend).
- Runs Prisma migration status checks and deploy-mode migrations safely.
- Runs seed logic (`npm run db:seed`).
- Runs the full app build (`npm run build`).

## Initial Setup

1. `./scripts/setup.sh`
2. `npm run create-admin -w backend`
3. `npm run promote-owner -w backend`
4. `npm run set-owner-recovery-code -w backend`

## User Roles

- **OWNER**: full access, can arm full application wipe.
- **ADMIN**: full app access, cannot arm full wipe or manage OWNER users.
- **CUSTOM**: access is limited to individually selected tabs/pages.
- **SCANNER**: Scan Station only.

Passwords need at least 12 characters, or 8 for SCANNER accounts. Accounts created before this rule keep working; the rule applies when a password is set or changed.

## User Management

Use the Users/Admin flows to:

- add users,
- remove/disable users,
- reset passwords,
- assign roles,
- assign page access for CUSTOM users.

## Environment Files

- `backend/.env` (auto-created from `backend/.env.example`)
  - Running `./scripts/setup.sh` also auto-merges newly added required keys from `backend/.env.example` into an existing `backend/.env` file without overwriting existing values.
- `frontend/.env` (auto-created from `frontend/.env.example`)

### Required backend env values

- `DATABASE_URL`
- `SESSION_SECRET`
- `PORT` (default `4000`)
- `BACKEND_HOST` (default `0.0.0.0`)
- `CLIENT_ORIGIN`

### Optional backend env values

These are listed (commented out) at the bottom of `backend/.env.example`.

- `BACKUP_DIR` (default `backend/backups`, relative to the repository root)
- `TRUST_PROXY`: which reverse proxies to trust for the client IP and HTTPS detection.
  - Unset or `loopback` (default): trust only a proxy on the same host (nginx/Traefik forwarding to `127.0.0.1:4000`).
  - `true`: trust one proxy hop, e.g. Traefik running in another container.
  - `false`: trust no proxy.
  - You can also give an IP/CIDR list.
  - The login cookie is marked `Secure` only when the request arrived over HTTPS (directly or via a trusted proxy), so plain `http://SERVER-IP:4000` access works.
- `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`: Google Sheets sync credentials.

### SQLite database location

Prisma resolves a relative `DATABASE_URL` against `backend/prisma/`, so the default `file:./prisma/dev.db` is stored at `backend/prisma/prisma/dev.db`. The setup, backup, restore, update and full-wipe tools all use this same rule.

### Backup/Restore storage

- OWNER/ADMIN users can create and restore SQLite backups from **Settings → Backups**.
- Backup files are stored on disk in `BACKUP_DIR` (default `backend/backups`).
- In Docker/Compose, mount this directory to persistent storage so backup files survive container recreation.

### Frontend env values

- `VITE_API_BASE` (default `/api`)

## Development Mode

```bash
./scripts/dev.sh
```

Defaults:
- Backend: `http://0.0.0.0:4000`
- Frontend: `http://0.0.0.0:5173`
- Frontend proxies `/api` requests to `http://127.0.0.1:4000` in development.
- Frontend in development mode runs on **port 5173**.

If the dev server reports `EADDRINUSE` (typically port `4000`), stop stale processes and restart:

```bash
pkill -f "tsx watch src/index.ts"
pkill -f "vite"
```

### Traefik reverse-proxy flow (same-origin API)

When running behind Traefik, use same-origin browser API calls (`/api/...`) so the browser never calls `http://localhost:4000` directly.

- Set `frontend/.env` to `VITE_API_BASE=/api`
- Allow your domain on the Vite dev server by adding it to `frontend/.env`, e.g. `FRONTEND_ALLOWED_HOSTS=cafescanner.example.org` (comma-separated; `all` accepts any host; localhost and IP addresses are always allowed). `FRONTEND_HOST` and `FRONTEND_PORT` can be set there too.
- Request flow: `Browser -> HTTPS domain -> Traefik -> Vite -> /api proxy -> backend`

Keep site-specific settings like these in the `.env` files rather than editing tracked files such as `frontend/vite.config.ts`: `./scripts/update-service.sh` refuses to update while tracked files are modified.

This keeps login/session cookie flows on same-origin `/api` requests from the browser perspective while still routing API traffic to the local backend process.

### HTTPS development for mobile camera scanning

Camera scanning on phones requires a secure context (`https://...` or `http://localhost`).

#### 1) Generate a self-signed certificate

Create a cert for your local machine/LAN use:

```bash
mkdir -p certs
openssl req -x509 -newkey rsa:2048 -sha256 -nodes \
  -keyout certs/dev.key \
  -out certs/dev.crt \
  -days 365 \
  -subj "/CN=localhost"
```

You can also use your own certificate and key files; paths are configurable.

#### 2) Start dev server over HTTPS

`./scripts/dev.sh` will automatically enable HTTPS when both files exist:

- `certs/dev.crt`
- `certs/dev.key`

Or you can point to custom files:

```bash
SSL_CERT_FILE=/path/to/dev.crt SSL_KEY_FILE=/path/to/dev.key ./scripts/dev.sh
```

The script prints local + LAN frontend URLs and whether HTTPS is enabled.

#### 3) LAN access from phones/tablets

- Dev frontend binds to `0.0.0.0` so other machines can connect.
- Open the HTTPS LAN URL printed by `./scripts/dev.sh` (for example `https://192.168.1.25:5173`).
- API calls remain same-origin (`/api/...`) and are proxied by Vite to backend HTTP, so the browser never calls an HTTP API directly (avoids mixed-content issues).

#### 4) Self-signed cert trust notes

- Mobile browsers may warn that the cert is not trusted.
- You usually must trust/install the self-signed cert on the phone for camera access to behave reliably.
- If trust is not established, browsers may block access before camera permission can be requested.

## Barcode Scanning Notes

- Camera mode supports common 1D barcode formats (Code 128, Code 39, Code 93, Codabar, EAN-8/13, ITF, UPC-A/E) and QR fallback.
- Camera mode starts only after tapping **Start Camera Scanner**, which explicitly triggers browser permission flow and prioritizes the rear camera when available.
- If the page is not secure, scanner UI explains that camera scanning requires HTTPS or localhost (instead of incorrectly reporting generic camera support failure).
- If camera mode is denied/unavailable, operators can continue service using USB scanner or manual ID entry mode.

## USB Scanner / Manual Entry Notes

- Use **USB Scanner / Manual Entry** mode on the scan station.
- Keep focus on the barcode input; most USB scanners act like keyboard typing + Enter.
- Camera, USB scanner, and manual submit all post to the same `/api/scan` deduction route.

## Production Run

```bash
./scripts/build.sh
./scripts/start.sh
```

### Docker Compose

```bash
cp backend/.env.example backend/.env   # then set SESSION_SECRET and CLIENT_ORIGIN
mkdir -p backend/backups backend/data
sudo chown -R 1000:1000 backend/prisma backend/backups backend/data
docker compose up -d --build
```

- `compose.yaml` reads `backend/.env` and serves the app on port 4000.
- It mounts three host folders:
  - `backend/prisma`: the SQLite database
  - `backend/backups`: in-app backups
  - `backend/data`: login sessions
- The container runs as the unprivileged `node` user (uid 1000), so those host folders must be writable by uid 1000. That is what the `chown` above does.
- Migrations and seeding run on every container start.
- A healthcheck polls `/api/health`.
- If a reverse proxy in another container terminates HTTPS, set `TRUST_PROXY=true`.

## Production Service Setup

```bash
./scripts/setup.sh
sudo ./scripts/install-service.sh
```

After service install/start:
- Frontend is served by the backend process on **port 4000** (no Vite dev server in production).
- API remains available under `/api` on the same origin (for example `http://SERVER-IP:4000/api/health`).
- Open the app at `http://SERVER-IP:4000`.

Check status:

```bash
./scripts/service-status.sh
```

View logs:

```bash
./scripts/service-logs.sh
```

Restart:

```bash
./scripts/service-restart.sh
```

`install-service.sh` installs dependencies, applies migrations, and builds as the service user, even when run with `sudo`. Only the systemd steps use root.

### Service update/build permissions

- Do **not** run `./scripts/update-service.sh` (or production builds) with `sudo`/root unless your service also runs as root.
- The service/update user should own repository files, including `backend/dist`, so build artifacts remain writable.

## Meal Tracking Modes

CafeScanner uses exactly one global **meal tracking mode** at a time (`Settings → Meal tracking mode`). There is no mixed mode in normal operation.

- **Camp Meeting** (`camp_meeting`)
  - Uses ticket-style `MealEntitlement` rows (one row = one entitlement; rows are never collapsed by `reg_id`).
  - Scan ID is `reg_id` (shared family/person key), and scanners pick the specific `guest_name` row when multiple options are available for the same meal/day.
  - Meal types map as: `breakfast -> BREAKFAST`, `lunch -> LUNCH`, `supper -> DINNER`.
- **Tally Up** (`tally`)
  - Each scan increments `breakfastCount`, `lunchCount`, or `dinnerCount`.
  - `totalMealsCount` is also incremented for every successful meal scan.
  - No “out of meals” blocking is enforced in this mode.

`Setting.mealTrackingMode` is stored in the database and persists across rebuilds, restarts, and redeploys as long as the database is preserved.

### Google Sheets Sync (all meal tracking modes)

Use this exact Google Sheet header row:

`ticket_id,reg_id,guest_name,meal_type,meal_day,meal_date,ticket_type,price,redeemed,redeemed_at,redeemed_by,notes`

Behavior:
- CSV import: `ticket_id` is used as the stable key (stored as `sourceTicketId`).
- Google Sheet import: each row uses a stable row key `google:<sheetName>:row:<rowNumber>` for `sourceTicketId` so duplicate `ticket_id` values do not overwrite each other.
- `reg_id` maps to scanner `personId` / shared family ID.
- `guest_name` is the individual name for that specific ticket row.
- Each row imports as its own entitlement (no grouping/collapsing by `reg_id`).
- On redemption, local SQLite updates first (`redeemed`, `redeemedAt`, `redeemedBy`), and sync writes are queued.
- Write-back updates only columns: `redeemed` (`yes`), `redeemed_at` (timestamp), `redeemed_by` (selected guest).
- Automatic write-back runs at configured sync interval and only during configured meal windows plus 10 minutes for all modes.
- OWNER/ADMIN can trigger manual write-back anytime via API endpoint `POST /api/import/google-sheet/write-back-now`.
- OWNER/ADMIN can trigger manual transaction log sync via API endpoint `POST /api/import/google-sheet/write-log-now` (Settings button: **Sync LOG now**).
- If Google Sheets is unavailable, scanning still works (SQLite remains source of truth); retries occur on the next sync.

Transaction LOG tab behavior (all modes: Camp Meeting, Tally Up, Count Down):
- A dedicated tab named `LOG` is auto-created when needed.
- `LOG` header row is auto-created/fixed to exactly: `Time,Value,Meal,Result,Reason,Person,Station`.
- Rows are appended from local `ScanTransaction` records only (local DB remains source of truth).
- Mapping: `Time=timestamp`, `Value=scannedValue`, `Meal=mealType`, `Result=result`, `Reason=failureReason`, `Person=linked person full name or entitlementPersonName`, `Station=stationName`.
- Duplicate prevention: each transaction has `googleLogSyncedAt`; only rows where this is `NULL` are appended, then marked synced only after successful append.
- Existing `LOG` rows are never cleared/overwritten; formatting/filtering is preserved as much as possible because sync uses append-only writes.

Tally Up / Count Down sheet format:

`ID,Name,Breakfast,Lunch,Dinner,Total`

- **Tally Up import**: imports `ID` + `Name` only and updates/creates `Person` by stable `ID` (`personId` / `codeValue`).
- **Tally Up write-back (lifetime)**: writes current local `Breakfast/Lunch/Dinner/Total` tally counts (`Total = Breakfast + Lunch + Dinner`) to the main configured tab.
- **Tally Up write-back (weekly)**: writes current-week successful scan totals from local `ScanTransaction` records into a separate weekly tab (default tab: `Weekly Tally`) using columns: `Week Starting, Week Ending, ID, Name, Breakfast, Lunch, Dinner, Total`.
- **Tally Up write-back (both)**: performs both lifetime write-back (main tab) and weekly write-back (weekly tab).
- Weekly tab behavior: auto-creates the weekly tab and header if missing, updates/appends only current-week rows, and preserves historical rows.
- **Count Down import**: imports `ID`, `Name`, and remaining `Breakfast/Lunch/Dinner` balances; if `Total` conflicts, per-meal columns are preferred.
- **Count Down write-back**: writes current local remaining balances and recomputed `Total`.
- Re-imports update existing people instead of duplicating.

Template download:
- Settings → Google Sheets Sync → **Download Template** generates a CSV header template for the active mode.
- Filenames:
  - `camp-meeting-google-sheet-template.csv`
  - `tally-up-google-sheet-template.csv`
  - `count-down-google-sheet-template.csv`

Service-account configuration (in `backend/.env`):
- `GOOGLE_SERVICE_ACCOUNT_EMAIL`
- `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`
- The spreadsheet ID and tab name are set in **Settings → Google Sheets Sync**, not in env vars.

### Switching meal tracking mode

Switching between modes is a destructive admin action:

- confirmation modal requires typing the exact phrase `SWITCH MODE`,
- on confirmation, the app updates `Setting.mealTrackingMode`,
- then clears operational data (`Person`, `ScanTransaction`, and `ImportHistory`),
- while preserving login accounts and other settings.

## Admin: Data Reset Tools

OWNER/ADMIN users can clear operational data from **Settings → Data Reset Tools**.

- These actions are **admin-only** in both frontend visibility and backend authorization.
- Choose one of: **Clear meal data only**, **Clear people/import data**, or **Reset all meal tracking data**.
- Confirmation requires typing the exact phrase: `RESET MEAL TRACKING DATA`.
- Depending on the action, it deletes scan transactions, meal entitlements, import history and people.
- Every action preserves login accounts (`AdminUser`), page permissions and app settings (`Setting`), including the selected meal tracking mode.
- Download a backup first (**Settings → Danger Zone → Backups**) if you may need the data again.

## Admin: Delete Individual Person

Admins can delete one specific person record from **People** without clearing the whole system.

- This action is **admin-only** in both frontend visibility and backend authorization.
- The delete confirmation modal shows the person name and `personId`.
- Confirmation requires typing the exact phrase: `DELETE PERSON`.
- The action deletes only the selected person and related scan transaction records tied to that person.
- The action does **not** delete:
  - other people,
  - admin/scanner login accounts (`AdminUser`),
  - system settings (`Setting`) or the selected meal tracking mode.

## Prisma Migration Workflow (Data-Safe)

### Non-negotiable rule: applied migrations are immutable

Once a migration has been applied to any shared environment/database, do **not** edit its SQL file.

- ✅ Make schema changes by creating a **new** migration.
- ❌ Do not rewrite old migration files.

Rewriting applied migrations causes Prisma migration history drift and often leads to reset prompts.

### Normal setup/update behavior

`./scripts/setup.sh` now uses Prisma deploy-mode migrations so existing databases are updated in place:

- preserves existing SQLite data,
- applies only pending migrations,
- does **not** run `prisma migrate reset`,
- fails with a clear message when migration history diverges instead of silently encouraging destructive actions.

### Commands

- `npm run db:migrate` → safe apply (`prisma migrate deploy`)
- `npm run db:status` → inspect migration history/state
- `npm run db:seed` → ensure default records exist without overwriting existing operational data

### Creating future schema changes correctly

Use a development migration command when you intentionally change the Prisma schema:

```bash
npm run prisma:migrate:dev -w backend -- --name <descriptive_change_name>
```

Then commit:

1. the updated `backend/prisma/schema.prisma`,
2. the new folder under `backend/prisma/migrations/`,
3. any code changes that rely on the schema update.

Destructive reset flows are admin-initiated app actions only (for explicit maintenance), not part of normal pull/setup updates.

## Password Recovery

- Reset password: `npm run reset-password -w backend`

## OWNER Recovery Code

- Set/update OWNER recovery code: `npm run set-owner-recovery-code -w backend`

## Create Scanner User

- `npm run create-scanner -w backend`

## Full Application Wipe

1. Login as OWNER.
2. Open **Settings → Danger Zone → Arm Full Application Wipe**.
3. Copy the one-time token.
4. Run: `npm run full-wipe -w backend -- --token <token>`
5. Type: `DELETE EVERYTHING`
6. Re-run setup and bootstrap:
   - `./scripts/setup.sh`
   - `npm run create-admin -w backend`
   - `npm run promote-owner -w backend`

## Database/Data Safety

- `./scripts/setup.sh` preserves existing data.
- Normal setup does not reset users.
- Full wipe is the only script that deletes everything.
- Full wipe requires OWNER web authorization plus terminal token.


## Production Workflow
- Run `scripts/setup.sh` for first-time setup; it preserves existing DB/users and avoids destructive resets.
- Production serves `frontend/dist` from backend on port 4000 (`/api/*` unchanged).
- Use reverse proxy (Traefik) with HTTPS and forward to `http://127.0.0.1:4000`.

## Update Workflow

Run `./scripts/update-service.sh` as the service user (not with `sudo`; it asks for sudo only to stop and start the service). It:

1. writes a consistent snapshot of the SQLite database to `backend/backups/cafescanner-pre-update-<timestamp>.db` and aborts if it cannot (the newest 10 are kept);
2. refuses to continue if tracked files were edited locally;
3. pulls fast-forward changes and installs exactly the locked dependencies (`npm ci`);
4. builds the backend and builds the frontend into a staging folder that replaces `frontend/dist` in one step, so the site stays up during the build;
5. stops the service, applies migrations, and starts it again.

### Updating from the app (Settings → Updates)

OWNER users can install updates from **Settings → Updates**. The update runs in the background and the page follows its log, then reloads once the service has restarted. Because the running service starts the update, it cannot stop itself first: in this mode migrations run while the app is up and the update ends with one restart.

This needs the service user to be allowed to restart the service without a password. Add a sudoers rule once (replace `manager` with your service user; check the path with `command -v systemctl`):

```bash
echo 'manager ALL=(root) NOPASSWD: /usr/bin/systemctl restart cafescanner' | sudo tee /etc/sudoers.d/cafescanner-update
sudo chmod 440 /etc/sudoers.d/cafescanner-update
sudo visudo -c
```

Without that rule the Install update button explains what is missing and nothing is changed; use the terminal command above instead.

## Backup/Restore Workflow
- Use System backup download/restore routes. Restore now validates SQLite file headers before replacement.
- In-app backup downloads keep the newest 20 files in `BACKUP_DIR`; pre-restore snapshots keep the newest 10.
- Recommended: scheduled filesystem backups of `backend/backups`, DB file, and `-wal`/`-shm` files.

## Development checks

Run these from the repository root before opening a pull request (CI runs the same steps):

```bash
npm run lint        # ESLint for backend, frontend, scripts and tests (no warnings allowed)
npm run typecheck   # TypeScript for backend, admin scripts and frontend
npm test            # backend API/service tests, then frontend component tests (Vitest)
npm audit           # should report 0 vulnerabilities
```

- Backend tests (`backend/tests`) run against throwaway SQLite databases and never touch your data.
- Frontend tests (`frontend/src/**/*.test.tsx`) render components in a simulated browser with a fake API; the Scan Station tests cover double reads, queued scans and the meal quantity.
- Login sessions are stored in `backend/data/sessions.sqlite` by the app's own session store.

## Service Management
- `sudo systemctl status cafescanner`
- `sudo systemctl restart cafescanner`
- `journalctl -u cafescanner -f`

### Tally Up user types

In **People**, select **1: Dorm Student**, **2: Staff**, **3: Guest**, or **4: Village Student** when adding a person. For an existing person, change **User type** and click **Save**. Dorm and village students follow identical student rules; the distinction is a label shown in People, Transactions, Reports, exports and the Students Not Eating list, and Reports can filter by all students, dorm students, or village students. Students can scan once for each meal per local calendar day, using the timezone in Settings. Duplicate student scans are logged as failures and do not increase tallies. Staff and guests have no per-meal limit; the configured scanner cooldown still applies to all types. Countdown and Camp Meeting behavior is unchanged.

Apply database migrations before starting the updated app (`npm run db:migrate`). Existing people and imports without a type default to Guest to preserve their previous unlimited Tally Up behavior; assign Student or Staff on the People page. New people added through the Tally Up form default to Student. Resetting tally counters does not clear scan history or allow a student to repeat a meal.

### Google Sheets user types and scan lookup

For Tally Up, add **User Type** in column G (or another column with that header). Use `1` or `Student` / `Dorm Student`, `2` or `Staff`, `3` or `Guest`, and `4` or `Village Student`; names are case-insensitive and spaces, underscores and hyphens are ignored. Existing sheets using `1`/`Student` keep working and are treated as dorm students. The downloaded Tally Up template includes this column. Manual and automatic imports apply the types. Blank or missing type cells preserve existing assignments; newly imported people default to Guest. Invalid types skip the row and appear in the import errors. Existing six-column sheets continue to work. Google Sheets owns the user roster. Meal-count write-back preserves existing type cells and never adds database-only people to the sheet.

On the scan station, **Find a person by ID or name** shows up to 20 matches. Click **Scan ID** to submit the usual scan, including cooldowns and student limits. Searching alone does not count a meal. Camp Meeting names search ticket records; scanning a shared ID follows the existing ticket selection rules.

Under the scan result on the right, **Recently scanned** lists every scan from every station during the current meal period, newest first, under a heading with the period's totals (meals recorded, counting each meal of a multi-meal scan, and scans refused), with the time, name, ID, meal and whether the scan was recorded or refused (a multi-meal scan shows as one entry, e.g. ×3). A meal period runs from that meal's start time until the next meal starts (before breakfast it covers the day so far). The list scrolls; an admin sets how many rows show before it scrolls in **Settings → Scanner** (default 5, 0–20, 0 hides the list), and the setting applies to every station.

### Sync ownership and efficiency

Google Sheets owns IDs, names, and user types. Tally write-back only updates meal-count cells for IDs already in the sheet; it does not create roster rows. The database owns scan transactions. LOG is a secondary export: normal sync appends missing transactions without clearing existing rows, and automatic LOG export runs at most every 15 minutes during scheduled meal-window checks. Manual LOG sync remains available; Rebuild LOG is the explicit full-replacement operation.

Lifetime and weekly count updates are batched and unchanged cells are skipped. Sync status reports errors and cycle duration. A failed tally write-back skips roster import for that cycle to protect unsaved balances; LOG is attempted separately when due.

### Personal scanner delay

Scanner accounts have a second page, **My Scanner Settings**, where they can save a personal delay between repeat scans of the same ID (0.5–10 seconds), or use the school default. The preference belongs to the signed-in account, applies to USB and camera scanning, and is enforced by the server. It does not change anyone else's setting or student meal limits. Apply migration `0023_personal_scan_delay` before starting this version.

Transaction logs, reports, Google Sheets LOG exports, and CSV exports include each person's type (`STUDENT` for dorm students, `VILLAGE_STUDENT`, `STAFF`, or `GUEST` in raw exports). In Tally Up mode, Settings controls how many complete local calendar days a student may go without a recorded meal before the scanner shows an anonymous notification. Authorized Reports users can review student details and manually clear individual warnings.

The permission-controlled **Home Leaves** tab manages any number of named, academy-wide leave periods. Start and end dates are inclusive, and those dates are excluded from missed-meal warning calculations. Home leaves affect both the Reports warning list and scan-time warning activation. Apply migrations `0024_student_meal_warnings` and `0025_home_leaves` before starting this version.

Reports includes a **Students Not Eating** view that proactively lists active students who meet the configured complete-day threshold, even if they have not returned to the scanner. Each warning can be cleared independently. OWNER/ADMIN users also see an **Include village students in meal warnings** checkbox there (on by default). Unticking it removes village students from the list and stops scans from starting new warnings for them; dorm students are unaffected, and village students keep the one-scan-per-meal limit. The same setting is `villageStudentMealWarningsEnabled` in the settings API. Apply migration `0026_village_student_meal_warnings` before starting this version. The Scan Station keeps USB Scanner as its default while displaying name/ID search as a separate field; after selecting a person, the cursor returns to the scan box so the next badge can be scanned straight away (in camera mode it returns to the search field). In Tally Up and Count Down modes the search results include a **Number of meals** control (1–20) for staff or guests bringing family on one ID; each meal is recorded as its own transaction, and students are always limited to 1. The scan box is cleared the moment a code is read, scans are processed one at a time in order, and a repeat read of the same badge within the scan delay is ignored with a short notice.

An active missed-meal warning remains in Reports until manually cleared. Its **Complete Days Missed** value continues to recalculate from the student's latest successful meal, so a student who ate today shows `0` without automatically clearing the warning.

When any students are flagged, the Scan Station shows only the anonymous notice **Please notify administration to check Reports for students.** This status is checked when the page opens and every minute; it does not depend on a student scanning. Scanner-only users are not shown names, missed-day details, or warning controls, and individual warnings can only be cleared from Reports.

The Meal Report has a **Person type** filter (All types, All students, Dorm students, Village students, Staff, Guests) that drives the **Meals Served** totals, the per-person table and the **Export Meal Totals CSV** download (`personType=` query parameter). A **Meals by Person Type** table shows people served and breakfast/lunch/dinner totals for each type, an all-students subtotal and a grand total; click a row to filter to it. The per-person table can be searched by name or Person ID and sorted by name, ID, type (dorm, village, staff, guest), or any meal column, using the Sort by/Order controls or by clicking a column header. Today, Last 7 Days, Current Week, Current Month, and Current Year apply immediately when selected; Custom Range dates still use **Apply Filter**.

**Print summary** prints just the overview (date range, person type, meal tiles) and the person-type rows for the current filter, without the per-person table; **Download summary** saves the same overview either as a **CSV file** (spreadsheet) or as an **Image (PNG)** that looks exactly like the summary on screen. Both follow the selected dates and person type. **Download meal totals** (per person) and **Download scans** are unchanged.
