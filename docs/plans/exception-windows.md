# Exception Windows (Transfer / Special-Exception Intake)

**Status:** Proposed (2026-12-18)
**Area:** Settings → Submission windows, intake window evaluation, Submissions grid & drawer
**Builds on:** [implementation-plan.md](./implementation-plan.md), [needs-review.md](./needs-review.md),
`server/src/services/windows.ts`, `server/src/routes/windows.ts`, `server/src/services/intake.ts`,
`server/src/services/submission-edit.ts`, `client/src/pages/SettingsPage.tsx`,
`client/src/components/SubmissionBadges.tsx`

---

## 1. What was asked

> "I need a new plan for an additional Submission window. When students transfer, they have a
> special exception window that staff can add. Also, a similar for that they will set up. What
> would a plan be for this?"

Two related needs:

1. **Transfer / special-exception window.** Normally a request is only "within window" during
   the Spring standard or Track 4 dates. When a student transfers into a school mid-year (or
   another documented exception applies), staff need to accept and mark that request as
   in-window even though it arrived outside the normal dates.
2. **Staff-set "similar" windows.** Staff can create their own named exception windows (e.g.
   "Transfer exception — Spring 2027", "Hardship exception") with their own open/close dates.

The existing model has **one row per school year** with fixed standard + Track 4 dates and a
single active year. Exception windows are a different shape: several per year, created and
closed by staff.

**Decisions (confirmed):**

- Exception windows apply to **every school** — no per-school scoping.
- **SSA staff and SSA admins** create/manage them (same as yearly windows).
- The UI label is **"Exception window"**.
- **No** per-submission "accept outside window" override — named exception windows are the
  only mechanism.
- **School staff also see** the exception name on their school's submissions (not just SSA
  staff).

---

## 2. How windows work today

- **`dbo.submission_windows`** (`002_auth_windows.sql`): one row per `school_year` with
  `standard_opens/closes`, `track4_opens/closes`, `is_active`, `notes`. A unique index enforces
  exactly one active year.
- **`evaluateWindow(row, calendarType, receivedAt)`** in `services/windows.ts` picks the
  standard or Track 4 pair by calendar group and returns `within` / `outside`.
- **Intake** (`services/intake.ts`) resolves the year via `resolveSchoolYear()` (active year,
  else derived from the date), evaluates the window, and stores `window_status` and `window_id`
  on `dbo.submissions`. Outside-window submissions are flagged and notify school staff.
- **`window_status`** is a stored column (`within` / `outside`). It drives the "Needs Review"
  flag (`window_status = 'outside' OR school_id IS NULL`) and the orange row / "Outside window"
  pill.
- **Settings → Submission windows** lists the per-year rows; Edit opens the right-side drawer;
  "+ Add school year" adds a new year.

So a transfer exception can't be modelled as another school-year row (that would collide with
the unique year index and the single-active-year rule). It needs its own table and its own
evaluation step.

---

## 3. Options considered

| Option | Shape | Verdict |
|---|---|---|
| **A. Exception window rows** (chosen) | New `dbo.exception_windows` table: name, opens/closes, active flag, created by. Intake checks the normal window first, then any active exception window covering the received time. | **Chosen.** Keeps the yearly model intact, supports several exceptions per year, and is auditable. |
| B. Per-submission override | A staff toggle "accept outside window" on a submission, no dates. | **Rejected.** Staff do not want a one-off override; named exception windows are the only mechanism. |
| C. Add columns to `submission_windows` | `exception_opens/closes` on the year row. | One exception per year only, no name. Too rigid. |

**Decision: Option A.**

---

## 4. Data model (Option A)

New migration `server/migrations/022_exception_windows.sql` (applied manually, like the other
migrations in this repo):

