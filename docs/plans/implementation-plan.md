# SSA Acceleration — Implementation Plan

**Source:** [application-idea.md](./application-idea.md) · [webhook.md](./webhook.md) · [webhook-log.md](./webhook-log.md)
**Design system:** [wcpss.css](../css/wcpss.css) · **Mockups:** [../mockups/](../mockups) · **Screenshots:** [../images/screenshots/](../images/screenshots)
**Status:** Decisions confirmed 2026-12-13 — ready for Phase 0

---

## 1. Decisions captured (confirmed with product owner)

| # | Question | Decision |
|---|----------|----------|
| 1 | Existing app? | **Greenfield** — new repo. webhook.md/webhook-log.md are *reference designs* (their route/table names are adopted where they fit). |
| 2 | Schools list | **Canonical list supplied by WCPSS** (loaded into `schools`). The Google Form uses a **dropdown of schools**; the registration screen uses the same list. Variants are matched gently — see §6.4. |
| 3 | Student ID validation | **Valid/invalid only.** Endpoint URL, auth header name/value are configured in Settings (DB) — not hard-coded. Validation runs on intake and can be re-run manually. |
| 4 | Database | **Azure SQL only**, separate **test** and **production** databases (one App Service, slot → connection string). |
| 5 | Parent intake | **Google Forms → webhook only.** No parent-facing page in v1. |
| 6 | Auth | **JWT email + password**, email verification, **admin approval** for school staff. Entra ID SSO is a future option (see §11). |
| 7 | v1 scope | Submissions, Reports (Recharts), Settings (windows), Webhook Log & Replay, **CSV + PDF** export, Audit Trail. |
| 8 | Mockups | Static HTML in [../mockups/](../mockups), rendered to PNG. |
| 9 | Edit permissions | School Staff edit `Qualified`, `Parent Permission`, `Current Placement`, `Additional Information` + comments. SSA Staff edit everything; only SSA Staff delete/merge. |
| 10 | Window selection | By the submission's **Calendar Type** (Track 4 → window B, everything else → window A). |
| 10a | Multi-year windows | **Per-year windows table** — one row per school year, two windows each; Settings lists years with one "Active" badge. Supersedes the single-window Settings screen. |
| 11 | Retention | **Keep all years.** Audit retained indefinitely; no hard delete (soft delete + audit). |
| 12 | Export format | **CSV** (Excel-compatible, UTF-8 BOM) and **PDF** (server-rendered print view). No `.xlsx`. |
| 13 | Email | **None in v1.** Approval is in-app only; the login screen tells a pending user their status. |
| 14 | Hosting | **One App Service**, `staging` slot → test DB, `production` slot → prod DB. |

### Still open (non-blocking)

1. **Multiple children / multiple subjects** — each submission = one student + one request area; duplicate rule = same `Student ID + School Year + Request Area`. A household may have N submissions sharing an email; no household entity in v1.
2. **PDF export** of what — the current filtered grid, or a per-submission record sheet? **Default:** both (grid = landscape table; record = one-page detail with review fields and comments).
3. **School list refresh cadence** — the ArcGIS feed changes when schools open/rename. **Default:** committed snapshot + `npm run refresh:schools` run manually before each window; a diff report is shown for admin approval.
4. **New schools mid-year** — dropdown shows **current schools only**. When a school opens, an SSA Admin adds it manually (Schools admin screen, or a direct `INSERT` into `schools` with `is_active = 1`), then runs `npm run refresh:schools` to pick up the feed's official name/calendar. Manual rows are flagged `source = 'manual'` so the next refresh never overwrites them.

---

## 2. Screens (what the app looks like)

All screens use the WCPSS design system (navy `#165788`, orange `#df6d1c`, Open Sans / Roboto Mono, 4px radius, orange top rule).

| # | Screen | Role | Screenshot |
|---|--------|------|------------|
| 01 | **Submissions** — KPI tiles, search, **Spring YYYY** + school + area + **calendar type** filters, status segmented control, grid, **slide-out detail panel** (click a row to open; × / Esc / scrim / Cancel to retract) with review fields and comment timeline | SSA Staff | [01-submissions.png](../images/screenshots/01-submissions.png) · [12-submission-detail.png](../images/screenshots/12-submission-detail.png) |
| 02 | **Reports** — KPI tiles, stacked bar (requests by week, Math vs ELA), donut (outcomes), top-schools bar list | SSA Staff | [02-reports.png](../images/screenshots/02-reports.png) |
| 03 | **Webhook Log** — banner for failed attempts with "Replay all", attempt grid, detail drawer with raw payload + replay | Admin | [03-webhook-log.png](../images/screenshots/03-webhook-log.png) |
| 04 | **Settings** — **per-year submission windows** (list + editor), **Users** (approvals queue, role/school, disable), Student ID webhook URL + auth, Google Forms registry | Admin | [04-settings.png](../images/screenshots/04-settings.png) |
| 05 | **Sign in** — split layout, WCPSS brand panel | All | [05-signin.png](../images/screenshots/05-signin.png) |
| 06 | **Request access** — school required, password rules, 3-step explainer | School staff | [06-register.png](../images/screenshots/06-register.png) |
| 07 | **Approvals** — pending/approved/rejected, approve/reject, unverified-email rows blocked | Admin | [07-approvals.png](../images/screenshots/07-approvals.png) |
| 08 | **Add submission** — full form, inline "Verify" for Student ID, duplicate + window notices | SSA Staff | [08-add-submission.png](../images/screenshots/08-add-submission.png) |
| 09 | **Submissions (school view)** — same grid, scoped to the user's school, defaults to the current **Spring** year, review-focused columns | School Staff | [09-submissions-school-staff.png](../images/screenshots/09-submissions-school-staff.png) · [14-school-staff-review.png](../images/screenshots/14-school-staff-review.png) |
| 10 | **Audit Trail** — append-only change log with before → after values | Admin | [10-audit-trail.png](../images/screenshots/10-audit-trail.png) |
| 11 | **School Matching** — fuzzy-match queue (confirm & remember), unresolved names, learned aliases | Admin | [11-school-matching.png](../images/screenshots/11-school-matching.png) |
| 13 | **Collapsed sidebar** — icon-only rail (same screen, menu collapsed) | All | [13-sidebar-collapsed.png](../images/screenshots/13-sidebar-collapsed.png) |

