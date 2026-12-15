# Multiple Student ID Webhooks — Implementation Plan

**Status:** Proposed (2026-12-13)
**Area:** Admin → Settings → Student ID webhook
**Builds on:** [implementation-plan.md](./implementation-plan.md) §6 rule 3 (Student ID validation),
`server/src/services/student-id.ts`, `server/src/routes/settings.ts`

---

## 1. What was asked

> "I need a plan to add multiple webhooks: one for testing, one for production. Each webhook
> should have an active toggle; it is ok to send to both webhooks if both are active."

Today there is exactly **one** Student ID validation endpoint, stored as three loose
`dbo.settings` keys (`student_id_webhook_url`, `student_id_timeout_ms`, `student_id_auth_value`).
The ask turns that into a **list of endpoints**, each independently switchable.

---

## 2. The one decision that changes the design

"Send to both" is ambiguous, and the two readings produce different code:

| Reading | Meaning | Consequence |
|---|---|---|
| **A. Fan-out** | Every active endpoint receives the same `studentId`; the submission is **verified if any endpoint says Yes** | Two HTTP calls per submission; the result is a merge. Good if the test endpoint is a *mirror* of production. |
| **B. Fan-out, production wins** | Same calls, but the result comes from the endpoint marked **primary**; the others are for comparison/logging only | Two calls; the verdict is deterministic and never influenced by a test flow. |
| **C. One active at a time** | The toggle selects which endpoint is used; two active is a misconfiguration | One call; simplest, but contradicts "it is ok to send to both". |

**Recommendation: A (fan-out, any Yes verifies), with an explicit guard.** It matches the
wording, and it is safe because a *false positive* only marks an ID verified — and the ID is
still shown in the drawer with the endpoint that verified it, so a wrong result is visible and
re-checkable. If you would rather the production endpoint be authoritative, that is reading B
and it is a small change to the merge rule (§5.3).

**A second question the plan must answer:** what happens when the endpoints *disagree*
(one Yes, one No)? Under A the result is `verified`. The plan records every endpoint's answer
on the submission (§6) so disagreements are visible rather than lost.

---

## 3. Data model

A new table, because a list of endpoints does not fit key/value settings.

```sql
CREATE TABLE dbo.student_id_webhooks (
  id                 INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_student_id_webhooks PRIMARY KEY,
  name               NVARCHAR(100)     NOT NULL,           -- "Production", "Test"
  url                NVARCHAR(2000)    NOT NULL,
  timeout_ms         INT               NOT NULL CONSTRAINT DF_siw_timeout DEFAULT 10000,
  auth_header        NVARCHAR(100)     NULL,
  auth_value_enc     NVARCHAR(MAX)     NULL,               -- AES-256-GCM, same helper as today
  is_active          BIT               NOT NULL CONSTRAINT DF_siw_active DEFAULT 1,
  is_primary         BIT               NOT NULL CONSTRAINT DF_siw_primary DEFAULT 0, -- used by reading B
  sort_order         INT               NOT NULL CONSTRAINT DF_siw_order DEFAULT 0,
  last_checked_at    DATETIME2(3)      NULL,
  last_check_ok      BIT               NULL,
  last_check_status  INT               NULL,
  last_check_ms      INT               NULL,
  created_at         DATETIME2(3)      NOT NULL CONSTRAINT DF_siw_created DEFAULT SYSUTCDATETIME(),
  updated_at         DATETIME2(3)      NOT NULL CONSTRAINT DF_siw_updated DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_siw_timeout CHECK (timeout_ms BETWEEN 1000 AND 60000)
);
CREATE UNIQUE INDEX UX_siw_name ON dbo.student_id_webhooks (name);
-- At most one primary endpoint.
CREATE UNIQUE INDEX UX_siw_primary ON dbo.student_id_webhooks (is_primary) WHERE is_primary = 1;
```

**Per-attempt results** — where each endpoint's answer is recorded:

