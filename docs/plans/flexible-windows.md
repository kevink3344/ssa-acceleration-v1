# Flexible Submission Windows (per calendar type)

**Status:** Proposed (2026-12-18)
**Area:** Settings → Submission windows, intake window evaluation, webhook status, Submissions drawer
**Builds on:** [implementation-plan.md](./implementation-plan.md), [exception-windows.md](./exception-windows.md),
`server/src/services/windows.ts`, `server/src/routes/windows.ts`, `server/src/services/intake.ts`,
`server/src/services/submission-edit.ts`, `server/src/routes/webhook.ts`,
`client/src/pages/SettingsPage.tsx`, `client/src/components/SubmissionDrawer.tsx`

---

## 1. What was asked

> "I think there is only a Standard Track for exceptions, can you allow Track 4 to be empty when
> adding a School Year?"
>
> "Or, should we structure this another way to allow staff more flexibility? For example, new
> School Year might be 2026-2027, 'Standard', with Open Date and Close Date. This way it can
> handle any number of calendar types, not just Standard or Track4."

The current model hard-codes **two** date pairs per school year (`standard_opens/closes` and
`track4_opens/closes`). Staff want to define **any number of named windows** per year, each
with its own open/close dates and the calendar types it covers — so a year could have
"Standard" only, "Standard" + "Track 4", or a future "Track 1" / "Modified" window without a
schema change.

---

## 2. How windows work today

- **`dbo.submission_windows`** (`002_auth_windows.sql`): one row per `school_year` with
  `standard_opens/closes`, `track4_opens/closes`, `is_active`, `notes`. Unique index on
  `school_year`; one `is_active = 1` row.
- **`calendarGroup(calendarType)`** (`services/windows.ts`): `/track\s*4/i` → `"track4"`, else
  `"standard"`. `evaluateWindow()` picks the pair and returns `within` / `outside`.
- **Intake** (`services/intake.ts`) resolves the year via `resolveSchoolYear()`, evaluates the
  window, and stores `window_status` + `window_id` on `dbo.submissions`.
- **Webhook status** (`routes/webhook.ts` `GET /api/webhook/google/status`) reads
  `form.calendar_scope` (`standard` / `track4`) and the matching pair.
- **Submissions drawer** (`SubmissionDrawer.tsx`) finds the year's window and prints the range
  for the submission's `calendarGroup`.
- **Settings → Submission windows** shows a table with "Standard calendars" / "Track 4 schools"
  columns; the Add/Edit drawer has four `datetime-local` inputs.
- **Exception windows** (`022_exception_windows.sql`) are a separate, already-flexible table
  (name + opens/closes, applies to every school) layered on top.

Calendar types are already data-driven: the `schools.calendar` column has 5 values today
(Traditional, Year Round, Modified, Early College, Year Round, Track 4 Only) and submissions
carry `calendar_type` (Traditional / Modified / Track 1–4 / Leadership). Hard-coding two pairs
means a new calendar type needs a migration.

---

## 3. Target model

A school year has **N window definitions**. Each definition is:

| Field | Meaning |
|---|---|
| `school_year` | e.g. `2026-2027` |
| `name` | Staff label, e.g. `Standard`, `Track 4` |
| `calendar_types` | Which calendar types this window covers (list) |
| `opens_at` / `closes_at` | The window dates |
| `is_active` | Included in evaluation (staff can switch off) |

- A year can have **one** window ("Standard" only) or **several** ("Standard", "Track 4", …).
- A submission is evaluated against the window whose `calendar_types` **best matches** its
  `calendar_type` (exact match first, then the group fallback: Track 4 → Track 4 window,
  everything else → Standard window). If no window matches, it is `outside`.
- "Track 4 empty" is simply: a year with a Standard window and no Track 4 window — Track 4
  requests are then `outside` (or fall back to Standard — see open question 2).

**Exception windows stay a separate table** (`dbo.exception_windows`, already implemented) —
they are cross-cutting (every school, any date) and not tied to a calendar type. They continue
to be checked after the yearly window says `outside`.

---

## 4. Data model

New migration `server/migrations/024_window_ranges.sql`:

