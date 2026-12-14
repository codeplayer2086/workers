# Portable MySQL Deployment Guide (Hostinger Unlimited, VPS, Docker, Railway, Cloud)

This application is a standard **Node.js + Express + React (Vite) + MySQL / MariaDB** application with **zero vendor lock-in**. You can deploy it directly on **Hostinger Unlimited (Node.js + MySQL)** and transfer it anytime to any **VPS (Ubuntu + PM2 + Nginx)**, **Docker**, **Railway**, **Render**, or **Cloud MySQL**.

## 1. Requirements on Any Host
- **Node.js**: v20 LTS or v22 LTS
- **Database**: **MySQL 8.0+** or **MariaDB 10.6+** (configured via `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` or `DATABASE_URL=mysql://...`)
- **Persistent Disk Directory**: Local filesystem folder for `UPLOAD_DIR` (defaults to `./private_uploads`)

## 2. Build & Run Commands (Universal)
```bash
# 1. Install dependencies
npm install

# 2. Build frontend (dist/) + standalone Node server (dist/server.mjs)
npm run build

# 3. (Optional) Push schema via Drizzle OR import mysql/schema.sql in phpMyAdmin
# Note: The server also creates missing MySQL tables & seed data automatically on first API request.
npm run db:push

# 4. Start production server (pure Node, no devDependencies required)
npm start
```
Health check endpoint: `GET /api/health` -> `{ "ok": true, ... }`

## 3. Deploying on Hostinger Unlimited (Node.js + MySQL)
1. In **Hostinger hPanel -> Databases -> Management**, create a MySQL database and copy your **MySQL Database Name, Username, Password, and Host (`127.0.0.1` or `localhost`)**.
2. In **Hostinger Node.js** manager:
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
3. Add environment variables from `.env.example`:
   - `NODE_ENV=production`
   - `SESSION_SECRET=<random-64-char-string>`
   - `MYSQL_HOST=127.0.0.1`
   - `MYSQL_PORT=3306`
   - `MYSQL_USER=<your-hostinger-mysql-user>`
   - `MYSQL_PASSWORD=<your-hostinger-mysql-password>`
   - `MYSQL_DATABASE=<your-hostinger-mysql-database>`
   - `UPLOAD_DIR=/home/<user>/maktab_uploads` (recommended outside the deployment folder so updates keep uploaded photos and compliance files)
4. On first startup, the app creates the MySQL tables automatically (or you can import `mysql/schema.sql` in phpMyAdmin) and seeds the initial demo accounts.

## 4. Transferring to Another Host Later
Because there is no Hostinger-specific code, moving to any other hosting takes three steps:
1. Export your MySQL database (`mysqldump` or phpMyAdmin export) and import it on the new host.
2. Copy your `UPLOAD_DIR` (`private_uploads/`) directory to the new server.
3. Update `.env` (`MYSQL_*` or `DATABASE_URL`, `UPLOAD_DIR`, `APP_URL`) and run `npm run build && npm start`.


## Company account rollout

The server startup migration replaces legacy `AGENT` and `COMPANY_REPRESENTATIVE` roles with `COMPANY`. It preserves user IDs and history, disables migrated logins, marks their credentials as pending, and revokes their sessions. The migration runs again safely without resetting configured Company accounts. Deploy the server and client together; old role sessions are rejected.

After deployment, sign in as Admin and open **Companies & CV**. For each existing company, select the login account to retain, enter its company email and a new password, and save. This enables the selected login and disables other linked accounts while retaining history. Companies without accounts can be configured from the same screen. New company registration creates its login and CV template together. CV upper frame upload is optional and available after creation and in the Company profile.

Before production rollout, validate against a database copy: legacy roles with duplicate company assignments, new credentials and sign-in, rejected old sessions, duplicate email rollback, and repeated server startup. Confirm Admin and Employee login still works and that each company can access only its own portal data. The generated unique index enforces one enabled login per company; startup requires schema alteration privileges.


## Cash Flow

The Cash Flow section (`/cash-flow`) is available to employees, admins, and super admins. Staff can confirm company payments and expenses, and view the shared record history. Company accounts do not have access.

The server creates and upgrades `cash_flow_entries` during normal database initialization. Existing databases need CREATE TABLE and ALTER TABLE permissions. New entries use USD and exact decimal storage. Legacy currency records and existing worker and placement links are preserved. Admins can edit or delete saved USD entries. Corrections record the admin and before-and-after values in the audit log. Entry versions protect against stale changes, and request IDs make retries safe. Deleted entries are retained for audit and excluded from Cash Flow reports and worker history.

The first start after the performance upgrade builds indexes, fills missing transaction dates using the Dhaka calendar, and initializes legacy worker operations. It records completion in `portal_schema_versions`. Allow time for index creation before directing traffic to the upgraded application. Stop earlier application processes before this upgrade because their worker-operation INSERTs assume the old column layout. The explicit Arabic translation preview uses `GEMINI_API_KEY` and the optional `GEMINI_TRANSLATION_MODEL`. Worker saves use local transliteration.