> The mockups are static HTML. [01-submissions.html](../mockups/01-submissions.html) and [09-submissions-school-staff.html](../mockups/09-submissions-school-staff.html) include a small script for the detail panel: click a row to open it, and retract it with **×**, **Esc**, the scrim, or **Cancel** (an "Open detail" handle reappears bottom-right). Re-render PNGs with `chrome --headless=new --window-size=W,H --screenshot=out.png file:///.../NN-name.html`.

---

## 3. Architecture

```
Google Form ──Apps Script──▶ POST /api/webhook/google ─┐
                                                       ├──▶ Intake service ──▶ Azure SQL
Staff browser ──React SPA──▶ /api/* (JWT) ─────────────┘         │
                                                                 ├─▶ Student ID validation webhook (outbound)
                                                                 └─▶ Audit log
```

- **Frontend:** React 18 + Vite + TypeScript, React Router, TanStack Query, Recharts. `wcpss.css` imported globally with `<body class="wcpss">`. No component library — the design system is the component library. Small internal components: `Card`, `Tile`, `DataTable`, `Drawer`, `Pill`, `Segmented`, `Notice`, `Field`.
- **Detail panel behaviour** (validated in the mockups): the drawer opens on row click, closes on **× / Esc / scrim click / Cancel**, and returns focus to the row that opened it. A floating **"Open detail"** handle appears bottom-right while it's closed, so staff can always get back without re-finding the row. `aria-hidden` follows the open state and the panel is keyboard-reachable (rows are `tabindex=0`, Enter/Space opens). Respects `prefers-reduced-motion` (no slide animation).
- **Collapsible sidebar.** A layout-sidebar toggle in the app bar collapses the nav to a **64 px icon rail**; only the icons remain, with a hover/focus tooltip showing each label and the page title in the app bar. The toggle's `aria-expanded`/`aria-label` flip between "Collapse menu" and "Expand menu", and the choice is remembered in `localStorage`. Below 900 px the sidebar is hidden entirely (unchanged).
- **Student ID verification indicator.** No "Verified" pill — a **filled green circle with a white check** (16 px, `#1e9e3e`) sits immediately after the ID, with `title`/`aria-label` "Student ID verified" for screen readers. The same indicator is used in the drawer. Other states use the same circle in a different colour: **invalid** = orange (`--wcpss-vacant-fg`), **unverified** = grey, **error** = red. A hover tooltip shows the state and the check time.
  - **In the grid**, a denser **12 px square mark** replaces the circle so it reads like a checkbox: filled green with a tick when verified, an outline box when not yet checked, an outline cross when the ID was not found. Same tooltip and `aria-label`. The drawer keeps the larger circle.
- **Buttons rendered as links** (e.g. `<a class="wcpss-btn">+ Add Submission</a>`) must keep white text: `.wcpss a` in the design system sets a navy text colour, which wins over the button's white on a navy fill. `app.css` restores `color: #fff` for `a.wcpss-btn` and navy for `a.wcpss-btn--ghost`.
- **Backend:** Node 20 + Express + TypeScript, Zod validation, `mssql` (tedious) driver, `jsonwebtoken`, `bcrypt`, `helmet`, `express-rate-limit`, `pino` logging. OpenAPI 3 spec served at `/api/docs` (Swagger UI).
- **DB access:** thin repository layer (`server/src/db/*.ts`), parameterized queries only, no ORM (keeps Azure SQL migrations explicit and reviewable).
- **Hosting:** **one** Azure App Service (Linux) serving the SPA + API. Two slots: `staging` → test DB, `production` → prod DB; each slot has its own app settings, Key Vault reference, and JWT secret.
- **Secrets:** App Service settings + Azure Key Vault references. The Student ID webhook auth value and `JWT_SECRET` never go in the DB in plaintext except where the UI needs to edit them — see §7.

### Repo layout

