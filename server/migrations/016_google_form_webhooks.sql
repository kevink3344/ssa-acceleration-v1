-- 016_google_form_webhooks.sql
-- Google Forms webhook registry: one row per registered form, holding the
-- details shown on its Settings page and the per-form test settings.
--
--   name         — display name (e.g. "Standard 2027", "Track 4 2027")
--   base_url     — the webhook URL the Apps Script posts to
--   form_key     — the key the Apps Script sends in the payload (ssa-standard,
--                  ssa-track4, …); unique so a form has one registry row
--   is_active    — whether the form is currently accepting responses
--
-- The shared secret stays in the GOOGLE_FORMS_WEBHOOK_SECRET App Setting (one
-- secret for all forms); it is not stored per row.

CREATE TABLE dbo.google_form_webhooks (
  id         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_google_form_webhooks PRIMARY KEY,
  name       NVARCHAR(200) NOT NULL,
  base_url   NVARCHAR(500) NULL,
  form_key   NVARCHAR(60)  NOT NULL,
  is_active  BIT           NOT NULL CONSTRAINT DF_gfw_active DEFAULT 1,
  created_at DATETIME2(3)  NOT NULL CONSTRAINT DF_gfw_created DEFAULT SYSUTCDATETIME(),
  updated_at DATETIME2(3)  NOT NULL CONSTRAINT DF_gfw_updated DEFAULT SYSUTCDATETIME()
);

CREATE UNIQUE INDEX UX_gfw_form_key ON dbo.google_form_webhooks (form_key);

-- Seed one row per registered form so the Settings list is never empty.
INSERT INTO dbo.google_form_webhooks (name, form_key, is_active)
SELECT f.name, f.form_key, CASE WHEN f.status = 'published' THEN 1 ELSE 0 END
FROM dbo.forms f
WHERE NOT EXISTS (SELECT 1 FROM dbo.google_form_webhooks g WHERE g.form_key = f.form_key);
