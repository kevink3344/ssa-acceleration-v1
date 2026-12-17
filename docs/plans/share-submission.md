# Share a Submission

**Status:** Proposed (2026-12-17)
**Area:** Submission drawer, Notifications (bell + Notifications page), staff directory
**Builds on:** [implementation-plan.md](./implementation-plan.md), [needs-review.md](./needs-review.md),
`server/src/services/notifications.ts`, `server/src/routes/notifications.ts`,
`client/src/components/SubmissionDrawer.tsx`, `client/src/components/NotificationBell.tsx`

---

## 1. What was asked

> "I would like a plan for staff to 'Share' a submission. If they choose to share, it spins up
> an in-app message preview window with the link to the submission and an area where staff can
> add additional notes. School staff can only share with staff from their own school AND admins,
> SSA Staff and SSA Admins can share with anyone in the system. Shared items appear as in-app
> notifications."

- The **Share** icon sits in the drawer header, immediately **to the left of the Pin icon**
  (see the mockup: `[ELA] SSA-2027-000029   [share] [pin] [x]`).
- Clicking it opens an **in-app message preview** (a small modal) showing the submission link,
  a recipient picker, and a notes box — then sends.
- Recipients receive it as a **normal in-app notification** (bell badge + Notifications page),
  which links straight to the submission.

---

## 2. What already exists

The notification plumbing is already in place and can be reused as-is:

- **`dbo.notifications`** (`013_notifications.sql`) — one row per recipient: `user_id`, `type`,
  `title`, `body`, `link_path`, `submission_id`, `read_at`, `archived_at`, `created_at`.
- **`server/src/services/notifications.ts`** — `insertForUsers(userIds, input)` writes one row
  per recipient (never throws), plus helpers `notifySsStaff`, `notifyAdmins`,
  `notifySchoolStaff`.
- **`server/src/routes/notifications.ts`** — `GET /api/notifications`, mark read / read-all /
  archive. The client bell (`NotificationBell.tsx`) polls every 60 s and navigates to
  `linkPath` on click; `NotificationsPage.tsx` lists them with All / Unread / Read / Archived tabs.
- **`link_path`** already uses `/submissions?submissionId=<id>` (see the `submission_reviewed`
  notification in `submissions.ts`), which `SubmissionsPage` reads to open the drawer.
- **Staff directory** — `GET /api/users` (`users.ts`) exists but is `requireRole("ssa_admin",
  "ssa_staff")` only, so school staff cannot call it today. `listUsers` already joins
  `school_name` and supports `role` / `schoolId` / `search` filters.
- **Drawer header** — `SubmissionDrawer.tsx` already renders the Pin button in the header row
  (`pin-btn`, `margin-left: auto`), with the close button after it. The share button goes in the
  same row before Pin.

What is missing: a share route + recipient validation, a recipient-picker endpoint usable by
school staff (scoped), a `submission_shared` notification type, the share modal, and the icon.

---

## 3. Data model

**No new table is required** — a share is just a notification row. Two small additions:

### 3.1 Notification type

Add `"submission_shared"` to `NotificationType` in `services/notifications.ts`. No schema change
(`dbo.notifications.type` is `NVARCHAR(40)`).

### 3.2 Record who shared it (optional, recommended)

To show "Shared by Jane Doe" in the notification body and in the Audit Trail, add an optional
`created_by_user_id` to `dbo.notifications`:

```sql
-- 020_notification_created_by.sql  (applied manually, like the other migrations)
ALTER TABLE dbo.notifications
  ADD created_by_user_id INT NULL CONSTRAINT FK_notifications_created_by REFERENCES dbo.users (id);
```

| Column | Meaning |
|---|---|
| `created_by_user_id` | Who triggered the notification (NULL for system-generated ones) |

- **Deployment note:** applied manually (`npm run migrate`). The share route should degrade
  gracefully if the column is missing — insert without it (the "Shared by" line is simply
  omitted), same pattern as the `reviewed_at` work in [needs-review.md](./needs-review.md).
- The sharer's display name is resolved at share time and baked into the notification `body`
  (e.g. `Shared by Jane Doe · <notes>`), so the bell needs no extra join to render it.

### 3.3 Who can be shared with (the rule)

| Sharer role | May share with |
|---|---|
| `school_staff` | Active users at **their own school** (`school_id = caller.schoolId`) **and** all `ssa_admin` users |
| `ssa_staff` / `ssa_admin` | **Anyone** in the system (any active user) |

- Only **active** users are valid recipients (`status = 'active'`).
- The caller may not share with themselves (excluded from the picker and rejected server-side).
- "Admins" in the ask maps to the `ssa_admin` role; SSA Staff (`ssa_staff`) are included for
  school staff too because they are the reviewers who act on a school's submissions — if you
  want school staff limited to *only* their school + `ssa_admin`, drop `ssa_staff` from the
  school-staff branch in §4.2 (one line). **Assumption to confirm.**

This rule lives in one helper, `canShareWith(caller, targetUser)`, used by both the recipient
picker and the send route so the UI and the API can never disagree.

---

## 4. API

All routes under the existing `requireAuth` guard.

### 4.1 Recipient picker — `GET /api/submissions/share-recipients`

Returns the users the caller is allowed to share with, for the modal's picker.

- `school_staff`: active users where `school_id = caller.schoolId` **or** `role = 'ssa_admin'`.
- `ssa_staff` / `ssa_admin`: all active users.
- Excludes the caller. Returns `{ users: [{ id, firstName, lastName, email, role, schoolName }] }`
  (a trimmed `PublicUser`, no sensitive fields), sorted by last name then first name.