```sql
CREATE TABLE dbo.student_id_checks (
  id             BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_student_id_checks PRIMARY KEY,
  submission_id  INT               NOT NULL CONSTRAINT FK_sic_submission REFERENCES dbo.submissions (id),
  webhook_id     INT               NULL CONSTRAINT FK_sic_webhook REFERENCES dbo.student_id_webhooks (id),
  webhook_name   NVARCHAR(100)     NOT NULL,   -- snapshot, survives a rename or delete
  status         NVARCHAR(20)      NOT NULL,   -- verified | invalid | error
  canvas_id      NVARCHAR(40)      NULL,
  latency_ms     INT               NULL,
  error          NVARCHAR(300)     NULL,
  checked_at     DATETIME2(3)      NOT NULL CONSTRAINT DF_sic_checked DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_sic_submission ON dbo.student_id_checks (submission_id, checked_at DESC);
```

**Migration `005_student_id_webhooks.sql`** also **backfills** the existing endpoint: if
`student_id_webhook_url` (or `STUDENT_ID_WEBHOOK_URL`) is set, insert it as
`name = 'Production'`, `is_active = 1`, `is_primary = 1`, and copy the timeout and encrypted
auth value across. The old `student_id_*` rows can stay (harmless) or be deleted in the same
migration — recommendation: **leave them**, so a rollback still works, and have the service
ignore them once the table has rows.

The **sample payload** stays a single setting (`student_id_sample_payload`) — it describes the
request shape, which is the same for every endpoint.

---

## 4. API

All admin-only (`ssa_admin`), consistent with the rest of `/api/settings`.

| Method & path | Purpose |
|---|---|
| `GET /api/settings/student-id-webhooks` | List endpoints. `auth_value_enc` is never returned; each row carries `authValueSet`. |
| `POST /api/settings/student-id-webhooks` | Create. Body: `name`, `url`, `timeoutMs`, `authHeader?`, `authValue?`, `isActive?`, `isPrimary?` |
| `PATCH /api/settings/student-id-webhooks/:id` | Edit any field, including `isActive` (the toggle) and `isPrimary` |
| `DELETE /api/settings/student-id-webhooks/:id` | Remove an endpoint (checks keep their `webhook_name` snapshot) |
| `POST /api/settings/student-id-webhooks/:id/test` | Send the sample payload to **this** endpoint; update `last_check_*` |
| `POST /api/settings/student-id-webhooks/test-all` | Send to every **active** endpoint and return a per-endpoint result |
| `PUT /api/settings/student-id-webhooks/order` | `[{ id, sortOrder }]` for drag ordering (optional for v1) |

Validation: `name` unique and 1–100 chars; `url` must be `https://` in production
(`http://` allowed only when `NODE_ENV !== 'production'`); timeout 1 000–60 000; at most one
primary (the API clears the old primary when a new one is set, inside a transaction).

Every create/update/delete/toggle writes an `audit_log` row with before/after — the same
pattern as the settings update today.

---

## 5. Validation service changes

### 5.1 Loading the endpoints

`server/src/services/student-id.ts` replaces `readConfig()` with:

```ts
async function activeWebhooks(): Promise<WebhookConfig[]> {
  const rows = await query(`SELECT ... FROM dbo.student_id_webhooks WHERE is_active = 1 ORDER BY is_primary DESC, sort_order, id`);
  return rows.recordset.map(decryptAuthValue);
}
```

Caching: the list is read once per validation run (not per submission) — it is two rows, so
the query cost is negligible; no cache invalidation to get wrong.

### 5.2 Calling every active endpoint

```ts
export async function validateStudentId(studentId: string) {
  const hooks = await activeWebhooks();
  if (hooks.length === 0) return { status: "unverified", ... };

  const results = await Promise.all(hooks.map((h) => callEndpoint(h, studentId)));
  return merge(results);
}
```

- Calls run **in parallel**, each with its own timeout, so total latency is the slowest
  endpoint rather than the sum.
- One endpoint failing never fails the other: `Promise.all` is wrapped so a rejection becomes
  an `error` result for that endpoint.
- The existing background runner keeps its **one retry** for `error` results, per endpoint.

### 5.3 Merging the answers

| Endpoints | Result |
|---|---|
| Any `verified` | `verified` (canvasId from the primary endpoint if it verified, else the first that did) |
| No verified, any `invalid` | `invalid` |
| All `error` | `error` |
| No active endpoints | `assumed` (accepted without validation — recorded as not validated) |