```
/
├─ client/                 # React SPA
│  ├─ src/
│  │  ├─ app/              # router, layout, auth context
│  │  ├─ pages/            # Submissions, Reports, WebhookLog, Settings, Approvals, Audit, Auth
│  │  ├─ components/       # WCPSS primitives + Drawer, DataTable
│  │  ├─ api/              # typed fetch client, query hooks
│  │  └─ styles/wcpss.css  # copied from docs/css
├─ server/
│  ├─ src/
│  │  ├─ routes/           # auth, submissions, schools, webhook, settings, users, reports, audit, export
│  │  ├─ services/         # intake, validation, duplicate, windows, schoolMatch, audit, replay, pdf
│  │  ├─ db/               # pool, repositories, migrations runner
│  │  ├─ middleware/       # jwt, requireRole, requireSchool, rateLimit, errorHandler
│  │  └─ openapi.ts
│  ├─ migrations/          # 001_init.sql, 002_…  (ordered, idempotent)
│  └─ scripts/             # seed:schools (from docs/data), refresh:schools (ArcGIS diff)
├─ infra/                  # bicep: App Service (+ staging slot), Azure SQL, Key Vault
├─ docs/
│  ├─ data/wcpss-schools.csv   # canonical school snapshot (202 schools)
│  ├─ plans/ · mockups/ · images/ · css/
└─ .github/workflows/      # build, test, deploy (staging/prod)
```

---

## 4. Data model (Azure SQL)

All tables: `id INT IDENTITY PK`, `created_at DATETIME2 DEFAULT SYSUTCDATETIME()`, `updated_at DATETIME2`. `rowversion` on `submissions` for optimistic concurrency.

### `schools` — canonical list, loaded from the WCPSS ArcGIS feed
| column | type | notes |
|---|---|---|
| name | NVARCHAR(200) | display name — ArcGIS `NAME`, e.g. `Broughton High School` |
| name_normalized | NVARCHAR(200) | trim / case-fold / collapse spaces / strip punctuation |
| short_name | NVARCHAR(100) | ArcGIS `NAME_SHORT`, e.g. `BROUGHTON HS` — seeded as an alias |
| school_code | NVARCHAR(20) NULL | ArcGIS `TAG` (unique for real schools; **not** unique for SCORE Academy and future sites) |
| grade_span | NVARCHAR(20) NULL | ArcGIS `GRADELEVEL`: Elementary / Middle / High / Middle/High / Elementary/Middle |
| calendar | NVARCHAR(40) NULL | ArcGIS `CALENDAR`: Traditional / Year Round / Modified / Early College / Year Round, Track 4 Only |
| is_track4 | BIT | `CALENDAR = 'Year Round, Track 4 Only'` (16 schools today); editable by admin |
| is_active | BIT | hide closed/renamed schools from dropdowns without losing history |
| source | NVARCHAR(20) | `arcgis` (seeded) / `manual` (added by an admin for a new school) |

Unique index on `name_normalized`. Loaded by `npm run seed:schools` from `docs/data/wcpss-schools.csv` (idempotent upsert by `name_normalized` or `school_code`).

**Source feed** (verified reachable 2026-12-13, HTTP 200, 234 features):
`https://services2.arcgis.com/oqISN6Dt6ax5xklN/arcgis/rest/services/wcpss_location_details_opendata_public/FeatureServer/0/query?outFields=*&where=1%3D1&f=geojson`

- **Filter for the dropdown:** `DESC_ = 'CURRENT'` **and** `GRADELEVEL ∈ {Elementary, Middle, High, Middle/High, Elementary/Middle}` ⇒ **202 schools** (124 Elementary, 39 Middle, 36 High, 3 combined, 16 Track 4). Excludes 5 Administrative sites, 3 Resource Education Centers, 5 Special, 1 PreK, 5 blank, and all 19 `FUTURE` sites.
- **Snapshot committed** at [docs/data/wcpss-schools.csv](../data/wcpss-schools.csv) (name, short_name, grade_span, calendar, is_track4, arcgis_tag) so builds and tests don't depend on the network. A `npm run refresh:schools` script re-pulls the feed and reports additions/renames for admin review — it never deletes, it deactivates (`is_active = 0`).
- **`NAME_SHORT` is seeded as an alias** (`APEX ES` → `Apex Elementary School`), which makes the fuzzy matcher's abbreviation handling mostly unnecessary but still a safety net.
- **Dropdown shows current schools only.** When a new school opens, an SSA Admin adds it manually (`POST /schools`, `source = 'manual'`) — either through the Schools admin screen or a direct `INSERT` — and it appears in the form/registration dropdowns immediately. The next `refresh:schools` matches it to the feed's official record by name and never deletes manual rows.
- **Caveats found in the feed:** `TAG` is not unique (4 SCORE Academy sites share `556`; a future Wake Early College campus shares `587`), so `school_code` is a *hint*, not a key — matching falls through to normalized name. 19 `FUTURE` sites and 5 blank-grade sites must be excluded or staff will see unbuilt schools in the dropdown.

### `school_aliases` — learned + manual variants
| column | type | notes |
|---|---|---|
| school_id | INT FK | |
| alias | NVARCHAR(200) | as seen (`Broughton High`) |
| alias_normalized | NVARCHAR(200) UNIQUE | matching key |
| source | NVARCHAR(20) | `manual` / `auto` (learned from a resolved intake) |

### `school_match_reviews` — gentle matching queue
| column | type | notes |
|---|---|---|
| raw_value | NVARCHAR(200) | what the form sent |
| normalized | NVARCHAR(200) | |
| suggested_school_id | INT NULL | best candidate |
| confidence | DECIMAL(4,3) | 0–1 |
| submission_id | INT NULL | the submission it blocked/annotated |
| status | NVARCHAR(20) | `pending` / `resolved` / `ignored` |
| resolved_school_id, resolved_by_user_id, resolved_at | | |