```sql
-- 022_exception_windows.sql
-- Staff-created exception windows (e.g. student transfers) that make a request
-- "within window" even though it arrived outside the yearly standard/Track 4 dates.

CREATE TABLE dbo.exception_windows (
  id                 INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_exception_windows PRIMARY KEY,
  name               NVARCHAR(120)     NOT NULL,           -- e.g. "Transfer exception"
  school_year        NVARCHAR(9)       NOT NULL,           -- which year it belongs to
  opens_at           DATETIME2(3)      NOT NULL,
  closes_at          DATETIME2(3)      NOT NULL,
  is_active          BIT               NOT NULL CONSTRAINT DF_ew_active DEFAULT 1,
  notes              NVARCHAR(500)     NULL,
  created_by_user_id INT               NULL CONSTRAINT FK_exception_windows_created_by REFERENCES dbo.users (id),
  created_at         DATETIME2(3)      NOT NULL CONSTRAINT DF_ew_created DEFAULT SYSUTCDATETIME(),
  updated_at         DATETIME2(3)      NOT NULL CONSTRAINT DF_ew_updated DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_ew_dates CHECK (closes_at > opens_at),
  CONSTRAINT CK_ew_year CHECK (school_year LIKE '[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]')
);
CREATE INDEX IX_ew_year ON dbo.exception_windows (school_year, is_active);
```

| Column | Meaning |
|---|---|
| `name` | What staff see and pick, e.g. "Transfer exception — Spring 2027" |
| `school_year` | Ties the exception to the active year (same format as `submission_windows`) |
| `opens_at` / `closes_at` | The exception's own date range |
| `is_active` | Staff can switch an exception off without deleting it |
| `notes` | Optional explanation (kept in the audit trail) |

- **No `school_id`** — every exception applies to all schools (confirmed decision).
- **No unique-year index** — several exception windows per year are expected.
- **No single-active constraint** — any number of exceptions can be active at once.
- A submission needs to remember *which* exception made it in-window. Add a nullable
  `exception_window_id` to `dbo.submissions` (FK → `dbo.exception_windows`) so the grid/drawer
  can show "In window (Transfer exception)".

```sql
ALTER TABLE dbo.submissions
  ADD exception_window_id INT NULL CONSTRAINT FK_submissions_exception_window
      REFERENCES dbo.exception_windows (id);
```

---

## 5. Window evaluation

Extend `services/windows.ts` with an exception check that runs **after** the normal window is
found to be `outside`:

```ts
export interface ExceptionWindowRow {
  id: number;
  school_year: string;
  opens_at: Date;
  closes_at: Date;
  is_active: boolean;
}

/** First active exception covering the time. */
export function findExceptionWindow(
  exceptions: ExceptionWindowRow[],
  receivedAt: Date
): ExceptionWindowRow | null {
  const t = receivedAt.getTime();
  return (
    exceptions.find(
      (e) => e.is_active && t >= e.opens_at.getTime() && t <= e.closes_at.getTime()
    ) ?? null
  );
}
```

Rules:

- The normal standard/Track 4 evaluation is unchanged and still wins when it says `within`.
- If the normal window says `outside`, load active exception windows for the resolved year and
  call `findExceptionWindow`. A match sets `window_status = 'within'` **and**
  `exception_window_id = e.id` (so the record is not flagged and shows the exception name).
- Closing instant counts as inside, matching `evaluateWindow`.
- Exceptions apply to every school, so an unresolved school does not block a match.
- `submission-edit.ts` re-evaluates on `received_at` change; it must run the same exception
  check so editing a date keeps the status consistent.

Wire this into:

- `services/intake.ts` — after `evaluateWindow`, when `outside`, check exceptions; store
  `window_status` and `exception_window_id`.
- `routes/submissions.ts` — the manual-edit path (`PATCH` changing `received_at`) and the
  duplicate/flag queries (`window_status = 'outside'` stays correct because an exception sets
  `within`).
- `services/submission-review.ts` — no change: `within` already means not flagged.

---

## 6. API

New routes in `routes/windows.ts` (or a small `exception-windows` router mounted at
`/api/windows/exceptions`), all `requireRole("ssa_admin", "ssa_staff")`:

| Method & path | Purpose |
|---|---|
| `GET /api/windows/exceptions?schoolYear=2026-2027` | List exception windows (active + inactive) for a year |
| `POST /api/windows/exceptions` | Create one: `{ name, schoolYear, opensAt, closesAt, notes? }` |
| `PATCH /api/windows/exceptions/:id` | Edit name/dates/notes |
| `POST /api/windows/exceptions/:id/activate` | Toggle `is_active` (or `PATCH { isActive }`) |
| `DELETE /api/windows/exceptions/:id` | Optional; prefer deactivating |

