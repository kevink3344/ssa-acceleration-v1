# Submission Attachments (PDF)

**Status:** Proposed (2026-12-19)
**Area:** Submission drawer (new "Attachments" tab), Submissions API, SQL Server storage
**Builds on:** [implementation-plan.md](./implementation-plan.md), [share-submission.md](./share-submission.md),
`server/src/routes/submissions.ts`, `server/src/services/submission-scope.ts`,
`client/src/components/SubmissionDrawer.tsx`, `client/src/api/submissions.ts`

---

## 1. What was asked

> "I need a plan for staff to add attachments to a submission. Next to the Activity tab should
> be 'Attachments'. Attachments will be PDF and after uploading could display using a pdf
> viewer. Attachments will be scoped by school for School Staff."

- A new **Attachments** tab in the submission drawer, immediately **after the Activity tab**.
- Staff can **upload PDF files** to a submission; the list shows them and each can be **viewed
  in a PDF viewer** (in-app) or downloaded.
- **School Staff only see/attach to submissions for their own school** (same scoping as the
  rest of the submission).
- **Attachments are stored in SQL Server** (no external blob store).

---

## 2. What already exists

- **Submission drawer tabs** (`SubmissionDrawer.tsx`): `General`, `Submission Details`,
  `Activity` — a `drawer-tabs` / `drawer-tab` button row with a `drawer-tab__count` badge
  (Activity shows the comment count). New tabs slot in the same way.
- **Submission detail API** (`GET /api/submissions/:id` in `routes/submissions.ts`) returns
  `{ submission, comments }`; the drawer loads it with `useSubmissionDetail`.
- **School scoping** (`services/submission-scope.ts`): `canAccessSchool(auth, row.school_id)`
  — school staff may only touch a submission for their own school; SSA staff may touch
  anything. `assertScope(row, req)` is used on every `/:id` route.
- **PDF generation** (`services/pdf.ts`, `PdfBuilder`) — used for the submissions export; the
  same dependency-free PDF writer is not needed for viewing, but shows how binary responses are
  sent today.
- **Blob download pattern** (`client/src/api/submissions.ts` `downloadCsv`): `fetch` with the
  bearer token → `response.blob()` → object URL. The attachment viewer can reuse this.
- **Body size** — `express.json({ limit: "256kb" })` in `app.ts`; file uploads need their own
  raw-body handling (see §4).
- **Migrations** — numbered `server/migrations/*.sql`, applied with `npm run migrate` (manual;
  the deploy workflow does not run them).

---

## 3. Data model (SQL Server)

New migration `server/migrations/025_submission_attachments.sql`:

```sql
-- 025_submission_attachments.sql
-- PDF attachments on a submission. The bytes live in SQL Server (VARBINARY(MAX));
-- the row also carries the metadata the UI and the audit trail need.

CREATE TABLE dbo.submission_attachments (
  id                 INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_submission_attachments PRIMARY KEY,
  submission_id      INT               NOT NULL CONSTRAINT FK_att_submission REFERENCES dbo.submissions (id),
  file_name          NVARCHAR(255)     NOT NULL,
  content_type       NVARCHAR(100)     NOT NULL CONSTRAINT DF_att_ct DEFAULT 'application/pdf',
  size_bytes         INT               NOT NULL,
  content            VARBINARY(MAX)    NOT NULL,
  uploaded_by_user_id INT              NULL CONSTRAINT FK_att_user REFERENCES dbo.users (id),
  uploaded_by_label  NVARCHAR(200)     NOT NULL,
  created_at         DATETIME2(3)      NOT NULL CONSTRAINT DF_att_created DEFAULT SYSUTCDATETIME(),
  deleted_at         DATETIME2(3)      NULL,
  deleted_by_user_id INT               NULL,
  CONSTRAINT CK_att_pdf CHECK (content_type = 'application/pdf'),
  CONSTRAINT CK_att_size CHECK (size_bytes > 0 AND size_bytes <= 20971520)  -- 20 MB cap
);
CREATE INDEX IX_att_submission ON dbo.submission_attachments (submission_id, created_at DESC)
  WHERE deleted_at IS NULL;
```

Notes:

- **`content` is `VARBINARY(MAX)`** — the PDF bytes. SQL Server stores up to 2 GB per value;
  the 20 MB cap is enforced in the app and the `CK_att_size` check.