### `submissions`
| column | type | notes |
|---|---|---|
| public_id | NVARCHAR(32) UNIQUE | `SSA-2027-001842` |
| school_id | INT FK NULL | resolved at intake; NULL only while a low-confidence match is pending |
| school_name_raw | NVARCHAR(200) | exactly what the form sent |
| school_match_method | NVARCHAR(20) | `exact` / `alias` / `fuzzy` / `manual` / `unresolved` |
| school_year | NVARCHAR(9) | `2026-2027` |
| current_grade | NVARCHAR(10) | as submitted |
| calendar_type | NVARCHAR(30) | Traditional / Modified / Track 1–4 / Leadership |
| student_first_name, student_last_name | NVARCHAR(100) | |
| student_grade_level | NVARCHAR(10) | |
| student_id | NVARCHAR(20) | indexed |
| parent_name | NVARCHAR(200) | |
| email | NVARCHAR(256) | indexed |
| request_area | NVARCHAR(10) | `Math` / `ELA` |
| homeroom_teacher | NVARCHAR(200) | |
| student_id_verified | NVARCHAR(20) | `verified` / `invalid` / `unverified` / `error` |
| student_canvas_id | NVARCHAR(40) NULL | `canvasId` returned by the validation webhook |
| student_id_checked_at | DATETIME2 | |
| is_duplicate | BIT | set at intake |
| duplicate_of_id | INT NULL | no FK (mirrors webhook-log precedent) |
| window_status | NVARCHAR(20) | `within` / `outside` (evaluated at intake) |
| received_at | DATETIME2 | |
| source | NVARCHAR(20) | `google_form` / `manual` |
| created_by_user_id | INT NULL | manual entries |
| qualified | NVARCHAR(10) NULL | `yes` / `no` / NULL = not yet reviewed (default NULL) |
| qualified_at, qualified_by_user_id | | |
| parent_permission | NVARCHAR(10) NULL | `yes` / `no` / NULL = not yet recorded (default NULL) |
| current_placement | NVARCHAR(300) | |
| additional_information | NVARCHAR(MAX) | |
| deleted_at | DATETIME2 NULL | soft delete |

Indexes: `(school_id, received_at DESC)`, `(school_year, student_id, request_area)`, `(school_year, email)`, `(is_duplicate)`, `(window_status)`.

### `submission_comments`
`submission_id FK`, `user_id`, `body NVARCHAR(2000)`, `created_at`. Read by School Staff (own school) and SSA Staff.

### `users`
`email UNIQUE`, `password_hash`, `first_name`, `last_name`, `role` (`ssa_admin` / `ssa_staff` / `school_staff`), `school_id FK NULL` (required for school_staff), `status` (`pending_email` / `pending_approval` / `active` / `rejected` / `disabled`), `email_verified_at`, `approved_at`, `approved_by_user_id`, `failed_login_count`, `locked_until`.

### `email_verification_tokens` / `password_reset_tokens`
`user_id`, `token_hash` (store hash only), `expires_at`, `used_at`.

### `forms` (Google Forms registry)
`name`, `form_key UNIQUE` (what the Apps Script sends as `form_id`), `school_year`, `calendar_scope` (`standard` / `track4`), `status` (`published` / `unpublished`), `submission_seq`.

### `submission_windows` — one row per school year
| column | type | notes |
|---|---|---|
| school_year | NVARCHAR(9) UNIQUE | `2026-2027` |
| standard_opens, standard_closes | DATETIME2 | window A (Traditional, Modified, Leadership, Track 1–3) |
| track4_opens, track4_closes | DATETIME2 | window B (Track 4 Only schools) |
| is_active | BIT | exactly one row = the year new submissions are assigned to (filtered unique index `WHERE is_active = 1`) |
| notes | NVARCHAR(500) NULL | e.g. "Extended one week due to weather" |
| created_at, updated_at, updated_by_user_id | | |

Rows are **never overwritten or deleted** — closing a year is `is_active = 0`; a correction is an edit that is audited with before/after values. `CHECK (standard_closes > standard_opens)` and the same for Track 4. Seeded with `2026-2027` (Jan 4–22 / Jan 25–Feb 12) and `2027-2028` as a draft.

### `settings`
Key/value: `student_id_webhook_url`, `student_id_auth_header`, `student_id_auth_value` (encrypted), `student_id_timeout_ms`. (Window dates and the active year now live in `submission_windows`.)

### `webhook_events`
Adopted from webhook-log.md §4.1: `source`, `received_at`, `remote_ip`, `user_agent`, `auth_result`, `status`, `http_status`, `error_code`, `error`, `form_id` (no FK), `submission_id` (no FK), `public_id`, `payload_raw`, `payload_bytes`, `payload_hash`, `replay_of`, `replayed_by`.

### `settings`
Key/value: `student_id_webhook_url`, `student_id_auth_header`, `student_id_auth_value` (encrypted), `student_id_timeout_ms`. (Window dates and the active year now live in `submission_windows`.)

### `audit_log`
`actor_user_id NULL`, `actor_label` (for system/webhook), `action`, `entity_type`, `entity_id`, `before_json`, `after_json`, `ip`, `created_at`. Append-only (no UPDATE/DELETE grants for the app user).

**Retention:** no automatic purge of any table. Soft delete only (`submissions.deleted_at`); audit rows are never removed.