- Supports `?q=` to filter by name/email (reuses the existing `LIKE` search in `listUsers`).
- This is a **separate, narrowly-scoped endpoint** rather than loosening `GET /api/users`
  (which stays `ssa_admin`/`ssa_staff` only) — school staff get exactly the directory slice they
  are allowed to share with, nothing more.

### 4.2 Share — `POST /api/submissions/:id/share`

Body (validated with Zod, `shareSubmissionSchema` in `services/submission-schemas.ts`):

```json
{ "recipientIds": [12, 15], "note": "Please review — student moved schools." }
```

- `recipientIds`: non-empty array of positive ints, de-duplicated, max 50.
- `note`: optional, trimmed, max 500 chars (fits the notification `body` limit).

Steps:

1. `loadSubmission(id)` + `assertScope` — the caller must be able to see the submission
   (SSA staff on any record; school staff only their own school's records). This reuses the
   existing access rule, so a school staff member cannot share a record they cannot open.
2. Load the target users and verify **every** recipient passes `canShareWith(caller, target)`
   and is active. If any fails → `403 OUT_OF_SCOPE` ("You can only share with staff at your
   school and SSA admins."). Reject the whole request rather than silently dropping recipients.
3. Insert one `submission_shared` notification per recipient via `insertForUsers`:
   - `title`: `"Submission shared with you"`
   - `body`: `"Shared by {First Last}" + (note ? " · " + note : "")` (truncated to 500)
   - `link_path`: `/submissions?submissionId={id}`
   - `submission_id`: `{id}`
   - `created_by_user_id`: caller (when the migration is present)
4. Audit `submission.shared` with `{ recipientIds, note }` (and the public id) so the Audit
   Trail shows who shared what with whom.
5. Return `201 { shared: <recipient count> }`.

- **No role restriction beyond access:** any role that can see the record can share it, matching
  the "anyone can mark reviewed" precedent.
- Sharing does **not** change any submission field or `rowVersion`.

### 4.3 Notifications — no change

`GET /api/notifications` already returns the new rows; the bell and Notifications page render
them with no changes. Clicking the notification navigates to `/submissions?submissionId=<id>`,
which opens the drawer (existing behavior from the `submission_reviewed` notification).

---

## 5. UI

### 5.1 Share icon (drawer header)

- Add a **Share** icon button (`Share2` from `lucide-react`, 17px, matching the Pin button) in
  `SubmissionDrawer.tsx`'s `.drawer__head` row, **immediately left of the Pin button**.
- Same `icon-btn`/`pin-btn` styling and hover tint; `aria-label="Share this submission"`,
  `title="Share"`. Only rendered when a submission is loaded.
- Clicking opens the **Share modal** (§5.2).

### 5.2 Share modal — "message preview"

A small centered dialog (reuse the existing modal/scrim pattern used elsewhere in the app):

- **Header:** "Share submission" + the record summary (student name, `publicId`, school) so the
  sharer can see what they are sending.
- **Message preview:** a read-only card showing what the recipient will get:
  - the **link to the submission** — a copyable URL (`<origin>/submissions?submissionId=<id>`),
    shown as a link with a "Copy link" button;
  - the notification title ("Submission shared with you") and the auto line
    "Shared by {your name}";
  - the **notes** the sharer types appear live in the preview body.
- **Recipients:** a searchable multi-select of the allowed users from §4.1 (checkbox list,
  grouped by school for SSA staff; school staff see their own school + SSA admins). Shows
  name, role, and school. At least one recipient is required to send.
- **Notes:** a textarea ("Add a note (optional)", max 500) — the "area where staff can add
  additional notes".
- **Footer:** **Cancel** (ghost) and **Send** (primary, disabled until ≥1 recipient; shows
  "Sending…" while pending). On success: close the modal, invalidate nothing on the submission,
  and show a success notice ("Shared with N people").
- Errors (403/422/network) show inline in the modal via `FormAlert`, like the drawer's save
  errors.

### 5.3 Notifications (unchanged rendering)

- The bell badge increments (existing unread count) and the item appears at the top of the bell
  dropdown and on the Notifications page, linking to the submission. No bell/page changes are
  required; optionally give `submission_shared` a distinct dot color later.

---

## 6. Edge cases

1. **Self-share** — the caller is excluded from the picker and rejected server-side.
2. **Inactive / unapproved users** — never listed and rejected if submitted by id.
3. **School staff sharing outside their scope** — rejected with 403; the picker only lists
   allowed users so this is normally impossible from the UI.
4. **Deleted submission** — `loadSubmission` already returns 404 for soft-deleted rows, so a
   shared link to a deleted record simply won't open; the share route rejects it too.
5. **Duplicate recipients** — de-duplicated before insert (one notification per person).
6. **Long note** — capped at 500 chars (matches `dbo.notifications.body`), validated in Zod and
   truncated defensively when building the body.
7. **Missing `created_by_user_id` column** — share still works; the "Shared by" attribution is
   omitted until the migration runs.
8. **Audit** — one `submission.shared` entry per share (not per recipient), carrying the
   recipient ids and note.

---

## 7. Scope

- 1 optional migration (`020_notification_created_by.sql`, applied manually), or none if the
  "Shared by" attribution is not wanted.
- 1 new notification type; 2 routes (`GET /api/submissions/share-recipients`,
  `POST /api/submissions/:id/share`); a `canShareWith` helper + Zod schema.
- Drawer header Share icon + a Share modal (preview, recipient picker, notes).
- Tests: `canShareWith` role/scope rules, the share route (happy path, out-of-scope 403,
  self/inactive rejection, de-dup, audit), and the recipient-picker scoping.
- No change to how notifications are stored, listed, or marked read — shared items reuse the
  existing in-app notification pipeline end to end.
