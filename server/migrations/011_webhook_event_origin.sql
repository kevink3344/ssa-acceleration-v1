-- 011_webhook_event_origin.sql
-- Distinguishes where a webhook attempt came from, since both a Google Form
-- submission (via the Apps Script) and a direct API call (curl, Postman, the
-- Apps Script's testWebhook(), the admin test button) hit the same endpoint.
--
-- origin values:
--   'form'    - the Apps Script posting a real Google Forms response
--   'api'     - a direct API call (no Google item_id metadata / non-Apps-Script UA)
--   'test'    - the admin "Send test webhook" button (POST /api/webhook/google/test)
--   'replay'  - an admin replay of an earlier event
--   'unknown' - not yet classified (legacy rows before this migration)
--
-- The column is nullable with a default of 'unknown' so the migration is safe
-- on existing data; the server classifies new rows on insert.

-- The runner sends this file as a single batch, so the backfill cannot
-- reference the column added above (SQL Server validates names at compile
-- time). The backfill is dynamic so it runs after the ALTER.
IF COL_LENGTH('dbo.webhook_events', 'origin') IS NULL
  ALTER TABLE dbo.webhook_events ADD origin NVARCHAR(20) NOT NULL CONSTRAINT DF_we_origin DEFAULT 'unknown';

EXEC sp_executesql N'
  -- Backfill legacy rows from the signals that were already stored:
  -- Apps Script requests carry a Google-Apps-Script User-Agent and a payload
  -- whose answers each have a Google item_id.
  UPDATE dbo.webhook_events
  SET origin = CASE
    WHEN user_agent LIKE ''%Google-Apps-Script%'' THEN ''form''
    WHEN payload_raw LIKE ''%"item_id"%'' THEN ''form''
    WHEN payload_raw IS NOT NULL THEN ''api''
    ELSE ''unknown''
  END
  WHERE origin = ''unknown'';
';