**Database naming & collation (verified 2026-12-13 against the live server).**
- Server `wcpss-sql-serverless-freetier.database.windows.net`, database **`school-ssa-data`** (hyphens kept, matching the other WCPSS databases).
- **Hyphenated names are safe here** because the app only ever uses the name in the **connection string**, never interpolated into SQL text. Rules the code must follow:
  - Migrations connect to the database directly (no `USE`), and the migration runner passes the name as a parameter when recording `schema_migrations`.
  - Any ad-hoc script that must reference it in T-SQL uses brackets: `USE [school-ssa-data]`.
  - Never build a connection string by string-concatenating user input; use the `mssql` config object.
- Collation **`SQL_Latin1_General_CP1_CI_AS`** — case-insensitive (`'Math' = 'MATH'` is true). This is why `schools.name_normalized` must be **lower-cased in code** before insert, not relying on the collation.
- `NVARCHAR` is correct for all names (emoji and accents round-trip). `JSON_VALUE`/`ISJSON` available. Filtered indexes available (needed for the single-active-year constraint). Compatibility level 170 (SQL Server 2025).
- App login `wcpss-sql-admin` is **`db_owner`** (needed for migrations) but **not `sysadmin`**. The runtime should therefore use a **separate least-privilege login** (`db_datareader`, `db_datawriter`, `EXECUTE`) and keep `db_owner` for the migration step only.

**Migration strategy:** numbered `.sql` files applied by a small runner (`npm run migrate`) that records applied names in `schema_migrations`; each file is wrapped in a transaction. Seeds (`schools.csv`) run separately and are idempotent, so the canonical list can be reloaded after WCPSS revisions.

---

## 5. API surface (all under `/api`, documented in Swagger)

| Method & path | Auth | Purpose |
|---|---|---|
| `POST /auth/register` | public | School staff self-register (school required, picked from the canonical list) |
| `POST /auth/verify-email` | public (token) | Activate email → status `pending_approval` |
| `POST /auth/login` | public | JWT access (15 min) + refresh (7 d, httpOnly cookie) |
| `POST /auth/refresh` / `POST /auth/logout` | cookie | Rotate / revoke |
| `POST /auth/forgot-password` / `POST /auth/reset-password` | public (token) | Reset |
| `GET /auth/me` | any | Current user + role + school |
| `GET /submissions` | staff | Filter: `q`, `school_year` (defaults to the active year), `school_id`, `request_area`, `calendar_type` (`traditional` / `track4`), `status`, `window_status`, `page`, `sort`. **School staff are force-scoped to their school server-side.** |
| `GET /submissions/:id` | staff (school-scoped) | Detail + comments |
| `PATCH /submissions/:id` | staff | School staff: only review fields. SSA Staff: all fields. Optimistic concurrency via `rowversion`. |
| `POST /submissions` | ssa_staff | Manual entry (runs duplicate + window + ID validation) |
| `POST /submissions/:id/comments` | staff | Add comment |
| `POST /submissions/:id/verify-student-id` | staff | Re-run validation |
| `GET /submissions/export?format=csv\|pdf` | staff (school-scoped) | CSV stream or PDF of the current filter |
| `GET /submissions/:id/export.pdf` | staff (school-scoped) | One-page record sheet (detail + review fields + comments) |
| `GET /schools` | staff | Canonical list for filters, registration, and admin screens |
| `GET /schools/match-reviews` | ssa_admin | Unresolved/low-confidence school names from intake |
| `POST /schools/match-reviews/:id/resolve` | ssa_admin | Bind raw name → school; optionally save as alias and re-point submissions |
| `POST /schools/:id/aliases` / `DELETE /schools/aliases/:id` | ssa_admin | Manage variants manually |
| `POST /schools` / `PATCH /schools/:id` | ssa_admin | Add a school manually (new school not yet in the feed) or edit name / calendar / Track 4 / active |
| `GET /users?status=pending_approval` | ssa_admin | Approvals queue |
| `POST /users/:id/approve` / `POST /users/:id/reject` | ssa_admin | Approval |
| `PATCH /users/:id` | ssa_admin | Role, school, disable |
| `GET /settings` / `PUT /settings` | ssa_admin | Student ID integration settings (URL, timeout; no auth header) |
| `POST /settings/student-id/test` | ssa_admin | Sends the sample payload and returns status, latency, and the parsed `valid` / `canvasId` |
| `GET /windows` | staff | All school years with derived status (`open` / `upcoming` / `closed`) and the active year. Drives the **Spring YYYY** selector. |
| `POST /windows` / `PATCH /windows/:id` | ssa_admin | Create next year's windows, edit dates (audited), set notes |
| `POST /windows/:id/activate` | ssa_admin | Make this year the active intake year (deactivates the previous one) |
| `GET /reports/summary` | staff | Tiles + outcome counts (school-scoped) |
| `GET /reports/by-week` | staff | Stacked bar data |
| `GET /reports/by-school` | ssa_staff | Top schools |
| `GET /webhook-events` / `GET /webhook-events/:id` | ssa_admin | Log |
| `POST /webhook-events/:id/replay` | ssa_admin | Replay a failed attempt |
| `GET /audit` | ssa_admin | Audit trail + CSV |
| `POST /webhook/google` | `X-Webhook-Secret` | Google Forms intake |
| `GET /health` | public | Liveness/readiness |