Under reading **B**, the merge changes to "the primary endpoint's verdict wins; others are
recorded only" — a one-function change.

### 5.4 What the submission stores

`submissions.student_id_verified` keeps its meaning (the merged verdict). Every endpoint's
answer goes into `student_id_checks`, and the drawer shows them:

```
Student ID  4196783473 ✓
  Production  verified  412 ms
  Test        invalid   980 ms   ← disagreement
```

That makes a split result obvious instead of silently resolving it.

---

## 6. Settings UI

The existing "Student ID webhook" card becomes a **list**:

```
Student ID webhook                                    [1 of 2 active]
Outbound validation of submitted Student IDs against Infinite Campus

┌──────────────────────────────────────────────────────────────────────┐
│ Production            [Active ●]  [Primary]   Last check ✓ 412 ms    │
│ https://…/triggers/manual/paths/invoke?…&sig=••••                    │
│                                          Test   Edit   Delete        │
├──────────────────────────────────────────────────────────────────────┤
│ Test                  [Active ●]              Last check ✗ 401 · 980 ms│
│ https://…/triggers/manual/paths/invoke?…&sig=••••                    │
│                                          Test   Edit   Delete        │
└──────────────────────────────────────────────────────────────────────┘
[+ Add webhook]                              [Test all active]   [Save]

Sample payload  {"studentId":"4196783473"}          ← shared, below the list
```

- **Active toggle** is a switch (`wcpss-checkbox` styled as a switch) that saves immediately
  via `PATCH { isActive }`, with a toast and an audit entry — no separate Save.
- **Add / Edit** opens the same fields as today (name, URL, timeout, auth header/value) in a
  small inline form or modal.
- **Test** per row and **Test all active**, showing status and latency per row.
- A warning banner when **zero** endpoints are active: "Validation is skipped; IDs are stored
  as Unverified."
- A note when **two or more** are active: "All active endpoints are called; an ID is verified
  if any says Yes."

---

## 7. Edge cases to handle

| Case | Behaviour |
|---|---|
| Both active, one says Yes, one says No | `verified`, disagreement recorded in `student_id_checks` and visible in the drawer |
| Both active, both time out | `error`, retried once, then left `unverified` |
| Endpoint deleted after checks exist | Checks keep the name snapshot; the drawer still renders history |
| Toggle off mid-flight | The next validation skips it; the in-flight call completes and is recorded |
| URL edited | `last_check_*` is cleared so a stale green tick cannot mislead |
| Secret set but header blank | Header defaults to `Authorization` (documented in the UI) |
| Duplicate names | Rejected by the unique index and surfaced as a field error |
| Two primaries | Prevented by the filtered unique index; the API clears the previous one in a transaction |

---

## 8. Delivery

| Step | Work | Est. |
|---|---|---|
| 1 | Migration `005` + backfill from the existing single endpoint | 0.5 d |
| 2 | Webhook CRUD API + validation + audit + tests (unique name, one primary, URL scheme) | 1 d |
| 3 | Validation service: parallel fan-out, merge rule, per-endpoint checks, unit tests for the merge table | 1 d |
| 4 | Settings UI: list, toggle, add/edit, per-row and test-all, warnings | 1.5 d |
| 5 | Drawer: show per-endpoint results under the Student ID | 0.5 d |
| 6 | Docs: plan §6 rule 3, `.env.example` note that the env URL is now only a bootstrap value | 0.25 d |

**≈ 4.75 dev-days.** Steps 1–3 are independently shippable: with two rows in the table the
service already fans out, before any UI exists.

---

## 9. Decisions needed

1. **Merge rule** — A (any Yes verifies, recommended) or B (primary wins)?
2. **Is "primary" needed in v1**, or is "any active" enough? It only matters under B, and for
   choosing which `canvasId` to keep when both verify.
3. **Should the old single-endpoint settings be deleted** in migration 005, or left for rollback
   (recommended: left)?
4. **Retry policy** — keep one retry per endpoint, or retry only the primary to avoid doubling
   calls to a flaky test flow?
