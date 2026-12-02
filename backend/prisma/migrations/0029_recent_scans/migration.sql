-- How many recent scans the Scan Station lists (0 hides the list). Applies to every station.
ALTER TABLE "Setting" ADD COLUMN "recentScansCount" INTEGER NOT NULL DEFAULT 5;

-- Recent scans are looked up per signed-in scanner account, newest first.
CREATE INDEX "ScanTransaction_adminUserId_timestamp_idx" ON "ScanTransaction"("adminUserId", "timestamp");
