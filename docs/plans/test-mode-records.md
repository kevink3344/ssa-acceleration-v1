# Test Records — Hiding Test Data in Production

**Status:** Implemented (2026-12-24)
**Area:** Submissions (all read paths), Reports, Stats, School matching, Attachments, Recycle bin
**Builds on:** [implementation-plan.md](./implementation-plan.md), [needs-review.md](./needs-review.md),
[recycle-bin.md](./recycle-bin.md), [attachments.md](./attachments.md)

---

## 1. What was asked

> "I need a plan for Removing (or Hiding) current (and some future records) in the system since
> these are used for testing. They shouldn't be seen by staff once the application is live on
> 1/1/27. However, administrators can still view them. I thought about adding a 'mode' database
> column and all current records would be labeled as 'test', however, in production there would
> be no mode (so assumed production). Give me a plan at /docs/plans for me to review."

The goal: existing test/demo submissions (and any new ones created during testing) are invisible
to **SSA staff and school staff** once the app goes live, but **SSA admins** can still see them.
Production records have no label and are treated as real.

---

## 2. How records are read today

Every submission read path filters on `deleted_at IS NULL` — that is the existing "hidden from
everyone except the Recycle Bin" mechanism. There is no other visibility dimension.

| Path | File | Current filter |
| --- | --- | --- |
| List (`GET /api/submissions`) | `server/src/routes/submissions.ts` | `s.deleted_at IS NULL` |
| Summary counts + sparklines | `server/src/routes/submissions.ts` | `deleted_at IS NULL` |
| CSV export | `server/src/routes/submissions.ts` (`exportWhere`) | `s.deleted_at IS NULL` |
| PDF export | `server/src/routes/submissions.ts` | `s.deleted_at IS NULL` |
| Years list | `server/src/routes/submissions.ts` | `deleted_at IS NULL` |
| Recycle bin | `server/src/routes/submissions.ts` | `deleted_at IS NOT NULL` (SSA only) |
| Pinned submissions | `server/src/services/pinned-submissions.ts` | `s.deleted_at IS NULL` |
| Reports | `server/src/routes/reports.ts` | `s.deleted_at IS NULL` |
| Public stats | `server/src/routes/stats.ts` | `deleted_at IS NULL` |
| School matching | `server/src/routes/school-match.ts` | `deleted_at IS NULL` |
| Duplicate detection | `server/src/services/duplicates.ts` | `deleted_at IS NULL` |
| Attachments | `server/src/db/attachments.ts` | `deleted_at IS NULL` |
| Intake insert | `server/src/services/intake.ts` | — (writes the row) |

School scoping is enforced server-side in the list/summary/export handlers
(`if (auth.role === "school_staff") where.push("s.school_id = @scopeSchool")`), so the same
pattern can carry the test filter.

---

## 3. Proposed data model

Add one nullable column to `dbo.submissions`:

```sql
ALTER TABLE dbo.submissions
  ADD record_mode NVARCHAR(10) NULL
      CONSTRAINT DF_submissions_mode DEFAULT 'production'
      CONSTRAINT CK_submissions_mode CHECK (record_mode IN ('production', 'test'));
```

- **`NULL` or `'production'` = real record** (the default for every new row).
- **`'test'` = test/demo record**, hidden from staff, visible to SSA admins.

Why not a single "mode" value with no production value? Because the ask is "in production there
would be no mode (so assumed production)". A nullable column with a default of `'production'`
gives exactly that: production rows carry no meaningful value, and only test rows are marked.
The CHECK constraint keeps the values honest.

**Migration:** `server/migrations/026_submission_record_mode.sql`, applied **manually** like the
others (`npm run migrate` targets dev; prod is applied by hand). Because the API must degrade
gracefully when the column is missing (the pattern used by `019`/`021`), every new filter is
wrapped in the existing `isMissingColumnError` fallback — a missing column reads as
"no test records exist", so nothing breaks before the migration lands.

**Backfill:** one-time, after the migration:

```sql
UPDATE dbo.submissions
SET record_mode = 'test'
WHERE record_mode IS NULL AND <cutoff>;
```

The cutoff needs a decision (see §7). The simplest safe rule: mark everything created before
**2027-01-01** as `'test'`, since the app goes live that day. That is a single `UPDATE` and
covers all current records. Future test records are marked explicitly at creation (§4).

**Index:** `CREATE INDEX IX_submissions_mode ON dbo.submissions (record_mode) WHERE deleted_at IS NULL;`
— small, and keeps the new predicate cheap.

---

## 4. How new test records get marked

Three sources create submissions:

1. **Google Form webhook** (`server/src/routes/webhook.ts` → `intake.ts`) — production intake.
2. **Manual add** (`POST /api/submissions`, `AddSubmissionPage`).
3. **Demo seed** (`server/src/db/seed-demo.ts`).

Options for marking:

- **A. Explicit flag at creation.** `intake.ts` writes `record_mode = 'production'` by default;
  a request-level flag (e.g. `?mode=test` on the manual-add route, or an env
  `SUBMISSION_MODE=test` for a staging/demo environment) writes `'test'`. The webhook always
  writes `'production'` unless the environment is explicitly a test environment.