```sql
-- Per-year window definitions, one row per named window (Standard, Track 4, ...).
CREATE TABLE dbo.submission_window_ranges (
  id                INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_submission_window_ranges PRIMARY KEY,
  window_id         INT               NOT NULL CONSTRAINT FK_swr_window REFERENCES dbo.submission_windows (id),
  school_year       NVARCHAR(9)       NOT NULL,
  name              NVARCHAR(80)      NOT NULL,
  calendar_types    NVARCHAR(400)     NOT NULL,   -- comma-separated, e.g. "Track 4" or "Traditional,Modified,Early College"
  opens_at          DATETIME2(3)      NOT NULL,
  closes_at         DATETIME2(3)      NOT NULL,
  is_active         BIT               NOT NULL CONSTRAINT DF_swr_active DEFAULT 1,
  created_at        DATETIME2(3)      NOT NULL CONSTRAINT DF_swr_created DEFAULT SYSUTCDATETIME(),
  updated_at        DATETIME2(3)      NOT NULL CONSTRAINT DF_swr_updated DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_swr_dates CHECK (closes_at > opens_at),
  CONSTRAINT CK_swr_year CHECK (school_year LIKE '[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]')
);
CREATE INDEX IX_swr_year ON dbo.submission_window_ranges (school_year, is_active);

-- Backfill from the existing two pairs.
INSERT INTO dbo.submission_window_ranges (window_id, school_year, name, calendar_types, opens_at, closes_at)
SELECT id, school_year, 'Standard', 'Traditional,Modified,Early College,Year Round,Track 1,Track 2,Track 3,Leadership',
       standard_opens, standard_closes
FROM dbo.submission_windows;

INSERT INTO dbo.submission_window_ranges (window_id, school_year, name, calendar_types, opens_at, closes_at)
SELECT id, school_year, 'Track 4', 'Track 4', track4_opens, track4_closes
FROM dbo.submission_windows
WHERE track4_opens IS NOT NULL AND track4_closes IS NOT NULL;
```

- `submission_window_ranges` is the new source of truth for evaluation.
- The old `standard_*` / `track4_*` columns on `submission_windows` are **kept for now** (read
  by nothing after the switch) so the migration is reversible; a later cleanup migration can
  drop them.
- `dbo.submissions.window_id` keeps pointing at the year row; add a nullable
  `window_range_id` (FK → `submission_window_ranges`) so the drawer can show *which* window
  matched (e.g. "Track 4 — Jan 25 → Feb 12"). Optional; `window_status` alone still drives
  flags.

### Calendar-type matching

`calendar_types` is stored comma-separated. Matching is a small helper in
`services/windows.ts`:

```ts
export interface WindowRangeRow {
  id: number;
  window_id: number;
  school_year: string;
  name: string;
  calendar_types: string;
  opens_at: Date;
  closes_at: Date;
  is_active: boolean;
}

/** Does this window cover the submission's calendar type? */
export function rangeCovers(range: WindowRangeRow, calendarType: string): boolean {
  const wanted = calendarType.trim().toLowerCase();
  return range.calendar_types
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .some((t) => t === wanted || (t === "track 4" && wanted.includes("track 4")));
}

/** First active range covering the calendar type (exact list match, else group fallback). */
export function findWindowRange(ranges: WindowRangeRow[], calendarType: string): WindowRangeRow | null { ... }
```

Rules:

- **Exact calendar-type match** wins (e.g. a "Track 1" window lists `Track 1`).
- **Group fallback**: if no exact match, Track 4 → the range whose list includes `Track 4`;
  everything else → the range named/covering `Standard`.
- **No match** → `outside`.
- Closing instant counts as inside (unchanged).

---

## 5. Window evaluation

Replace `evaluateWindow(row, calendarType, receivedAt)` with a range-based version:

```ts
export function evaluateWindowRange(
  ranges: WindowRangeRow[],
  calendarType: string,
  receivedAt: Date
): { status: "within" | "outside"; range: WindowRangeRow | null } {
  const range = findWindowRange(ranges, calendarType);
  if (!range || !range.is_active) return { status: "outside", range: null };
  const t = receivedAt.getTime();
  return t >= range.opens_at.getTime() && t <= range.closes_at.getTime()
    ? { status: "within", range }
    : { status: "outside", range: null };
}
```

- `evaluateWindowWithExceptions` calls the range check first, then exception windows (unchanged).
- `windowStatus(row, now)` for the year's lifecycle becomes: `open` if any active range covers
  now, `upcoming` if now is before the earliest range opens, else `closed`.
- `resolveSchoolYear()` still returns the active year row; the ranges are loaded by
  `schoolYear` alongside it.

Wire into:

- `services/intake.ts` — load the year's ranges, evaluate, store `window_status` (and
  `window_range_id` if added).
- `services/submission-edit.ts` — `deriveEditEffects` takes the ranges instead of the single
  row (same optional-exception param).
- `routes/submissions.ts` — the edit path loads ranges for the year.
- `routes/webhook.ts` — `GET /api/webhook/google/status` uses the form's `calendar_scope`
  (`standard` / `track4`) to pick the range (or the range named "Track 4"/"Standard").
- `routes/reports.ts` / `submissions.ts` filters — unchanged (`calendar_group` still derived
  from `calendar_type`).

---

## 6. API

`GET /api/windows` returns each year with its ranges:

