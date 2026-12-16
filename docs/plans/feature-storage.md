# Feature Storage — portable setup guide

> **Status:** Implemented in HR Reporting (MySQL/MariaDB, Turso/SQLite, and an
> in-memory fixture store).
> **Purpose:** A copy-pasteable recipe for replicating the generic
> `feature_schemas` + `feature_values` store in another project: the two table
> schemas, the runtime contract they imply, and the setup steps in order.
> **Design background (this repo):** `docs/plans/future-features.md` §3–§6 and
> the `.skills/feature-storage-no-ddl/SKILL.md` skill.

---

## 1. What it is, in one paragraph

Two generic tables replace "one table per feature". `feature_schemas` holds one
row per **feature** — a small JSON descriptor of what a record looks like
(fields, types, identity, caps). `feature_values` holds one row per **record** —
a JSON payload validated against that descriptor, optionally scoped to an owner
and/or an opaque partition key. A new setting, list, preference or config
becomes **one row in `feature_schemas`** instead of a `CREATE TABLE` and a
hand-written validator.

The reason it exists in HR Reporting: the application's database user holds DML
grants but **no DDL grants** (`CREATE TABLE` / `ALTER TABLE` fail), so a new
table is a DBA ticket. Feature storage is the sanctioned way to ship a
config-shaped feature without one. Adopt it in another project for the same
reason — or simply to avoid writing a near-identical table, validator and CRUD
route for every small feature.

**What it is not:** an arbitrary document database. Records are small, scalar
config rows; nothing inside `data_json` is queryable in SQL, so identity,
filtering and ordering are done in the application. If you need to `WHERE` on a
field or join on it, it belongs in a real column or a real table.

---

## 2. The two tables

### 2.1 MySQL / MariaDB (5.5-safe)

MariaDB 5.5 has no `JSON` type and no `DATETIME(3)`, so payloads are `LONGTEXT`
and timestamps are plain `DATETIME` supplied by the application on every write.
Column names avoid the reserved words `key` and `value`.

```sql
CREATE TABLE IF NOT EXISTS feature_schemas (
  id           VARCHAR(64) PRIMARY KEY,
  feature_key  VARCHAR(64) NOT NULL,
  name         VARCHAR(128) NOT NULL,
  description  VARCHAR(255) NULL,
  version      INT NOT NULL DEFAULT 1,
  schema_json  LONGTEXT NOT NULL,
  is_active    TINYINT(1) NOT NULL DEFAULT 1,
  created_by   VARCHAR(64) NULL,
  created_at   DATETIME NOT NULL,
  updated_at   DATETIME NOT NULL
);

CREATE UNIQUE INDEX idx_feature_schemas_key ON feature_schemas (feature_key);

CREATE TABLE IF NOT EXISTS feature_values (
  id          VARCHAR(64) PRIMARY KEY,
  schema_id   VARCHAR(64) NOT NULL,
  owner_id    VARCHAR(64) NULL,
  scope_key   VARCHAR(255) NULL,
  data_json   LONGTEXT NOT NULL,
  is_active   TINYINT(1) NOT NULL DEFAULT 1,
  created_at  DATETIME NOT NULL,
  updated_at  DATETIME NOT NULL
);

-- Reads are always "values for one schema, optionally by owner/scope, live only",
-- so every index leads with schema_id.
CREATE INDEX idx_feature_values_schema       ON feature_values (schema_id, is_active);
CREATE INDEX idx_feature_values_owner        ON feature_values (schema_id, owner_id);
CREATE INDEX idx_feature_values_scope        ON feature_values (schema_id, scope_key);
CREATE INDEX idx_feature_values_schema_scope ON feature_values (schema_id, scope_key, owner_id);
```

Notes:

- **No foreign key** between `feature_values.schema_id` and `feature_schemas.id`.
  It is enforced in the application (and a schema is never deleted — see §4.3).
- MariaDB 5.5 has no `CREATE INDEX IF NOT EXISTS`; re-running a `CREATE INDEX`
  that already exists raises the harmless `Duplicate key name`.
- The app user needs `SELECT, INSERT, UPDATE, DELETE` on both tables:
  ```sql
  GRANT SELECT, INSERT, UPDATE, DELETE ON `reporting`.`feature_schemas` TO 'app_user'@'%';
  GRANT SELECT, INSERT, UPDATE, DELETE ON `reporting`.`feature_values`  TO 'app_user'@'%';
  ```