Validate locally with `npx tsc --noEmit`, `node --import tsx --test src/lib/cash-flow.test.ts src/lib/cash-flow-routes.test.ts`, and `npm run build` before deploying the updated application.

Run the optional database integration check with `RUN_CASH_FLOW_MYSQL_TESTS=1 node --import tsx src/lib/cash-flow-routes.test.ts`. It uses connection-local temporary tables to verify persistence, retry behavior, shared staff access, and transaction rollback without changing existing tables or records.


## Workers and contract lifecycle

The Workers directory shows cards with photo, name, age, salary, profession, experience (Old/New), contract status, countdown, and hiring company. Its only card actions are View Profile and Edit. View Profile is read-only, with CV previews and exports preserved. Edit has exactly Profile, Status, and History tabs. Saved `/employee/contracts` URLs redirect to the matching Workers stage.

`GET /api/workers` includes lifecycle details on each worker and accepts `lifecycle`, `sort=updated|contact|deadline`, and `direction=asc|desc`. Its default array response is preserved. With `includeLifecycleCounts=1`, it returns `{ workers, counts, total }`; counts and total are computed before applying the lifecycle-stage filter. Deploy the matching client and server together. This integration requires no schema or historical data migration. Verify with local lifecycle and directory unit tests plus fixture-based browser checks; database checks must be limited to Namecheap.


## Namecheap production destination

Deploy the portal at `https://motheroverseas.net` with the visible app name **Mother Overseas**. This domain currently has existing files in `/home/emedkrvo/public_html`; preserve a private backup before attaching the Node.js application. Keep the application source, production secrets, and persistent private uploads outside the public document root. Use Node.js 22 and connect directly on the hosting server to `emedkrvo_workers_portal` with the dedicated `emedkrvo_workers` user, not the local development SSH tunnel. Set production `APP_URL=https://motheroverseas.net` and keep demo seeding disabled. Leave all other websites and databases unchanged.


## Company profile and interface language

Company worker profiles use compact grouped information with an on-demand Watch video popup. Video requests retain the existing authentication and server permissions; staff retain their inline upload/removal controls. Closing the popup aborts pending requests, stops playback, releases the media URL, and returns focus to its trigger. CV, CV3, and Biodata previews and PDF/PNG exports remain in the separate CV view.

The English/Arabic interface preference is stored in this browser per company-user ID. Current CV formats are bilingual and have no separate CV language selector; preview, download, and sending screens use a consistent document setting. Arabic changes interface direction and labels; entered names, identifiers, comments, and document content remain intact. Storage failures fall back to the current session. Typical desktop profiles fit at 1366 × 768; longer content and smaller screens can scroll. No database migration is required. Browser verification uses intercepted fixture responses and local sample media, so it does not access any databases.


## Worker status workflow and rollout

Staff publish and unpublish directly in Status, with required details and both photos checked before publication. Mark as Contacted selects the hiring company and starts the countdown in one action. Selection date defaults to the server's current time; a historical date and custom deadline are optional. Admins set the shared duration. Reporting a problem requires a comment. Mark as Contacted resolves the problem without resetting dates; Returned stops the countdown, unpublishes the worker, and closes the current contract. A later hire creates a separate contract history.

When a contacted worker reaches the deadline, the server automatically records Successful Contract and retains the hiring company. An unresolved problem blocks success; resolving it after the deadline completes the contract immediately. Completion is checked during reads and by a 30-second server clock, with row locks preventing duplicate completion events. Existing contracts retain their original deadlines when the default duration changes. No approval requests or manual successful-contract action are part of the interface. Historical approval records and existing financial links are retained.

Before starting this version on Namecheap, set `WORKER_DEPLOYMENT_TARGET=namecheap` and `WORKER_DATABASE_NAME` to the exact confirmed `emedkrvo_` database. The configured MySQL host must be localhost, 127.0.0.1, or 199.188.206.66. Initialization and Drizzle configuration reject other targets before schema queries. Keep credentials server-side. Do not copy the existing local database configuration into hosting.

Back up the confirmed Namecheap app, database, and private uploads; first validate the migration on a separate Namecheap database copy with its own exact target setting. Bootstrap adds operation/approval/placement/document-history tables and optional financial placement IDs. Legacy placement backfill occurs on first access, preserves event IDs and known timestamps, marks the placement legacy, and holds ambiguous unassigned follow-up records out of the catalog for admin review. Unknown legacy placement dates remain unknown. Reviewable DDL is in `mysql/worker-operations.sql`; application initialization also handles identifier collations. Existing tables and financial entries are retained. Take another backup before production cutover and deploy matching frontend/backend together. Restore both database and media backup with the previous release if rollback is required; preserve newly entered records separately before restoring.

Published catalog profiles and placed profiles/media are snapshots. Available published profiles refresh when saved; contract snapshots preserve the profile at hiring. Historical company access uses an owned placement ID; staff notes, internal contacts, compliance scans, and financial records are excluded. Photo filenames are immutable and approved videos are copied to private snapshot storage. Removed compliance records are versioned and their ordinary file URLs stop working. Companies with placement history must be deactivated rather than deleted.