**Contract details for the intake webhook** (from webhook.md, adapted to flat fields):
```json
POST /api/webhook/google
X-Webhook-Secret: <shared secret>
{
  "form_key": "ssa-standard-2027",
  "answers": [
    { "label": "Student First Name", "item_id": "1a2b", "value": "Amara" },
    { "label": "Request Area", "item_id": "9f3c", "value": "Math" }
  ]
}
```
- Secret compared with `crypto.timingSafeEqual`; unset secret ⇒ fail closed (401).
- **Log first, decide second** (webhook-log.md §3.1): the raw payload is written to `webhook_events` before any validation, and the row is updated with the outcome. Log writes never throw into the response path.
- Label → field mapping is a fixed table for the 14 SSA fields, with `item_id` binding learned on first sight (webhook.md §"What happens when a question is retitled"). Unmapped labels are preserved in the event payload and surfaced in the log.
- Window check happens **after** the submission is stored: always accept, then set `window_status` and `is_duplicate`.
- Student ID validation is called **asynchronously** (fire-and-forget with retry) so a slow SIS never blocks Google's 30-second timeout; status starts `unverified` and updates when the call returns.

**Replay rules** (webhook-log.md §3.2): only `failed` rows are replayable; replay re-runs current form status + window + duplicate checks and creates a *new* submission; the original row is untouched; replay is audited.

---

## 6. Key business rules

1. **Windows (per school year).** Each row in `submission_windows` holds two windows. A submission is assigned `school_year` = the **active** year at intake, then evaluated on `received_at` against the window selected by its **Calendar Type** (Track 4 → window B, everything else → window A). The result is stored on the submission, so editing a year's dates never rewrites history. Derived status for display: `open` (now between opens and closes), `upcoming`, `closed`.
   - **Year rollover** is a one-click action: create the next year's row, set dates, `Activate`. No data is copied or overwritten; prior years stay queryable from the year filter on Submissions and Reports.
   - If no year is active (misconfiguration), intake still accepts the submission, assigns the latest year, and flags it `window_status = 'outside'` with an admin notice in the Webhook Log.
2. **Duplicate.** Same `student_id + school_year + request_area` ⇒ `is_duplicate = 1`, `duplicate_of_id` = earliest match. Shown as an orange row + pill. Re-submitting the *same* form twice for different subjects is **not** a duplicate.
3. **Student ID validation.** `POST` JSON `{ "studentId": "<id>" }` (no auth header; the Power Automate `sig` in the URL is the credential). `studentId` must be a **string** — a numeric value is rejected with 400 `TriggerInputSchemaMismatch`, so always `String()` it. Response `200 { "valid": "Yes" | "No", "canvasId": "<string>" }`:
   - `valid` is the string **`"Yes"` / `"No"`** — compare case-insensitively; anything else ⇒ `error`.
   - `canvasId` is a string and may be `""` when the ID is not found. The parser also tolerates `canvasId:` / `canvas_id` (defensive, from the earlier flow defect).
   - A missing `studentId` key (or an empty body) returns **502 `NoResponse`**, not a 4xx → treat as `error`, never as `invalid`. The app always sends the key, so this only bites manual testing.
   - `Yes` ⇒ `verified`; `No` ⇒ `invalid`; timeout / 5xx / `NoResponse` / malformed body ⇒ `error` (retried once); not configured ⇒ `unverified`. Never blocks intake.
   - `canvasId` is stored on the submission (`student_canvas_id`) and shown in the drawer for cross-checking.
   - Timeout is **10 s** — observed round-trips are 1.1–2.1 s; the 10 s margin covers Power Automate cold starts and the 502 retry.
   - **Status 2026-12-13:** the flow's access token (`sig=`) stopped working; awaiting a replacement URL from staff. Until then the URL is left configured but validation results are treated as `error` → `unverified`. Intake is unaffected — validation is never on the critical path, and IDs can be re-checked from the drawer once the token is restored.
   - **Planned change:** multiple endpoints (test + production), each with an active toggle, sent in parallel. See [multiple-webhooks.md](./multiple-webhooks.md); the merge rule (any Yes verifies vs. primary wins) is the open decision.
4. **School resolution — gentle matching.** The Google Form uses a dropdown, but the form's list and the app's canonical list may drift, and staff may type a variant at registration. Resolution order:
   1. **School code** if the payload carries one (strongest, exact).
   2. **Exact normalized name** (`name_normalized`).
   3. **Alias** (`school_aliases.alias_normalized`) — includes auto-learned variants.
   4. **Fuzzy** — normalized token comparison with the suffixes `school`, `elementary`, `middle`, `high`, `academy` stripped and common abbreviations expanded (`elem` → `elementary`, `ms` → `middle school`, `hs` → `high school`, `ES`/`MS`/`HS`). Score ≥ **0.92** ⇒ accept and **learn the alias automatically** (`source = auto`, audited). Score 0.75–0.92 ⇒ accept as a *suggestion*: the submission is stored with `school_id` set and `school_match_method = 'fuzzy'`, and a `school_match_reviews` row is created for an admin to confirm (confirming converts it to a permanent alias and re-points any other pending rows).
   5. **Below 0.75** ⇒ `school_id = NULL`, `school_match_method = 'unresolved'`, visible to SSA Staff with a "School not matched" pill and an inline picker in the drawer. The submission is **never rejected**.
   - `school_name_raw` is always stored, so nothing is lost. Admin can also add aliases by hand.
   - **Registration** uses the same matcher only as a safety net — the dropdown makes exact selection the normal path.
   - Worked example: `Broughton High` → strip `high` → `broughton` vs `broughton` (from `Broughton High School`) ⇒ score 1.0 ⇒ auto-aliased.
