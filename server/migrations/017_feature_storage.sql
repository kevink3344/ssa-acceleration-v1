-- 017_feature_storage.sql
-- Generic feature storage: two tables replace "one table per feature".
--
--   feature_schemas — one row per feature: a small JSON descriptor of what a
--                     record looks like (fields, types, identity, caps).
--   feature_values  — one row per record: a JSON payload validated against
--                     that descriptor, optionally scoped to an owner and/or
--                     an opaque partition key.
--
-- No foreign key between feature_values.schema_id and feature_schemas.id:
-- enforced in the application, and a schema is never deleted (deactivate it
-- instead) so its values are never orphaned.
--
-- Identity, filtering and ordering are done in the application: nothing inside
-- data_json is queryable in SQL.

CREATE TABLE dbo.feature_schemas (
  id           NVARCHAR(64)   NOT NULL CONSTRAINT PK_feature_schemas PRIMARY KEY,
  feature_key  NVARCHAR(64)   NOT NULL,
  name         NVARCHAR(128)  NOT NULL,
  description  NVARCHAR(255)  NULL,
  version      INT            NOT NULL CONSTRAINT DF_feature_schemas_version DEFAULT 1,
  schema_json  NVARCHAR(MAX)  NOT NULL,
  is_active    BIT            NOT NULL CONSTRAINT DF_feature_schemas_active DEFAULT 1,
  created_by   NVARCHAR(64)   NULL,
  created_at   DATETIME2(3)   NOT NULL CONSTRAINT DF_feature_schemas_created DEFAULT SYSUTCDATETIME(),
  updated_at   DATETIME2(3)   NOT NULL CONSTRAINT DF_feature_schemas_updated DEFAULT SYSUTCDATETIME()
);

CREATE UNIQUE INDEX UX_feature_schemas_key ON dbo.feature_schemas (feature_key);

CREATE TABLE dbo.feature_values (
  id          NVARCHAR(64)   NOT NULL CONSTRAINT PK_feature_values PRIMARY KEY,
  schema_id   NVARCHAR(64)   NOT NULL,
  owner_id    NVARCHAR(64)   NULL,
  scope_key   NVARCHAR(255)  NULL,
  data_json   NVARCHAR(MAX)  NOT NULL,
  is_active   BIT            NOT NULL CONSTRAINT DF_feature_values_active DEFAULT 1,
  created_at  DATETIME2(3)   NOT NULL CONSTRAINT DF_feature_values_created DEFAULT SYSUTCDATETIME(),
  updated_at  DATETIME2(3)   NOT NULL CONSTRAINT DF_feature_values_updated DEFAULT SYSUTCDATETIME()
);

-- Reads are always "values for one schema, optionally by owner/scope, live only",
-- so every index leads with schema_id.
CREATE INDEX IX_feature_values_schema ON dbo.feature_values (schema_id, is_active);
CREATE INDEX IX_feature_values_owner ON dbo.feature_values (schema_id, owner_id);
CREATE INDEX IX_feature_values_scope ON dbo.feature_values (schema_id, scope_key);
CREATE INDEX IX_feature_values_schema_scope ON dbo.feature_values (schema_id, scope_key, owner_id);