- **B. Environment switch.** `APP_ENV=test` makes every new record `'test'`; production runs
  with `APP_ENV=production`. Simple, but a mis-set env would mark real records as test.
- **C. Both.** Environment default for the webhook/demo seed, explicit flag for manual add.

**Recommendation: C.** The webhook and demo seed follow the environment; the manual-add form
gets a "Mark as test record" checkbox visible only to SSA admins (and only when the column
exists). This keeps the common path zero-effort and gives admins a way to create test data in
production without touching env vars.

`seed-demo.ts` should always write `'test'` — demo data is never real.

---

## 5. How visibility works

A single helper decides the predicate, so the rule lives in one place:

```ts
// server/src/services/record-mode.ts
export function recordModeFilter(auth: { role: string }, alias = "s"): string | null {
  return auth.role === "ssa_admin" ? null : `${alias}.record_mode IS NULL OR ${alias}.record_mode = 'production'`;
}
```

- **SSA admin:** no filter — sees test records alongside real ones (with a "Test" badge in the
  grid and drawer so they are distinguishable).
- **SSA staff and school staff:** the filter is added to every read path in §2.
- **Public stats** (`/api/stats`) and **school matching** are unauthenticated/background paths;
  they always exclude test records, regardless of role.

Each read path appends the predicate the same way it appends the school scope, and wraps the
query in the `isMissingColumnError` fallback so the app still works before the migration.

**Writes:** a test record is still editable by an admin (it is a normal row). Staff cannot see
it, so they cannot edit it — no extra write-side rule is needed beyond the read filter.

**Recycle bin:** the bin is SSA-only and already shows deleted rows. Test rows that are deleted
should appear there with the same "Test" badge; the bin query gets the same admin-only
treatment.

**Attachments:** attachments hang off `submission_id`; filtering the submission hides them
automatically. The attachment list query does not need its own mode filter as long as it is
only reached through a submission the caller can already see.

---

## 6. UI changes

- **Submissions grid:** a small "Test" pill on rows where `record_mode = 'test'` (admin view
  only). No new filter is required for staff — they simply never receive the rows.
- **Admin filter:** an optional "Show test records" toggle for SSA admins (default on) so they
  can hide them too when working on real data.
- **Drawer:** the same "Test" pill in the header.
- **Manual add form:** "Mark as test record" checkbox for SSA admins.
- **Reports / dashboard tiles:** counts follow the same filter, so staff see production numbers
  only; admins see the combined numbers unless they toggle test records off.

---

## 7. Decisions (answered 2026-12-24)

1. **Backfill cutoff.** Everything created before **2027-01-01** is marked `'test'`.
2. **Who counts as "administrator"?** **SSA admin only** (`ssa_admin`).
3. **Environment switch.** **Manual is fine** — the admin-only checkbox on Add Submission is the
   way to mark new test records; no env switch.
4. **Reports for admins.** Test records are **excluded** from reports (for everyone, including
   admins).
5. **Permanent cleanup.** **Hiding is enough** for now — no delete job.

Implementation notes:

- Migration `server/migrations/026_submission_record_mode.sql` (applied to dev and prod; dev
  backfilled 35 rows, prod 36).
- `server/src/services/record-mode.ts` — `recordModeFilter` / `canSeeTestRecords` /
  `isTestRecord`.
- Read paths updated: list, summary + sparklines, CSV/PDF export, years, recycle bin, recycle-bin
  attachments, reports, public stats, school matching, duplicate detection, pinned submissions.
  Direct access by id (`GET /:id`, attachments, delete, restore, purge) returns 404 to non-admins.
- Public `/api/stats` never counts test records, so the sign-in card reads "0 submissions" even
  for an SSA admin.
- Admin UI: "Test" pill in the grid and drawer, "Show test records" toggle, "Mark as test record"
  checkbox on Add Submission. `seed-demo.ts` always writes `'test'`.
- **Settings → Test Mode** (collapsible card): an admin switch stored in `dbo.settings`
  (`test_mode`). While on, every new manual submission is marked `'test'` (the Add Submission
  checkbox can override it per record); existing records are not changed. Audited as
  `settings.test_mode_updated`.

---

## 8. Rollout

1. Ship the migration + helper + read-path filters behind the graceful-degradation fallback
   (safe to deploy before the migration).
2. Apply `026_submission_record_mode.sql` to dev, then prod.
3. Run the backfill `UPDATE` (cutoff from §7).
4. Verify: staff account sees no test rows in grid/summary/export/reports; admin account sees
   them with the "Test" pill.
5. Add the manual-add checkbox and the admin toggle.

---

## 9. Tests

- `recordModeFilter` unit tests: admin → no filter; staff → production-only predicate.
- Route tests (mocked `query`, matching the existing style): list, summary, export, reports,
  stats, duplicate detection all include the predicate for non-admins and omit it for admins.
- Graceful degradation: when the column is missing, the query still runs and returns
  production-only results.
- Intake: default writes `'production'`; `mode=test` / test environment writes `'test'`.