5. **Approval.** School staff cannot see data until `status = active` (email verified **and** approved). Admin cannot approve an unverified email. **No emails are sent in v1** — the login response for a pending user returns a clear status message ("Your account is awaiting administrator approval"), and the Approvals screen shows the queue.
6. **School scoping.** Enforced in the repository layer (every school-staff query includes `AND school_id = @userSchoolId`), not only in the UI. Covered by tests.
7. **Audit.** Every `PATCH`, approval, settings change, replay, manual create, alias learn, and match resolution writes an `audit_log` row with before/after JSON.
7a. **Default view = current year.** On login, Submissions and Reports open on the **active** school year, labelled by its spring (`2026-2027` → **Spring 2027**). The year control is a dropdown listing the active year first, then prior years (e.g. `Spring 2027`, `Spring 2026`) — once a second year exists it is never hidden behind a settings screen.
7b. **Calendar Type filter.** Submissions has a `Calendar Type` filter: **All calendars / Traditional / Track 4**. `Traditional` = every calendar except Track 4 (Traditional, Modified, Leadership Academy, Track 1–3); `Track 4` = the 16 Track 4 Only schools. Reports uses the same filter so charts can be split by calendar.
8. **Qualified highlighting.** `qualified = 'yes'` ⇒ pastel green row (`#e9f7ec`); `window_status = 'outside'`, `is_duplicate`, or an unresolved school ⇒ orange row. Green wins if both, with pills showing the other state.
9. **Review fields start blank.** `qualified` and `parent_permission` are **NULL until a staff member chooses**, and the drawer renders them as **dropdowns** with a blank first option (`— Select —`, then `Yes` / `No`) — never pre-selected radio buttons, which would imply a decision was made. The grid shows `Pending` for NULL. A blank value is not "No": reports count NULL as *awaiting review*, and the audit trail records `NULL → Yes/No` as the first real change.
10. **Export.** CSV = current filter, Excel-compatible (UTF-8 BOM, quoted, ISO dates). PDF = same filter as a landscape table, plus a per-submission record sheet (detail, review fields, comment timeline) rendered server-side with the WCPSS print styles.

---

## 7. Security & privacy

- JWT: HS256 with a 256-bit secret from Key Vault; refresh tokens rotated, stored hashed, httpOnly + Secure + SameSite=Strict.
- Passwords: bcrypt (cost 12), min 12 chars, lockout after 5 failures for 15 min.
- Rate limits: login 10/15 min/IP; webhook 60/min/IP; general API 300/min/user.
- `helmet`, strict CORS (app origin only), JSON body limit 256 KB, request IDs in logs.
- PII: no PII in logs (log `public_id`, not names); audit stores before/after (needed) — access limited to `ssa_admin`.
- SQL: parameterized queries only; app DB user has no DDL rights; audit table append-only.
- Webhook secret and Student ID auth value stored encrypted (AES-256-GCM with a Key Vault-held data key) if edited in the UI.
- **No outbound email in v1** ⇒ no email provider, no SMTP credentials, no email-deliverability surface. Email verification and password reset links are displayed to the requesting user by the admin (or generated in Settings) until email is added post-v1.

---

## 8. Phased delivery

Each phase ends with something demoable.

| Phase | Deliverable | Key work | Est. |
|---|---|---|---|
| **0 — Foundations** | Repo, CI, Azure dev env | Vite+Express scaffold, `wcpss.css` integration, Bicep (App Service + staging slot + Azure SQL + Key Vault), migrations + seed runner, `/health`, Swagger shell, GitHub Actions build/test, **deploy workflow to the `staging` slot** | 3 d |
| **1 — Schema & auth** | Login, register, approval | Tables 001–002, **`submission_windows` + year rollover API**, schools seed from the ArcGIS snapshot (`docs/data/wcpss-schools.csv`), JWT + refresh, email verify, password reset, approvals API + screen, audit middleware | 6 d |
| **2 — Intake** | Google Forms end-to-end | `POST /webhook/google`, log-first webhook_events, **school matcher + review queue**, duplicate + window by calendar type, async ID validation, Apps Script template, Settings integration fields | 6 d |
| **3 — Submissions UI** | Grid, drawer, manual add | DataTable + filters + paging, drawer with review fields, comments, optimistic concurrency, school scoping, Add Submission, inline school picker for unresolved rows | 6 d |
| **4 — Webhook Log & Replay** | Admin observability | Log list + drawer + raw payload, failed banner, replay service + audit | 3 d |
| **5 — Reports** | Recharts dashboards | Summary/by-week/by-school endpoints, KPI tiles, stacked bar, donut, top-schools list | 3 d |
| **6 — Export & Audit UI** | CSV + PDF + audit screen | Streaming CSV, PDF grid + record sheet, audit list + filters + export | 3 d |
| **7 — Hardening & launch** | Production | Load test (test 10k rows in grid), accessibility pass, pen-test checklist, App Insights alerts, runbook, UAT with SSA staff, slot swap cutover | 4 d |

**Total ≈ 34 dev-days.**