Local verification includes `npx tsc --noEmit`, the worker-status, worker-operations, lifecycle, and directory tests, and a production build. The direct workflow has also been exercised against the isolated local copy of the deployed MariaDB database, including real browser tests for employees/admins, company isolation, automatic completion, repeat placements, history, and mobile layout. Temporary test records are removed afterward. These local checks do not deploy changes or run production migrations.

## Namecheap deployment operation

The portal runs as a cPanel Node.js 22 application with application root `/home/emedkrvo/worker-portal`, domain `motheroverseas.net`, and startup file `app.cjs`. The startup file switches to the application directory and loads the compiled ESM server. Production `.env` links to `/home/emedkrvo/worker-portal-config/production.env`; uploads persist separately in `/home/emedkrvo/worker-portal-uploads`.

Database initialization requires both `WORKER_DEPLOYMENT_TARGET=namecheap` and `WORKER_DATABASE_NAME=emedkrvo_workers_portal`, in addition to the dedicated database credentials. Missing confirmations cause the initialization error intentionally. Production connects directly to `localhost:3306`; local development uses the SSH tunnel on `127.0.0.1:13306`. Do not use schema reset commands or credentials for any other database.

The existing files in `public_html` remain in place. Its portal `.htaccess` contains the CloudLinux Passenger configuration plus a marked homepage rule (`RewriteRule ^$ /login [L]`) that serves the app instead of the original construction page. Preserve both blocks during updates, and do not remove or move any existing files. A verified archive of the original document root and an export of only the portal database are retained privately; their location is recorded in `~/worker-portal-config/latest-backup-path`.

Restart only this application with:

```bash
ssh namecheap 'cloudlinux-selector restart --json --interpreter nodejs --domain motheroverseas.net --app-root worker-portal'
```

The domain has a Let's Encrypt certificate. Its daily renewal check uses the private ACME home under `worker-portal-config/acme`; the domain-specific reload script installs renewed certificates through cPanel. Existing cron entries were preserved. Review `certificate-renewal.log` in the private configuration directory for renewal failures.

To update, build and test locally, upload the new compiled release to the private application directory without replacing `.env` or touching uploads, install changed dependencies using the Node.js 22 environment, and restart only the portal. Verify `/api/auth/me` and an authenticated database-backed endpoint in addition to `/api/health`. To restore the previous homepage, remove only the marked portal homepage routing block after saving the current `.htaccess`; original files are still present. Preserve database records and leave other websites and database users unchanged.

## Isolated local database copy

Local testing uses the dedicated Docker container `workers-farhad-local-db` (MariaDB 11.4), with persistent volume `workers-farhad-local-db-data`, bound to `127.0.0.1:13307`. The cloned database is `workers_portal_local_test`; its application user is restricted to this database. Set `WORKER_DEPLOYMENT_TARGET=local-test` and `WORKER_DATABASE_NAME=workers_portal_local_test`. The database guard accepts this mode only for that exact database on loopback port 13307; Namecheap deployment checks remain in place.

The local `.env` points to the copy, uses a separate session secret, and stores uploads in `.local-testing/uploads`. Snapshot files, import verification, private local credentials, and the previous Namecheap connection settings are kept under the ignored `.local-testing/` directory. Never commit or publish that directory. The source portal database was exported with a consistent transaction and without table locks; local testing uses independent database and media storage.

To resume this local environment, run `docker --host unix:///var/run/docker.sock start workers-farhad-local-db`, then `npm run dev`. Open `http://localhost:3001/employee/workers` and sign in with the copied account credentials. Changing local records does not update the deployed database. Creating a fresh snapshot is a separate operation; the import helper refuses to overwrite an existing container or volume.

## Meta WhatsApp Cloud API

Set `WHATSAPP_CLOUD_ACCESS_TOKEN`, `WHATSAPP_CLOUD_PHONE_NUMBER_ID`, and an approved template name in the server environment. The portal prefers Meta Cloud API when these settings are complete. With Cloud unset, the Evolution gateway or direct sharing remains available.

- Set `WHATSAPP_CLOUD_TEMPLATE_NAME` to the approved **Document** header template for PDF. Set `WHATSAPP_CLOUD_IMAGE_TEMPLATE_NAME` to the approved **Image** header template for PNG. A format without a configured template uses direct sharing. Each template needs two positional body fields, with the worker label in `{{1}}` and the note and signature in `{{2}}`. Verify the configured language codes match the approved versions in WhatsApp Manager. [Meta media template reference](https://www.postman.com/meta/whatsapp-business-platform/request/2qbotrb/send-message-template-media)
- Confirm recipient opt-in before dispatch. The portal omits passport scans and numbers, border and Iqama numbers, and free-text worker notes from CVs it generates for Cloud dispatch. [WhatsApp Business Messaging Policy](https://business.whatsapp.com/policy)
- A successful provider response means Meta accepted the message. The existing share history records that acceptance. Delivery and read receipts require WhatsApp webhooks. [Meta message response reference](https://www.postman.com/meta/whatsapp-business-platform/request/2qbotrb/send-message-template-media)