### 2.2 SQLite / Turso twin

Same columns, SQLite types, and a default on the timestamps (a defaulted insert
is strictly more permissive than MySQL's app-supplied one). Keep the columns
`TEXT` rather than a JSON type so a row can move between the two dialects
unchanged.

```sql
CREATE TABLE IF NOT EXISTS feature_schemas (
  id           TEXT PRIMARY KEY,
  feature_key  TEXT NOT NULL,
  name         TEXT NOT NULL,
  description  TEXT,
  version      INTEGER NOT NULL DEFAULT 1,
  schema_json  TEXT NOT NULL,
  is_active    INTEGER NOT NULL DEFAULT 1,
  created_by   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_feature_schemas_key ON feature_schemas (feature_key);

CREATE TABLE IF NOT EXISTS feature_values (
  id          TEXT PRIMARY KEY,
  schema_id   TEXT NOT NULL,
  owner_id    TEXT,
  scope_key   TEXT,
  data_json   TEXT NOT NULL,
  is_active   INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_feature_values_schema       ON feature_values (schema_id, is_active);
CREATE INDEX IF NOT EXISTS idx_feature_values_owner        ON feature_values (schema_id, owner_id);
CREATE INDEX IF NOT EXISTS idx_feature_values_scope        ON feature_values (schema_id, scope_key);
CREATE INDEX IF NOT EXISTS idx_feature_values_schema_scope ON feature_values (schema_id, scope_key, owner_id);
```

### 2.3 Column meanings

| Table | Column | Meaning |
|---|---|---|
| `feature_schemas` | `feature_key` | Stable machine key, `lower_snake_case`, unique. Never renamed once records exist. |
| | `schema_json` | The descriptor (§3). Validated on read; a corrupt descriptor degrades to `{ fields: [] }` rather than throwing. |
| | `version` | Bumped when the field list changes. Purely informational today; `ensureSchema` reconciles on start-up. |
| | `is_active` | Soft-disable a feature without deleting its rows. |
| `feature_values` | `schema_id` | Points at `feature_schemas.id`. |
| | `owner_id` | User id for a per-user record; `NULL` for a system / org-wide / per-role record. |
| | `scope_key` | Opaque partition key (e.g. a school or report id). One string, not N columns, so every feature shares the table. |
| | `data_json` | The record payload, validated against `schema_json` in the application. |
| | `is_active` | Soft delete / pause. Reads default to live rows only. |

### 2.4 Charset — read before storing non-ASCII

The HR Reporting database is `latin1 / latin1_swedish_ci` and the server runs
non-strict, so characters outside cp1252 (CJK, emoji, ✓) are replaced with `?`
**silently** on write into `LONGTEXT`. A fresh project should create both tables
`utf8mb4` (or convert the database) if any payload can carry non-Latin text:

```sql
ALTER TABLE feature_schemas CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE feature_values  CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

---

## 3. The schema descriptor (`schema_json`)

`schema_json` holds a deliberately small descriptor — not full JSON Schema —
just enough to build a validator and a default value.

```json
{
  "fields": [
    { "key": "recordKey", "type": "string",  "required": true, "max": 64 },
    { "key": "organization", "type": "string", "required": true, "max": 255 },
    { "key": "columns", "type": "json", "default": [] },
    { "key": "cadence", "type": "enum", "values": ["daily", "weekly"], "default": "daily" },
    { "key": "at", "type": "integer", "required": true, "min": 0 }
  ],
  "uniqueBy": ["recordKey"],
  "maxPerOwner": 10,
  "scope": { "key": "organization", "label": "School" }
}
```

### 3.1 Field types

| `type` | Validator | Notes |
|---|---|---|
| `string` | `z.string()` | Optional `min`/`max` (length), `pattern` (regex). |
| `integer` | `z.number().int()` | Optional `min`/`max` (value). |
| `number` | `z.number()` | Optional `min`/`max`. |
| `boolean` | `z.boolean()` | |
| `json` | array or object | For arrays/objects. Scalars belong in the other types. |
| `enum` | `z.enum(values)` | `values` is required and non-empty. |
| `datetime` | `YYYY-MM-DD` or `YYYY-MM-DD HH:MM(:SS)` | Accepts `T` or space separator. |

Each field also accepts `required` (default false), `nullable`, and `default`
(a default makes the field optional on input). Unknown keys in a payload are
stripped, so a record written before a field was dropped still validates.

### 3.2 Descriptor-level keys

| Key | Meaning |
|---|---|
| `fields` | The field list (at least one). |
| `uniqueBy` | Fields forming a record's identity. Omit for an append-only log. |
| `maxPerOwner` | Cap on live records **per owner** across the whole feature. The tail past the cap is hard-deleted on write. |
| `scope` | Documentation/UI label for what `scope_key` holds. |

### 3.3 Conventions that matter

- **Always include an `at` epoch-ms integer field.** MySQL `DATETIME` is
  second-precision, so two writes in the same second tie and list order becomes
  arbitrary; sort on `at`.
- **Give every record a client-computable `recordKey`** and set
  `uniqueBy: ['recordKey']` for anything that should replace rather than append.
  Identity is compared in JavaScript (see §5.2), so it must be a plain field.
- **Store arrays/objects as `json`** (or a JSON string in a `string` field) —
  fields are scalar-typed.
- **Never rename or remove** a `featureKey` or field without a data migration;
  add fields as `nullable` or with a `default` and bump `version`.

---

## 4. Setup in another project

The reference implementation is three files in HR Reporting:
`src/feature-schema.ts` (types + validator), `src/feature-storage.ts` (the shared
SQL), and `src/feature-values.ts` (validate → upsert → prune). Port them in that
order; they have no dependency on anything else in that repo except a
`newId()`/`nowIso()` helper.

### 4.1 Step 1 — create the tables

Run §2.1 (or §2.2) once as a user with DDL rights. In HR Reporting the full
files are `docs/sql/feature-storage.mysql.sql` and
`docs/data/turso/feature-storage.sql`; the Turso twin is applied with:

```
npx tsx scripts/apply-turso-sql.mts docs/data/turso/feature-storage.sql
```

### 4.2 Step 2 — the runtime contract

`buildFeatureStorage(adapter)` is one implementation shared by every data
source. The adapter is the only per-database code:

```ts
type FeatureStorageAdapter = {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<number>; // affected rows
  nullSafeEquals: string; // MySQL '<=>'  |  SQLite 'IS'
};
```

The `nullSafeEquals` is load-bearing: `owner_id = NULL` is never true in SQL, so
an ownerless record could not be found by the very parameter that identifies it.
MySQL spells it `<=>`, SQLite spells it `IS`.

The repository interface it implements:

```ts
interface FeatureStorageRepository {
  listSchemas(): Promise<FeatureSchema[]>;
  getSchemaByKey(featureKey: string): Promise<FeatureSchema | null>;
  createSchema(input: FeatureSchemaInput, createdBy?: string | null): Promise<FeatureSchema>;
  ensureSchema(input: FeatureSchemaInput, createdBy?: string | null): Promise<FeatureSchema>;
  updateSchema(id: string, patch: FeatureSchemaUpdate): Promise<FeatureSchema | null>;
  listValues(schemaId: string, query?: FeatureValueQuery): Promise<FeatureValue[]>;
  getValue(id: string): Promise<FeatureValue | null>;
  createValue(input: FeatureValueInput): Promise<FeatureValue>;
  updateValue(id: string, patch: FeatureValueUpdate): Promise<FeatureValue | null>;
  deleteValue(id: string, ownerId?: string | null): Promise<boolean>;
  clearValues(schemaId: string, ownerId: string): Promise<number>;
}
```

`listValues` filters by `schema_id`, optionally `owner_id` / `scope_key` (both
null-safe), excludes inactive rows unless `includeInactive`, and orders by
`updated_at DESC, id DESC`. `deleteValue` puts the ownership test in the `WHERE`
clause so another user's row is never even read.

### 4.3 Step 3 — register the features the app ships with

Keep a list of built-in feature definitions and call `ensureSchema` for each on
start-up. `ensureSchema` is idempotent: it inserts a missing schema, updates a
stale one in place, and **writes nothing** when the stored definition already
matches (so a restart does not churn `updated_at`). Failures are logged and
swallowed — a database whose tables are not created yet must not stop the
server.

```ts
export const FEATURE_DEFINITIONS: FeatureSchemaInput[] = [
  {
    featureKey: 'recent_searches',
    name: 'Recent searches',
    description: 'Per-user recent search filters, most recent first.',
    version: 1,
    definition: {
      uniqueBy: ['recordKey'],
      maxPerOwner: 8,
      fields: [
        { key: 'recordKey', type: 'string', required: true, max: 2000 },
        { key: 'total', type: 'integer', required: true, min: 0 },
        { key: 'at', type: 'integer', required: true, min: 0 }
      ]
    }
  }
];

export async function seedFeatureSchemas(storage: FeatureStorageRepository) {
  const failed: string[] = [];
  for (const definition of FEATURE_DEFINITIONS) {
    try { await storage.ensureSchema(definition, 'system'); }
    catch { failed.push(definition.featureKey); }
  }
  return { failed };
}
```

A schema is **never deleted** (the route answers `405`): deleting it would orphan
every value that points at it. Deactivate it (`is_active = 0`) to stop new
records without hiding what is stored.

### 4.4 Step 4 — the value operations

`upsertFeatureValue(storage, schema, { ownerId, scopeKey, data })`:

1. Validate `data` against the descriptor. On failure return
   `{ ok: false, error: 'FEATURE_VALIDATION_ERROR', issues }` listing **every**
   problem.
2. Compute the record key from `uniqueBy` (`featureRecordKey`). If a `uniqueBy`
   field is missing after validation, refuse — inserting would create a
   duplicate no later write could replace.
3. Find the existing row with the same record key **among the owner's rows,
   including inactive ones** (an inactive row is still that record, so a later
   write revives it). The match is done in JavaScript because the key lives
   inside `data_json`.
4. Update that row, or create a new one.
5. If the schema has `maxPerOwner`, hard-delete the owner's rows past the cap
   (newest first are kept). Pruning is a delete, not `is_active = 0`, so the
   dedupe read stays bounded forever.

`listFeatureValues(storage, schema, ownerId, { scopeKey, limit })` returns the
owner's live rows, newest first.

### 4.5 Step 5 — the HTTP routes

Two route groups, both already written in `src/app.ts` and reusable as-is:

| Method | Route | Who | Purpose |
|---|---|---|---|
| `GET` | `/api/feature-schemas` | admin | List registered schemas. |
| `GET` | `/api/feature-schemas/:featureKey` | admin | One schema, or 404. |
| `POST` | `/api/feature-schemas` | admin | Register a schema (409 if the key exists). |
| `PATCH` | `/api/feature-schemas/:featureKey` | admin | Edit the shape (never the key). |
| `DELETE` | `/api/feature-schemas/:featureKey` | admin | 405 — deactivate instead. |
| `GET` | `/api/feature-values/:featureKey` | caller | The caller's live records (`?scopeKey=&limit=`). |
| `POST` | `/api/feature-values/:featureKey` | caller | Upsert one record (validated). |
| `PATCH` | `/api/feature-values/:featureKey/:id` | caller | Update one of the caller's records. |
| `DELETE` | `/api/feature-values/:featureKey/:id` | caller | Delete one of the caller's records. |
| `DELETE` | `/api/feature-values/:featureKey` | caller | Clear all of the caller's records. |

Rules baked into the routes:

- **Owner is always the caller** (`callerId(request)`), never the request body.
- A value route for an unknown **or deactivated** schema is a 404 — an inactive
  schema is indistinguishable from a missing one to a client.
- A known id that belongs to another caller, or to another feature's schema, is
  a **404, not a 403** — it is never read to be rejected.
- `POST` upserts on `uniqueBy`; `PATCH` validates a replacement payload the same
  way and does not re-derive identity.
- **Degrade on a missing table**: reads answer empty, writes answer
  `503 FEATURE_STORAGE_NOT_READY`, so a pending migration disables the feature
  rather than breaking the page.

### 4.6 Step 6 — client helpers (optional)

For per-user data the client can compute `recordKey` and call the generic routes
directly (`client/src/api.ts`):

```ts
getFeatureValues(session, featureKey, { scopeKey?, limit? })
putFeatureValue(session, featureKey, data, scopeKey?)   // POST → upsert
deleteFeatureValue(session, featureKey, valueId)
clearFeatureValues(session, featureKey)
```

### 4.7 Org-wide and per-role data — a small repository

The generic routes are **owner-scoped to the caller**, so they cannot serve a
row that belongs to everyone (`owner_id = NULL`). For org-wide or per-role data,
write a small repository that reads with `ownerId: null` (see
`src/repositories/panel-configuration.ts` or `src/repositories/section-roles.ts`
in HR Reporting):

| Audience | How to store it | `owner_id` | `recordKey` |
|---|---|---|---|
| Per user | Generic routes | the caller | client-computed |
| Org-wide, one row | One row | `NULL` | constant, e.g. `'org'` |
| Org-wide, one row per parent | One row per parent | `NULL` | the parent id |
| Per role | One row per role set | `NULL` | the normalised role list, e.g. `'principal,school_staff'` |

- **Per-role is not an owner scope.** `owner_id` is never a role id. Encode the
  role set in `recordKey` (sort + de-dupe so the same set maps to the same row),
  validate role ids against the app's role list, and fall back to an org-wide
  default when none matches.
- **A missing row should mean "everyone"** (or the shipped default) when the
  feature controls visibility, so it stays additive and nothing needs
  back-filling.
- **"Reset to default" is a delete** of the row, so a later change to the
  shipped default takes effect with no migration.
- **Degrade, never crash**: a missing schema or table, or a corrupt JSON blob,
  returns the shipped default and logs — it does not throw.

---

## 5. Behaviours worth knowing before you copy it

| Behaviour | Why |
|---|---|
| Nothing inside `data_json` is queryable | MariaDB 5.5 has no JSON functions. Identity, filtering and ordering are done in the application. |
| Identity is matched in JavaScript | `featureRecordKey` joins the `uniqueBy` fields with a control character (`\u001f`) so two records cannot collide by accident. |
| `updated_at` ties on the same second | MySQL `DATETIME` is second-precision; sort on the payload's `at` field. |
| `maxPerOwner` is global per owner | It caps the owner's rows across the whole feature, not per parent. |
| `mysql2` returns `DATETIME` as a local-time `Date` | The storage layer formats the local components back to the `YYYY-MM-DD HH:MM:SS` text that was stored; `toISOString()` would shift every timestamp by the server's UTC offset. |
| A corrupt `schema_json` / `data_json` degrades | An unreadable descriptor becomes `{ fields: [] }`, an unreadable payload becomes `{}` — one bad row cannot take down a list. |
| `DELETE` a schema is refused | Deactivating is the supported operation; deleting would orphan its values. |

---

## 6. Checklist for a new feature in the ported store

- [ ] Add one entry to `FEATURE_DEFINITIONS` with `at`, `uniqueBy` (if records
      replace), and a `json` field for anything non-scalar.
- [ ] Decide the audience explicitly: per user (`owner_id = caller`), org-wide
      (`owner_id = NULL`), or per role (normalised role list in `recordKey`).
- [ ] Use the generic `/api/feature-values` routes for per-user data; write a
      small repository (all data sources pointing at the same storage) for
      org-wide / per-role data.
- [ ] Validate role ids against the app's role list; no free-text roles.
- [ ] Reads tolerate a missing schema/table and a corrupt payload.
- [ ] Clearing a setting deletes the row.
- [ ] Tests cover the round trip, the default/absent case, ownership isolation,
      and the missing-table degrade.

---

## 7. Where it lives in HR Reporting

| Concern | File |
|---|---|
| Descriptor types, validator, record key | `src/feature-schema.ts` |
| Shared SQL repository (`buildFeatureStorage`) | `src/feature-storage.ts` |
| Validate → upsert → prune, list | `src/feature-values.ts` |
| Built-in feature definitions + `seedFeatureSchemas` | `src/feature-definitions.ts` |
| HTTP routes | `src/app.ts` (`/api/feature-schemas`, `/api/feature-values`) |
| MySQL / Turso / fixture adapters | `src/repositories/{mysql,turso,fixture}-repository.ts` |
| Org-wide / per-role examples | `src/repositories/section-roles.ts`, `panel-configuration.ts` |
| MySQL DDL | `docs/sql/feature-storage.mysql.sql` |
| Turso DDL | `docs/data/turso/feature-storage.sql` |
| Design plan | `docs/plans/future-features.md` §3–§6 |
| How-to skill | `.skills/feature-storage-no-ddl/SKILL.md` |
| Tests | `src/feature-storage.test.ts` |