- **Soft delete** (`deleted_at`) so a removed attachment can be audited; the list query filters
  `deleted_at IS NULL`.
- **Metadata only in list responses** — `GET` list never returns `content`; the bytes come from
  a dedicated download endpoint.
- `uploaded_by_label` is the display name at upload time (same pattern as
  `submission_comments.author_label`), so history survives a user rename.
- A `submission_id` FK with `ON DELETE` not set — submissions are soft-deleted (Recycle Bin),
  so attachments follow the submission's `deleted_at` rather than being cascaded.

---

## 4. Upload handling

The API uses `express.json` for everything; a PDF upload is binary, so the attachment routes
read the raw body themselves:

- **`POST /api/submissions/:id/attachments`** — `Content-Type: application/pdf`, body = the
  raw PDF bytes. Use `express.raw({ type: "application/pdf", limit: "20mb" })` on that route
  only (scoped middleware), so the global 256 KB JSON limit is untouched.
- **Validation** before storing:
  - `assertScope(row, req)` — school staff can only attach to their own school's submission.
  - `req.is("application/pdf")` and the body is non-empty.
  - **Magic bytes** `%PDF-` at the start (don't trust the header alone).
  - Size ≤ 20 MB.
  - `file_name` from a `?name=` query or `X-File-Name` header (sanitized: strip path, cap 255).
- **Response** `201 { attachment: { id, fileName, sizeBytes, uploadedBy, createdAt } }`.
- **Audit** `submission.attachment_added` (entity `submission`, entityId the submission id,
  after `{ attachmentId, fileName, sizeBytes }`).
- **Activity feed** — add a `submission_comments`-style activity row (or reuse
  `recordActivityEvent`) so the Activity tab shows "Attachment added: <file>".

**Why not multipart?** The app has no multipart parser and only ever uploads one PDF at a
time; a raw `application/pdf` body is simpler and keeps the dependency list unchanged. (If
multi-file upload is wanted later, add `multer` and switch to `multipart/form-data`.)

---

## 5. API

All routes require auth and call `assertScope(row, req)` (school staff → own school only).

| Method & path | Purpose |
|---|---|
| `GET /api/submissions/:id/attachments` | List metadata: `[{ id, fileName, sizeBytes, uploadedBy, createdAt }]` (no bytes) |
| `POST /api/submissions/:id/attachments?name=<file>.pdf` | Upload a PDF (raw `application/pdf` body, ≤ 20 MB) |
| `GET /api/submissions/:id/attachments/:attachmentId` | Download/view the PDF bytes (`Content-Type: application/pdf`, `Content-Disposition: inline; filename="…"`) |
| `DELETE /api/submissions/:id/attachments/:attachmentId` | Soft-delete an attachment (audited) |

- The **download** endpoint sets `Content-Disposition: inline` so the browser's built-in PDF
  viewer can display it; `?download=1` switches to `attachment` for a forced download.
- The **list** is also included in `GET /api/submissions/:id` as `attachments: [...]` so the
  drawer gets the count with its existing detail fetch (the Attachments tab count badge works
  the same way Activity's does).
- **School scoping** is enforced server-side on every route via `assertScope` (same as the
  rest of `/:id`), so a school staff member cannot list or fetch another school's attachment
  even by guessing ids.
- **OpenAPI** entries added for the four routes.

---

## 6. Client

### Submission drawer — new "Attachments" tab

- Add a fourth tab **Attachments** right after **Activity** in the `drawer-tabs` row, with a
  `drawer-tab__count` badge showing the attachment count (from the detail response).
- **Attachments panel**:
  - An **Upload PDF** button (hidden file input `accept="application/pdf"`), with a small
    drag-and-drop zone. On pick: `POST` the file as `application/pdf` with the bearer token,
    show progress/disabled state, then refresh the list.
  - A list of attachments: file name, size, "Uploaded by <name> · <date>", and actions
    **View** and **Download** (and **Delete** for SSA staff / the uploader — see §8).
  - Empty state: "No attachments yet. Upload a PDF to attach it to this submission."
- **PDF viewer**: clicking **View** opens an in-app viewer. Options:
  1. **Inline `<iframe>`/`<object>`** pointing at the download URL with the bearer token — the
     browser's built-in PDF viewer renders it. Simplest, no dependency, works in Edge/Chrome.
  2. A dedicated **viewer drawer/modal** that fetches the blob (`fetch` + `blob()` like
     `downloadCsv`) and shows it in an `<iframe src={objectUrl}>`, with a Download button.
     This keeps the token out of the URL and works when the browser can't send the auth
     header to an iframe.
  - **Recommendation: option 2** — a right-side viewer panel (or modal) showing the PDF in an
    `<iframe>` from an object URL, with the file name and a Download button. It reuses the
    blob-fetch pattern already in `client/src/api/submissions.ts` and avoids leaking the
    bearer token in a URL.

### Hooks / types

- `client/src/api/submissions.ts`: `SubmissionAttachment` type (`id, fileName, sizeBytes,
  uploadedBy, createdAt`), `attachments` on the detail response, and
  `useSubmissionAttachments(id)`, `useUploadAttachment()`, `useDeleteAttachment()`,
  `attachmentUrl(id, attachmentId)` / `fetchAttachmentBlob(...)`.
- Invalidate the `["submission", id]` detail query after upload/delete so the count badge and
  list refresh.

### Styling

- A small `.attachment-list` / `.attachment-row` block in `app.css` (name, meta, actions),
  matching the Activity tab's list styling. The viewer panel reuses `.drawer` (right-side
  slide-out, like Share) or a modal.

---

## 7. Edge cases & rules

- **School scoping:** school staff can only list/upload/view/delete attachments on their own
  school's submissions (`assertScope`); SSA staff can on any.
- **File type:** only `application/pdf` (content type + `%PDF-` magic bytes); reject anything
  else with 422.
- **Size:** ≤ 20 MB per file; reject larger with 422.
- **File name:** sanitized (no path separators, trimmed, capped 255); used for the download
  `Content-Disposition` (quoted, escaped).
- **Deleted submission:** attachments of a Recycle Bin submission are not listed; restoring
  the submission restores them (they follow `submission_id`).
- **Soft delete:** deleting an attachment sets `deleted_at` and writes an audit row; the
  bytes stay for audit until a later purge (same philosophy as the Recycle Bin).
- **Concurrency/duplicates:** duplicates are allowed (same file name twice is fine).
- **Activity:** upload/delete writes an activity event so the Activity tab shows it.
- **Audit:** `submission.attachment_added` / `submission.attachment_deleted` with before/after
  metadata (never the bytes).

---

## 8. Who can do what

| Action | School Staff | SSA Staff | SSA Admin |
|---|---|---|---|
| List attachments | own school | all | all |
| Upload PDF | own school | all | all |
| View / download | own school | all | all |
| Delete attachment | own uploads only | all | all |

Deleting an attachment moves it to the **Recycle Bin** (soft delete) first; a second,
permanent delete is only available from the Recycle Bin (SSA staff/admin), same as submissions.

---

## 9. Phased delivery

| Phase | Deliverable | Work | Est. |
|---|---|---|---|
| 1 — Schema & repo | Attachment table + repo | Migration 025, `db/attachments.ts` (list/get/insert/soft-delete), size/type checks | 0.5 d |
| 2 — API | Upload / list / download / delete | `routes/submissions.ts` attachment routes, raw-body middleware, `assertScope`, audit, OpenAPI, route tests | 1 d |
| 3 — Drawer tab | Attachments tab + upload | `SubmissionDrawer.tsx` tab, upload button, list, hooks | 1 d |
| 4 — PDF viewer | In-app viewer | Viewer panel (iframe from blob URL), download | 0.5 d |
| 5 — Polish | Scoping tests, edge cases | School-staff scoping tests, size/type validation tests, empty state | 0.5 d |

Total ≈ 3.5 days.

---

## 10. Decisions (resolved)

1. **Delete rules:** school staff can delete **only attachments they uploaded** (and only on
   their own school's submissions); SSA staff and admins can delete any. Deletes go to the
   **Recycle Bin** first — permanent deletion only from the Recycle Bin.
2. **Viewer style:** a **right-side slide-out panel** (like the Share drawer) with the PDF in
   an `<iframe>` from a blob URL.
3. **Size cap:** 20 MB — confirmed.
4. **Multiple files per upload:** **one file per upload** — confirmed.
5. **Allowed types:** **PDF only** — confirmed.
