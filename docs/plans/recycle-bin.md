# Recycle Bin for Submissions

**Status:** Proposed (2026-12-17)
**Area:** Submissions grid, submission drawer, left-hand menu (SSA Staff/Admin only)
**Builds on:** [implementation-plan.md](./implementation-plan.md), `server/src/routes/submissions.ts`,
`client/src/pages/SubmissionsPage.tsx`, `client/src/components/SubmissionDrawer.tsx`

---

## 1. What was asked

> "I need another plan for a 'Recycle Bin' for submissions. I want to allow school staff to
> 'delete' a submission if it's a duplicate or other reason — with 'Are you sure?' confirmation.
> However, I want SSA Staff and Admins to be able to get the record back if we need to. Maybe
> there is a hidden active/inactive column. The Recycle Bin can display at the bottom of the
> left-hand menu for SSA Staff and Admins only. There can be a 'permanently delete' option but
> only for SSA Staff and Admins to perform."

---

## 2. What already exists

The schema already has a **soft-delete column**: `dbo.submissions.deleted_at DATETIME2(3) NULL`
(see `003_submissions.sql`). Every read already filters it out:

- `loadSubmission` (`GET /api/submissions/:id`) — `AND s.deleted_at IS NULL`
- list / summary / export queries — `s.deleted_at IS NULL`
- duplicate detection — `deleted_at IS NULL`
- public stats and reports — `deleted_at IS NULL`
- pinned submissions — `s.deleted_at IS NULL`

So the "hidden active/inactive column" the ask mentions **is `deleted_at`** — it exists and is
already respected by every query. What is missing is:

- any route that sets or clears `deleted_at` (there is no `DELETE` route today),
- a way to list deleted rows (the Recycle Bin),
- restore and permanent-delete endpoints,
- the Recycle Bin screen and the delete/restore buttons in the UI.

This plan builds on `deleted_at` rather than adding a new column.

---

## 3. Data model

**No new table needed.** Use the existing `deleted_at` column, plus two small columns to record
who deleted the record and why (useful for the Recycle Bin and the Audit Trail):

```sql
-- 018_submission_recycle_bin.sql  (applied manually, like the other migrations)
ALTER TABLE dbo.submissions
  ADD deleted_by_user_id INT           NULL CONSTRAINT FK_submissions_deleted_by REFERENCES dbo.users (id),
      delete_reason      NVARCHAR(300) NULL;
```

| Column | Meaning |
|---|---|
| `deleted_at` | Existing. Non-NULL = in the Recycle Bin; NULL = live |
| `deleted_by_user_id` | Who moved it to the Recycle Bin (NULL for system/unknown) |
| `delete_reason` | Optional free-text reason ("Duplicate", "Entered in error", …) |

- **Restore** = set `deleted_at`, `deleted_by_user_id`, `delete_reason` back to NULL.
- **Permanent delete** = `DELETE FROM dbo.submissions WHERE id = @id` (see §5 for the child rows).
- The existing partial indexes (`WHERE deleted_at IS NULL`) keep live queries fast; deleted rows
  are only read by the Recycle Bin query, which can use a new index:
  `CREATE INDEX IX_submissions_deleted ON dbo.submissions (deleted_at DESC) WHERE deleted_at IS NOT NULL;`

**Deployment note:** as with the other migrations, this SQL is applied **manually** for now —
no migration step in the build/deploy pipeline. The code should degrade gracefully if the new
columns do not exist yet (the delete/restore routes can still work using `deleted_at` alone; the
reason/actor are simply not recorded until the migration runs).

---

## 4. API

All routes live in `server/src/routes/submissions.ts` under the existing `requireAuth` guard.

### 4.1 Soft delete — `DELETE /api/submissions/:id`

- **Who:** any signed-in user who can see the record — SSA staff/admin on any record, school
  staff on their own school's records (reuse `assertScope`). This matches "allow school staff
  to delete a submission".
- **Body (optional):** `{ reason?: string }` (max 300 chars).
- **Effect:** `UPDATE dbo.submissions SET deleted_at = SYSUTCDATETIME(), deleted_by_user_id = @actor, delete_reason = @reason WHERE id = @id AND deleted_at IS NULL`.
- **Idempotent:** deleting an already-deleted record is a 404 (it is no longer live) or a no-op —
  pick one; I'd return `204` and leave the original `deleted_at` untouched.
- **Audit:** `submission.deleted` with the reason in `after`.
- **Activity:** append a system event to the submission's timeline ("Moved to Recycle Bin by …").

### 4.2 Recycle Bin list — `GET /api/submissions/recycle-bin`

- **Who:** `ssa_admin`, `ssa_staff` only (`requireRole("ssa_admin", "ssa_staff")`).
- **Query:** same filters as the live grid (school year, school, search, page) but
  `WHERE deleted_at IS NOT NULL`, ordered by `deleted_at DESC`.
- **Returns:** the deleted submissions (the same `toApi` shape plus `deletedAt`, `deletedBy`,
  `deleteReason`) and a total count. School staff get **403** — the Recycle Bin is SSA-only.

### 4.3 Restore — `POST /api/submissions/:id/restore`

- **Who:** `ssa_admin`, `ssa_staff` only.
- **Effect:** clear `deleted_at`, `deleted_by_user_id`, `delete_reason`.
- **Audit:** `submission.restored`.
- **Activity:** append "Restored from Recycle Bin by …".
- Returns the restored submission.

### 4.4 Permanent delete — `DELETE /api/submissions/:id/permanent`