Validation (Zod, same `isoDate` helper as the year windows):

- `name` 1–120 chars
- `schoolYear` matches `^\d{4}-\d{4}$`
- `closesAt > opensAt`

Audit actions: `exception_window.created`, `exception_window.updated`,
`exception_window.activated` / `deactivated` — same shape as `window.created`/`updated`.

`GET /api/windows` can also return `exceptions` for the active year so the Settings page and
the submission grid can show the current exceptions without a second request (or keep it on
the dedicated endpoint).

---

## 7. Client

### Settings → Submission windows

- Under the year table, add an **"Exception windows"** subsection for the active year:
  a small table (Name, Dates, Status, Actions) with **"+ Add exception window"**.
- **Add exception window** opens the same right-side drawer pattern as "Add school year":
  Name, Opens, Closes, Notes, Active toggle.
- **Edit** opens the drawer prefilled; **Deactivate** toggles `is_active`; changes are audited.
- Empty state: "No exception windows for this year."

### Submissions grid & drawer

- A record that matched an exception is `window_status = 'within'`, so it is **not** flagged
  and does not count toward "Needs Review".
- In the drawer/submission detail, show the window as **"In window — <exception name>"**
  (a small pill or line under the status) so staff can see *why* it was accepted. This is
  visible to **school staff as well as SSA staff**.
- The "Outside window" pill logic in `SubmissionBadges.tsx` needs no change (it keys off
  `windowStatus === "outside"`); add an optional "Exception" pill when
  `exceptionWindowId` is set.
- Submissions list/detail API should return `exceptionWindowId` / `exceptionWindowName` so the
  UI can label it (school staff already receive their school's submissions, so the label
  shows for them too).

### Hooks

`client/src/api/hooks.ts`: `useExceptionWindows(year)`, `useCreateExceptionWindow()`,
`useUpdateExceptionWindow()`, `useToggleExceptionWindow()` — mirroring the existing
`useCreateWindow` / `useUpdateWindow` / `useActivateWindow` and invalidating the `["windows"]`
and `["exception-windows"]` query keys.

---

## 8. Edge cases & rules

- **Overlapping exceptions:** allowed; the first matching active one (newest first) wins and
  is stored in `exception_window_id`.
- **Unresolved school:** an exception still matches — exceptions apply to every school, so a
  missing school match does not block it.
- **Deactivating an exception:** does not retroactively change submissions already received —
  same rule as editing a past year's dates ("never re-evaluates history").
- **Editing `received_at`** re-runs both normal and exception evaluation.
- **Time zone:** dates are stored/compared as UTC instants like the yearly windows; the UI
  uses `datetime-local` and converts with the existing `toLocalInput` / `fromLocalInput`.
- **Year rollover:** exceptions are tied to a `school_year`; a new active year starts with no
  exceptions until staff add them.
- **Audit:** every create/edit/toggle writes an audit row with before/after.

---

## 9. Phased delivery

| Phase | Deliverable | Work | Est. |
|---|---|---|---|
| 1 — Schema & service | Exception windows table + `findExceptionWindow` | Migration 022, `services/windows.ts` helpers, unit tests for matching (time, overlap) | 0.5 d |
| 2 — Intake & edit | Exceptions make a request `within` | Wire into `intake.ts` and `submission-edit.ts`, store `exception_window_id`, tests | 0.5 d |
| 3 — API | CRUD + audit | Routes, Zod schemas, OpenAPI, route tests | 0.5 d |
| 4 — Settings UI | Manage exception windows | Settings subsection + drawer, hooks | 1 d |
| 5 — Submission UI | Show "In window — <exception>" | API fields, badge/line in drawer & grid (visible to school staff too) | 0.5 d |

Total ≈ 3 days.

---

## 10. Decisions (resolved)

1. **Scope:** exceptions apply to **every school** — no per-school scoping; no `school_id`.
2. **Who can create them:** **SSA staff and SSA admins** (same as yearly windows).
3. **Naming:** the UI label is **"Exception window"**.
4. **Per-submission override:** **not wanted** — named exception windows are the only mechanism.
5. **Visibility:** **school staff also see** the exception name on their school's submissions,
   in addition to SSA staff.