```json
{
  "windows": [{
    "id": 1, "schoolYear": "2026-2027", "label": "Spring 2027", "isActive": true,
    "status": "upcoming", "notes": "...",
    "ranges": [
      { "id": 10, "name": "Standard", "calendarTypes": ["Traditional", "Modified", "Early College", "Year Round", "Track 1", "Track 2", "Track 3", "Leadership"], "opensAt": "...", "closesAt": "...", "isActive": true },
      { "id": 11, "name": "Track 4", "calendarTypes": ["Track 4"], "opensAt": "...", "closesAt": "...", "isActive": true }
    ]
  }],
  "active": { ... }, "current": { ... }
}
```

New/changed endpoints (SSA staff/admin, audited like the existing window routes):

| Method & path | Purpose |
|---|---|
| `POST /api/windows` | Create a year **with its ranges** (`ranges: [{ name, calendarTypes, opensAt, closesAt }]`) — at least one range |
| `PATCH /api/windows/:id` | Edit year notes/active (dates move to range endpoints) |
| `POST /api/windows/:id/ranges` | Add a range to a year |
| `PATCH /api/windows/ranges/:rangeId` | Edit a range (name, calendarTypes, dates, isActive) |
| `DELETE /api/windows/ranges/:rangeId` | Remove a range (or deactivate) |

Validation (Zod): `name` 1–80, `calendarTypes` non-empty array of strings (joined for storage),
`closesAt > opensAt`, `schoolYear` `^\d{4}-\d{4}$`. A year must have at least one range.

**Backward compatibility:** the old `standardOpens/standardCloses/track4Opens/track4Closes`
fields on the year object can stay in the response (derived from the ranges) for one release so
older clients don't break; the client moves to `ranges`.

---

## 7. Client

### Settings → Submission windows

- The year table's two date columns become a compact **Windows** column listing each range
  (`Standard: Jan 4 → Jan 22`, `Track 4: Jan 25 → Feb 12`), or "—" when a year has none.
- **Add school year** drawer: School year, Notes, then a repeatable **Windows** list — each row
  has Name, Calendar types (multi-select from the known types + free text), Opens, Closes, and
  a remove button, plus **"+ Add window"**. At least one window is required. "Standard only" is
  just one row; "Standard + Track 4" is two.
- **Edit** drawer edits the year's ranges (add/remove/edit inline), with the same right-side
  drawer pattern.
- Exception windows subsection is unchanged.

### Submission drawer

- The window range line uses the matched range (from `windowRangeId` / the year's ranges)
  instead of `standardOpens`/`track4Opens`; show the range name too (e.g.
  "Track 4: Jan 25 → Feb 12").

### Hooks / types

- `WindowInfo` gains `ranges: WindowRangeInfo[]` (and the old fields become optional).
- New hooks: `useAddWindowRange`, `useUpdateWindowRange`, `useDeleteWindowRange`; `useCreateWindow`
  takes `ranges`.

---

## 8. Edge cases & rules

- **A year with no ranges:** every submission is `outside` (same as "no window configured").
- **Overlapping ranges for the same calendar type:** first exact match wins (newest first);
  document it.
- **Track 4 not configured:** Track 4 submissions are `outside` (or fall back to Standard —
  open question 2).
- **Editing a past year's ranges:** never re-evaluates existing submissions (unchanged rule).
- **Exception windows** remain separate and are checked after the yearly range says `outside`.
- **Active year:** still exactly one `submission_windows.is_active = 1` row; ranges belong to it.
- **Audit:** every range create/edit/delete writes an audit row with before/after.

---

## 9. Phased delivery

| Phase | Deliverable | Work | Est. |
|---|---|---|---|
| 1 — Schema & service | `submission_window_ranges` + range evaluation | Migration 024 + backfill, `services/windows.ts` range helpers, unit tests (exact match, group fallback, no match, lifecycle) | 0.5 d |
| 2 — Intake & edit & webhook | Ranges drive `window_status` | Wire `intake.ts`, `submission-edit.ts`, `routes/webhook.ts`, `routes/submissions.ts`; tests | 0.5 d |
| 3 — API | Year + range CRUD | `routes/windows.ts` changes, Zod, OpenAPI, route tests | 0.5 d |
| 4 — Settings UI | Manage ranges | Settings table + Add/Edit drawer with repeatable windows, hooks | 1 d |
| 5 — Submission UI | Show matched range | `WindowInfo.ranges`, drawer range line | 0.25 d |

Total ≈ 2.75 days.

---

## 10. Decisions needed

1. **Calendar-type list:** should the picker offer the known calendar types (Traditional,
   Modified, Early College, Year Round, Track 1–4, Leadership) as checkboxes, or free text?
   (Recommend: checkbox list with an "other" free-text option.)
2. **Track 4 with no Track 4 window:** should a Track 4 request be `outside` (recommended), or
   fall back to the Standard window?
3. **Keep the old columns?** Keep `standard_*` / `track4_*` on `submission_windows` for one
   release (recommended, reversible) or drop them in the same migration?
4. **Per-submission window id:** add `window_range_id` to `submissions` so the drawer can name
   the matched range (recommended), or just show the year's ranges?
