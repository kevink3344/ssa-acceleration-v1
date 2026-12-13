-- 002_auth_windows.sql
-- Staff accounts, email verification / password reset tokens, per-year
-- submission windows, key/value settings, and the append-only audit trail.

CREATE TABLE dbo.users (
  id                  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_users PRIMARY KEY,
  email               NVARCHAR(256)     NOT NULL,
  email_normalized    NVARCHAR(256)     NOT NULL,
  password_hash       NVARCHAR(100)     NOT NULL,
  first_name          NVARCHAR(100)     NOT NULL,
  last_name           NVARCHAR(100)     NOT NULL,
  role                NVARCHAR(20)      NOT NULL CONSTRAINT DF_users_role DEFAULT 'school_staff',
  school_id           INT               NULL CONSTRAINT FK_users_school REFERENCES dbo.schools (id),
  status              NVARCHAR(20)      NOT NULL CONSTRAINT DF_users_status DEFAULT 'pending_email',
  email_verified_at   DATETIME2(3)      NULL,
  approved_at         DATETIME2(3)      NULL,
  approved_by_user_id INT               NULL,
  rejected_at         DATETIME2(3)      NULL,
  rejected_by_user_id INT               NULL,
  rejection_reason    NVARCHAR(500)     NULL,
  failed_login_count  INT               NOT NULL CONSTRAINT DF_users_failed DEFAULT 0,
  locked_until        DATETIME2(3)      NULL,
  last_login_at       DATETIME2(3)      NULL,
  created_at          DATETIME2(3)      NOT NULL CONSTRAINT DF_users_created DEFAULT SYSUTCDATETIME(),
  updated_at          DATETIME2(3)      NOT NULL CONSTRAINT DF_users_updated DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_users_role CHECK (role IN ('ssa_admin', 'ssa_staff', 'school_staff')),
  CONSTRAINT CK_users_status CHECK (status IN ('pending_email', 'pending_approval', 'active', 'rejected', 'disabled')),
  -- School staff must be tied to a school; SSA staff must not be.
  CONSTRAINT CK_users_school CHECK (
    (role = 'school_staff' AND school_id IS NOT NULL) OR
    (role <> 'school_staff' AND school_id IS NULL)
  )
);

CREATE UNIQUE INDEX UX_users_email_normalized ON dbo.users (email_normalized);
CREATE INDEX IX_users_status ON dbo.users (status, created_at DESC);
CREATE INDEX IX_users_school ON dbo.users (school_id) WHERE school_id IS NOT NULL;

-- Single-use tokens are stored hashed; the raw token only ever exists in the
-- link handed to the user.
CREATE TABLE dbo.email_verification_tokens (
  id         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_email_verification_tokens PRIMARY KEY,
  user_id    INT               NOT NULL CONSTRAINT FK_evt_user REFERENCES dbo.users (id),
  token_hash CHAR(64)          NOT NULL,
  expires_at DATETIME2(3)      NOT NULL,
  used_at    DATETIME2(3)      NULL,
  created_at DATETIME2(3)      NOT NULL CONSTRAINT DF_evt_created DEFAULT SYSUTCDATETIME()
);
CREATE UNIQUE INDEX UX_evt_token_hash ON dbo.email_verification_tokens (token_hash);
CREATE INDEX IX_evt_user ON dbo.email_verification_tokens (user_id, created_at DESC);

CREATE TABLE dbo.password_reset_tokens (
  id         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_password_reset_tokens PRIMARY KEY,
  user_id    INT               NOT NULL CONSTRAINT FK_prt_user REFERENCES dbo.users (id),
  token_hash CHAR(64)          NOT NULL,
  expires_at DATETIME2(3)      NOT NULL,
  used_at    DATETIME2(3)      NULL,
  created_at DATETIME2(3)      NOT NULL CONSTRAINT DF_prt_created DEFAULT SYSUTCDATETIME()
);
CREATE UNIQUE INDEX UX_prt_token_hash ON dbo.password_reset_tokens (token_hash);
CREATE INDEX IX_prt_user ON dbo.password_reset_tokens (user_id, created_at DESC);

