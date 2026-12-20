# Needs Review — Mark as Reviewed

**Status:** Proposed (2026-12-17)
**Area:** Submissions grid, submission drawer, Reports
**Builds on:** [implementation-plan.md](./implementation-plan.md), `server/src/routes/submissions.ts`,
`client/src/components/SubmissionDrawer.tsx`, `client/src/components/SubmissionBadges.tsx`

---

## 1. What was asked

> "I need a plan to mark those that 'Needs Review' as 'reviewed' so they stop showing up in the
> badge count. For example, once staff reviews it, it can still be 'outside window' but they
> would effectively mark it as 'read' (or looked at)."

> "Anyone can mark an item as reviewed, especially if staff are looking at their own school
> records. We can remove the PDF button in the detail view and put a 'Reviewed/Not Reviewed'
> button that toggles between the two states."

> SQL changes are applied **manually** for now — no migration step in the build/deploy pipeline.

---

## 2. How "Needs Review" works today

- The **Needs Review** tile on the Submissions grid shows `summary.flagged`, computed in
  `server/src/routes/submissions.ts` as `window_status = 'outside' OR school_id IS NULL`.
  The grid's **Flagged** filter also includes `is_duplicate = 1`.
- It is a **derived state** — there is no "reviewed" flag on `dbo.submissions`. A record stays
  flagged for as long as it is outside-window or unmatched, even after staff have looked at it.
- The Reports page has its own `flagged` count using the same rule.

The goal is an explicit **reviewed acknowledgment** per submission, subtracted from the two
counts while leaving the underlying status (outside window, unmatched school, duplicate) intact.

---

## 3. Data model

New migration `server/migrations/018_submission_reviewed.sql`, applied **manually**:

```sql
-- 018_submission_reviewed.sql
-- "Reviewed" acknowledgment for flagged submissions. NULL means "not yet reviewed".
-- window_status, school_id and is_duplicate are not changed: a reviewed record can
-- still be "Outside window", it just stops counting toward "Needs Review".

ALTER TABLE dbo.submissions
  ADD reviewed_at         DATETIME2(3) NULL,
      reviewed_by_user_id INT          NULL CONSTRAINT FK_submissions_reviewed_by REFERENCES dbo.users (id);
```

| Column | Type | Meaning |
|---|---|---|
| `reviewed_at` | `DATETIME2(3) NULL` | When someone marked it reviewed; NULL = not reviewed |
| `reviewed_by_user_id` | `INT NULL` FK → `dbo.users` | Who marked it |

- NULL = "not reviewed", consistent with `qualified` / `parent_permission`.
- `window_status`, `school_id`, `is_duplicate` are **not changed**.
- Clear `reviewed_at` when the flag reason changes (e.g. school match fixed, or `received_at`
  edited back within window) so an old acknowledgment does not carry over to a different state.

**Deployment note:** the migration is applied by hand (`npm run migrate`) when DB access is
available. The code must **degrade gracefully** if the column does not exist yet — the summary
query and `toApi` should treat a missing `reviewed_at` as "not reviewed" rather than failing the
Submissions page. (The migration runner already records applied files in `dbo.schema_migrations`.)

---

## 4. API

- **PATCH `/api/submissions/:id`** (`server/src/routes/submissions.ts`): accept `reviewed: boolean`
  → set `reviewed_at = SYSUTCDATETIME()` / `reviewed_by_user_id = @actor`, or NULL when false.
  Add `reviewedAt` / `reviewedBy` to `toApi`, and to the audit `before`/`after`.
- **Anyone who can see the record can toggle it** — no role restriction beyond the existing
  access rules: SSA staff/admin on any record, school staff on their own school's records
  (the existing `assertScope` already enforces this).
- **Summary** (`GET /api/submissions/summary` and the Reports summary): exclude reviewed rows
  from the flagged count:

  ```sql
  SUM(CASE WHEN (window_status = 'outside' OR school_id IS NULL) AND reviewed_at IS NULL THEN 1 ELSE 0 END)
  ```

  This is what drops the tile/badge count.
- **Grid filter**: keep "Flagged" showing all flagged rows; the tile click filters to
  **flagged and not reviewed** so the number matches the rows. Optionally add an "Unreviewed"
  facet.

---

## 5. UI

- **Drawer footer** (`client/src/components/SubmissionDrawer.tsx`, the `drawer__foot` block):
  **remove the PDF button** and replace it with a **Reviewed / Not Reviewed** toggle button.
  - When not reviewed: button reads **"Mark as reviewed"** (outline style).
  - When reviewed: button reads **"Reviewed"** (filled/active); clicking toggles back to
    **"Not Reviewed"**.
  - Toggling saves immediately via the existing update mutation (no need to press Save changes),
    and shows who/when it was marked (tooltip or a small line under the button).
  - Keep **Cancel** and **Save changes** as-is.
- **Status pill / row tone** (`client/src/components/SubmissionBadges.tsx`): a reviewed flagged
  row keeps the "Outside window" pill but uses a muted row tone instead of `row-flagged`, so it
  reads as "outside window, reviewed".
- **Submissions tile** (`client/src/pages/SubmissionsPage.tsx`): "Needs Review" shows only
  unreviewed flagged rows; optionally show "X reviewed" in the sub-label.
- **Reports tile**: same exclusion so both screens agree.

---

## 6. Edge cases

1. **Re-flagging** — clear `reviewed_at` when the flag reason changes; keep it when the same
   flag persists.
2. **Duplicates** — the grid filter includes duplicates but the summary tile does not; align
   both to the same definition while touching this.
3. **Audit** — record `submission.reviewed` / `submission.unreviewed` entries so the Audit Trail
   shows who acknowledged what.

---

## 7. Scope

- 1 migration (applied manually), ~1 route + 2 summary queries, drawer footer button swap
  (remove PDF, add toggle), pill/row-tone tweak, tile filter, plus tests for the summary
  exclusion and the review toggle.
- No change to how `window_status` or school matching is computed — purely an acknowledgment
  layered on top.
- No migration step in the build or deploy pipeline (SQL applied manually for now).
