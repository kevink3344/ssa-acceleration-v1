-- 008_webhook_events.sql
-- Log-first record of every inbound Google Forms webhook attempt (and replays).
-- Written BEFORE validation so rejected attempts (bad secret, malformed body,
-- unknown/unpublished form) are visible in Admin -> Webhook Log.
-- No foreign keys on purpose: a payload may arrive for a form that does not
-- exist or is unpublished, and the log must still record it.

CREATE TABLE dbo.webhook_events (
  id            INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_webhook_events PRIMARY KEY,
  source        NVARCHAR(30)  NOT NULL CONSTRAINT DF_we_source DEFAULT 'google',
  received_at   DATETIME2(3)  NOT NULL CONSTRAINT DF_we_received DEFAULT SYSUTCDATETIME(),
  remote_ip     NVARCHAR(64)  NULL,
  user_agent    NVARCHAR(200) NULL,
  auth_result   NVARCHAR(20)  NOT NULL CONSTRAINT DF_we_auth DEFAULT 'ok',
  status        NVARCHAR(20)  NOT NULL,
  http_status   INT           NOT NULL,
  error_code    NVARCHAR(40)  NULL,
  error         NVARCHAR(MAX) NULL,
  form_id       INT           NULL,
  submission_id INT           NULL,
  public_id     NVARCHAR(64)  NULL,
  payload_raw   NVARCHAR(MAX) NULL,
  payload_bytes INT           NULL,
  payload_hash  NVARCHAR(64)  NULL,
  replay_of     INT           NULL,
  replayed_by   INT           NULL,
  CONSTRAINT CK_we_status CHECK (status IN ('succeeded', 'failed')),
  CONSTRAINT CK_we_auth CHECK (auth_result IN ('ok', 'invalid', 'missing'))
);
CREATE INDEX IX_we_received ON dbo.webhook_events (received_at DESC);
CREATE INDEX IX_we_status ON dbo.webhook_events (status, received_at DESC);
CREATE INDEX IX_we_form ON dbo.webhook_events (form_id, received_at DESC);
CREATE INDEX IX_we_replay_of ON dbo.webhook_events (replay_of);