### Milestones
- **M1 (end Phase 2):** a real Google Form submission lands in the DB with window/duplicate flags.
- **M2 (end Phase 3):** school staff can log in, see their school, and update a record.
- **M3 (end Phase 5):** staff dashboards live.
- **M4 (end Phase 7):** production cutover before **Jan 4, 2027**.

---

## 9. Testing

- **Unit:** window evaluation (by calendar type, per year, including rollover and "no active year"), duplicate detection, school normalization + fuzzy matcher (fixture table of real variants incl. `Broughton High` → `Broughton High School`), label→field mapping, replay guards, CSV/PDF escaping.
- **Integration (Vitest + supertest against a disposable Azure SQL DB or SQL Server container):** auth flows, school scoping (school staff cannot read another school's row), webhook happy/failure paths, low-confidence match → review queue → resolve re-points rows, replay.
- **E2E (Playwright):** login → grid → drawer → save → audit row; approval flow; replay flow; export downloads.
- **Contract:** OpenAPI lint; webhook payload fixtures from the real Apps Script.

---

## 10. Google Apps Script (deliverable in Phase 2)

Written and ready: [`docs/scripts/ssa-google-form-webhook.gs`](../scripts/ssa-google-form-webhook.gs)
with setup notes in [`docs/scripts/README.md`](../scripts/README.md). It maps the live
2027 form's questions (including the elementary/middle branches) to the API's flat field
names, sends Google's `item_id` so retitles do not break the mapping, and reads its URL,
secret, and form key from Script properties.

The form's school dropdowns were built from a shorter list than `docs/data/wcpss-schools.csv`
(114 elementary vs 124; 41 middle vs 39), so values differ mostly by a trailing "School".
The school matcher in §6.4 handles this; regenerating the dropdowns from the CSV removes it.

---

## 11. Future (post-v1)

- Entra ID SSO for staff (replace password login; keep approval gate via group/claim).
- Email notifications (verification, approval, password reset, new-submission digest).
- In-app parent submission page (reusing the intake service).
- Per-school dashboards for principals.
- Track 4 window auto-detection from the school record instead of the form.

---

## 12. Before Phase 0 — prerequisites checklist

Things only the product owner can supply; each blocks a specific phase.

| # | Item | Needed by | Notes |
|---|---|---|---|
| 1 | **Google Form → Apps Script deployment** | Phase 2 | The Apps Script must be deployed as a web app / trigger on the real forms; we need the form question titles (or the form itself) to lock the label → field mapping. |
| 2 | **A known-good Student ID** | Phase 2 | Every ID tested so far returns `valid: "No"`. One ID that should return `"Yes"` proves the happy path and the `canvasId` value. |
| 3 | **Replacement Student ID webhook URL** | Phase 2 | Current `sig=` token is expired. Until then validation stays disabled (`unverified`). |
| 4 | **GitHub Actions → Azure deploy credential** | Phase 0 | OIDC federated credential on an Entra app (preferred) or a publish profile secret. Needed for the `staging` slot deploy workflow. |
| 5 | **Azure SQL firewall rule** | Phase 0 | Allow the App Service outbound IPs (and the developer IP for local work). |
| 6 | **Distinct `BOOTSTRAP_ADMIN_*` per slot** | Phase 0 | The template's bootstrap credentials are public; set different values in `staging` and `production`. |
| 7 | **Key Vault** | Phase 0 | Holds `SQL_PASSWORD`, `JWT_SECRET`, `SECRETS_ENCRYPTION_KEY`, `GOOGLE_FORMS_WEBHOOK_SECRET`, `STUDENT_ID_WEBHOOK_URL`. |
| 8 | **Least-privilege SQL login** | Phase 1 | `db_datareader` / `db_datawriter` / `EXECUTE` for the runtime; `db_owner` only for migrations. |
| 9 | **District records / privacy sign-off** | Phase 7 | Student PII in Azure; confirm data-residency and retention with district IT before go-live. |
| 10 | **Custom domain + TLS** | Phase 7 | If the app should live on a `wcpss.net` subdomain rather than `*.azurewebsites.net`. |

## 13. Risks

| Risk | Mitigation |
|---|---|
| Form list and app list drift (`Broughton High` vs `Broughton High School`) | Dropdown on the form + code/normalized/alias/fuzzy matching, auto-learned aliases, review queue for 0.75–0.92, inline picker for unresolved; raw value always stored |
| ArcGIS feed contains non-school and unbuilt sites | Seed filter `DESC_ = CURRENT` + school grade levels; `refresh:schools` reports diffs and deactivates rather than deletes |
| `TAG` is not unique in the feed (SCORE Academy, future campuses) | Treat `school_code` as a hint; fall through to normalized name |
| Google Apps Script retries create duplicates | `payload_hash` in `webhook_events`; duplicate rule catches the rest |
| SIS validation endpoint slow/absent | Async, timeout, status `unverified`/`error`, manual re-run |
| Staff can't get approved in time for the window | Approvals queue + "approve all for same school"; SSA staff can always see everything; status message on login (no email in v1) |
| Azure SQL cost in test | Basic/S0 tier for test, scale prod at window open |
| Year rollover forgotten in January | Windows list shows the active year and an "Upcoming year has no dates" warning; activating a year is audited; intake flags submissions when no year is active |
| PII exposure | Role scoping in data layer, no PII in logs, append-only audit |