- **Who:** `ssa_admin`, `ssa_staff` only.
- **Precondition:** the record must already be in the Recycle Bin (`deleted_at IS NOT NULL`);
  a live record must be soft-deleted first. (Prevents an accidental hard delete from the live grid.)
- **Effect:** `DELETE FROM dbo.submissions WHERE id = @id`. See §5 for child rows.
- **Audit:** `submission.purged` — record the `public_id`, student name/school, and reason before
  the row is gone, since the audit log is the only remaining trace.
- Returns `204`.

### 4.5 Summary / counts

- The live summary already excludes `deleted_at IS NOT NULL`, so deleted rows disappear from the
  Submissions tiles and Reports automatically.
- Add a `deleted` count to the summary (or a separate Recycle Bin count endpoint) so the sidebar
  can show a badge on the Recycle Bin item.

---

## 5. Child rows on permanent delete

Permanent delete must handle the tables that reference `dbo.submissions`:

| Table | FK | Handling |
|---|---|---|
| `dbo.submission_comments` | `FK_comments_submission` (no cascade) | Delete the rows first, then the submission |
| `dbo.student_id_checks` | `FK_sic_submission` (no cascade) | Delete the rows first |
| `dbo.notifications` | `ON DELETE CASCADE` | Cascades automatically |
| `dbo.webhook_events` | no FK (log) | Leave as-is — the webhook log is an append-only record |
| `dbo.audit_log` | no FK | Leave as-is — the audit trail is append-only |

So the permanent-delete route runs in a transaction: delete comments and student-id checks for
the submission, then delete the submission itself. (Or add `ON DELETE CASCADE` to those two FKs
in the migration — a transaction in the route is simpler and avoids altering existing
constraints.)

---

## 6. UI

### 6.1 Left-hand menu

- Add a **Recycle Bin** item at the **bottom** of the sidebar, for `SSA_ROLES` only
  (`ssa_admin`, `ssa_staff`) — in `client/src/app/AppShell.tsx` `NAV`, after "Audit Trail" /
  "Build Plan". Icon: `Trash2` (lucide). Route: `/recycle-bin`.
- Optional: a count badge on the item (like the Pinned count) showing how many records are in
  the bin.

### 6.2 Delete from the live grid / drawer

- **Drawer** (`SubmissionDrawer.tsx`): a **Delete** button (danger style) in the footer or
  header actions. Clicking opens an **"Are you sure?"** confirmation dialog explaining the record
  moves to the Recycle Bin and can be restored by SSA staff. Optional reason field.
- **Grid** (`SubmissionsPage.tsx`): optionally a per-row delete action (or via the drawer only —
  the drawer is the simplest first cut).
- On confirm: call `DELETE /api/submissions/:id`, close the drawer, show a success notice
  ("Moved to Recycle Bin"), and refresh the list/summary.
- **School staff** see the Delete button on their own school's records; they do **not** see the
  Recycle Bin menu item.

### 6.3 Recycle Bin page (`/recycle-bin`)

- A table of deleted submissions (same columns as the grid, plus **Deleted** date, **Deleted by**,
  and **Reason**), with search / school-year filter.
- Per-row actions: **Restore** and **Permanently delete**.
  - Restore → `POST /:id/restore`, row leaves the bin and returns to the live grid.
  - Permanently delete → a second **"Are you sure?"** confirmation ("This cannot be undone"),
    then `DELETE /:id/permanent`, row is removed.
- Empty state: "The Recycle Bin is empty."
- Route guarded so school staff get the existing Forbidden screen (same pattern as
  `RequireSsa`).

### 6.4 Related screens

- **Pinned**: a pinned submission that is deleted should drop out of the Pinned list (the query
  already filters `deleted_at IS NULL`); restoring it makes it visible again.
- **Notifications**: a notification linking to a deleted submission should still open (the
  drawer can show "This submission is in the Recycle Bin" for SSA staff, or a not-found message
  for school staff). Decide whether the link is disabled or shows a notice.
- **Reports / stats**: already exclude deleted rows — no change.

---

## 7. Edge cases

1. **Duplicate detection** — a deleted submission no longer counts as a duplicate (`deleted_at
   IS NULL` in `findDuplicate`), so a new submission for the same student/area is not flagged as
   a duplicate of a binned record. Restoring the binned record may then make both live; that is
   acceptable and visible in the grid.
2. **School staff and restore** — school staff cannot see or restore from the Recycle Bin; only
   SSA staff/admin can. A school staff member who deletes a record cannot undo it themselves.
3. **Permanent delete is irreversible** — guard with the confirmation dialog and the
   "must be in the Recycle Bin first" precondition; record the audit entry before deleting.
4. **Audit trail** — every action (`submission.deleted`, `submission.restored`,
   `submission.purged`) is recorded so there is a trace even after a permanent delete.
5. **Concurrency** — use the existing `rowVersion` check on restore/permanent delete where
   practical, or at least scope the `UPDATE`/`DELETE` by `id` and current `deleted_at` state.

---

## 8. Scope

- 1 migration (manual): `deleted_by_user_id`, `delete_reason`, and a partial index on
  `deleted_at IS NOT NULL`. No new table.
- Server: `DELETE /:id` (soft delete), `GET /recycle-bin`, `POST /:id/restore`,
  `DELETE /:id/permanent`, plus a deleted count, audit entries, and activity events.
- Client: Delete button + "Are you sure?" dialog in the drawer, Recycle Bin page and route,
  sidebar item (SSA only), restore/permanent-delete actions, and a count badge.
- Tests: soft delete hides the record from list/summary/duplicates, restore brings it back,
  permanent delete removes child rows, school staff are blocked from the Recycle Bin.
