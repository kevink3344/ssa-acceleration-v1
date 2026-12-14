-- 005_student_id_webhooks.sql
-- Multiple Student ID validation endpoints (e.g. Production and Test), each
-- with its own active toggle, plus a per-attempt record of what each endpoint
-- answered. The old single-endpoint settings rows are left in place so a
-- rollback still works; the service ignores them once this table has rows.

CREATE TABLE dbo.student_id_webhooks (
  id                INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_student_id_webhooks PRIMARY KEY,
  name              NVARCHAR(100)     NOT NULL,
  url               NVARCHAR(2000)    NOT NULL,
  timeout_ms        INT               NOT NULL CONSTRAINT DF_siw_timeout DEFAULT 10000,
  auth_header       NVARCHAR(100)     NULL,
  auth_value_enc    NVARCHAR(MAX)     NULL,   -- AES-256-GCM, same helper as the settings table
  is_active         BIT               NOT NULL CONSTRAINT DF_siw_active DEFAULT 1,
  sort_order        INT               NOT NULL CONSTRAINT DF_siw_order DEFAULT 0,
  last_checked_at   DATETIME2(3)      NULL,
  last_check_ok     BIT               NULL,
  last_check_status INT               NULL,
  last_check_ms     INT               NULL,
  created_at        DATETIME2(3)      NOT NULL CONSTRAINT DF_siw_created DEFAULT SYSUTCDATETIME(),
  updated_at        DATETIME2(3)      NOT NULL CONSTRAINT DF_siw_updated DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_siw_timeout CHECK (timeout_ms BETWEEN 1000 AND 60000)
);
CREATE UNIQUE INDEX UX_siw_name ON dbo.student_id_webhooks (name);

CREATE TABLE dbo.student_id_checks (
  id            BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_student_id_checks PRIMARY KEY,
  submission_id INT               NOT NULL CONSTRAINT FK_sic_submission REFERENCES dbo.submissions (id),
  webhook_id    INT               NULL CONSTRAINT FK_sic_webhook REFERENCES dbo.student_id_webhooks (id),
  webhook_name  NVARCHAR(100)     NOT NULL,   -- snapshot, survives a rename or delete
  status        NVARCHAR(20)      NOT NULL,   -- verified | invalid | error
  canvas_id     NVARCHAR(40)      NULL,
  latency_ms    INT               NULL,
  error         NVARCHAR(300)     NULL,
  checked_at    DATETIME2(3)      NOT NULL CONSTRAINT DF_sic_checked DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_sic_status CHECK (status IN ('verified', 'invalid', 'error'))
);
CREATE INDEX IX_sic_submission ON dbo.student_id_checks (submission_id, checked_at DESC);
CREATE INDEX IX_sic_webhook ON dbo.student_id_checks (webhook_id, checked_at DESC);

-- Backfill: the single endpoint configured in dbo.settings becomes "Production".
IF NOT EXISTS (SELECT 1 FROM dbo.student_id_webhooks)
  INSERT INTO dbo.student_id_webhooks (name, url, timeout_ms, auth_header, auth_value_enc, is_active, sort_order)
  SELECT TOP 1
         'Production',
         s.setting_value,
         COALESCE((SELECT TRY_CAST(setting_value AS INT) FROM dbo.settings WHERE setting_key = 'student_id_timeout_ms'), 10000),
         (SELECT setting_value FROM dbo.settings WHERE setting_key = 'student_id_auth_header'),
         (SELECT setting_value FROM dbo.settings WHERE setting_key = 'student_id_auth_value'),
         1,
         0
  FROM dbo.settings s
  WHERE s.setting_key = 'student_id_webhook_url'
    AND s.setting_value IS NOT NULL
    AND LTRIM(RTRIM(s.setting_value)) <> '';