-- Refresh tokens are rotated on every use; the hash lets us revoke a stolen one.
CREATE TABLE dbo.refresh_tokens (
  id         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_refresh_tokens PRIMARY KEY,
  user_id    INT               NOT NULL CONSTRAINT FK_rt_user REFERENCES dbo.users (id),
  token_hash CHAR(64)          NOT NULL,
  expires_at DATETIME2(3)      NOT NULL,
  revoked_at DATETIME2(3)      NULL,
  replaced_by_hash CHAR(64)    NULL,
  created_at DATETIME2(3)      NOT NULL CONSTRAINT DF_rt_created DEFAULT SYSUTCDATETIME()
);
CREATE UNIQUE INDEX UX_rt_token_hash ON dbo.refresh_tokens (token_hash);
CREATE INDEX IX_rt_user ON dbo.refresh_tokens (user_id, created_at DESC);

-- One row per school year. Rows are never deleted; closing a year is is_active = 0.
CREATE TABLE dbo.submission_windows (
  id                INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_submission_windows PRIMARY KEY,
  school_year       NVARCHAR(9)       NOT NULL,
  standard_opens    DATETIME2(3)      NOT NULL,
  standard_closes   DATETIME2(3)      NOT NULL,
  track4_opens      DATETIME2(3)      NOT NULL,
  track4_closes     DATETIME2(3)      NOT NULL,
  is_active         BIT               NOT NULL CONSTRAINT DF_sw_active DEFAULT 0,
  notes             NVARCHAR(500)     NULL,
  updated_by_user_id INT              NULL,
  created_at        DATETIME2(3)      NOT NULL CONSTRAINT DF_sw_created DEFAULT SYSUTCDATETIME(),
  updated_at        DATETIME2(3)      NOT NULL CONSTRAINT DF_sw_updated DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_sw_standard CHECK (standard_closes > standard_opens),
  CONSTRAINT CK_sw_track4 CHECK (track4_closes > track4_opens),
  CONSTRAINT CK_sw_year CHECK (school_year LIKE '[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]')
);
CREATE UNIQUE INDEX UX_sw_year ON dbo.submission_windows (school_year);
-- Exactly one active year.
CREATE UNIQUE INDEX UX_sw_single_active ON dbo.submission_windows (is_active) WHERE is_active = 1;

CREATE TABLE dbo.settings (
  setting_key NVARCHAR(100) NOT NULL CONSTRAINT PK_settings PRIMARY KEY,
  setting_value NVARCHAR(MAX) NULL,
  updated_by_user_id INT NULL,
  updated_at DATETIME2(3) NOT NULL CONSTRAINT DF_settings_updated DEFAULT SYSUTCDATETIME()
);

-- Append-only: the app never updates or deletes these rows.
CREATE TABLE dbo.audit_log (
  id            BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_audit_log PRIMARY KEY,
  actor_user_id INT               NULL,
  actor_label   NVARCHAR(200)     NOT NULL,
  action        NVARCHAR(60)      NOT NULL,
  entity_type   NVARCHAR(40)      NOT NULL,
  entity_id     NVARCHAR(40)      NULL,
  before_json   NVARCHAR(MAX)     NULL,
  after_json    NVARCHAR(MAX)     NULL,
  ip            NVARCHAR(64)      NULL,
  created_at    DATETIME2(3)      NOT NULL CONSTRAINT DF_audit_created DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_audit_created ON dbo.audit_log (created_at DESC);
CREATE INDEX IX_audit_entity ON dbo.audit_log (entity_type, entity_id, created_at DESC);
CREATE INDEX IX_audit_actor ON dbo.audit_log (actor_user_id, created_at DESC);

-- Seed the two known school years. 2026-2027 is active.
IF NOT EXISTS (SELECT 1 FROM dbo.submission_windows WHERE school_year = '2026-2027')
  INSERT INTO dbo.submission_windows
    (school_year, standard_opens, standard_closes, track4_opens, track4_closes, is_active, notes)
  VALUES
    ('2026-2027', '2027-01-04T08:00:00', '2027-01-22T23:59:59',
     '2027-01-25T08:00:00', '2027-02-12T23:59:59', 1, 'Spring SSA test request window');

IF NOT EXISTS (SELECT 1 FROM dbo.submission_windows WHERE school_year = '2027-2028')
  INSERT INTO dbo.submission_windows
    (school_year, standard_opens, standard_closes, track4_opens, track4_closes, is_active, notes)
  VALUES
    ('2027-2028', '2028-01-03T08:00:00', '2028-01-21T23:59:59',
     '2028-01-24T08:00:00', '2028-02-11T23:59:59', 0, 'Draft — confirm dates with SSA staff');
