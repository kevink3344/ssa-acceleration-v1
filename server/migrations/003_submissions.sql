-- 003_submissions.sql
-- SSA requests, their comments, and the Google Forms registry.

-- A form_key is what the Apps Script sends; it ties a Google Form to a school
-- year and a calendar scope so the right window is applied.
CREATE TABLE dbo.forms (
  id              INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_forms PRIMARY KEY,
  form_key        NVARCHAR(60)      NOT NULL,
  name            NVARCHAR(200)     NOT NULL,
  school_year     NVARCHAR(9)       NOT NULL,
  calendar_scope  NVARCHAR(20)      NOT NULL CONSTRAINT DF_forms_scope DEFAULT 'standard',
  status          NVARCHAR(20)      NOT NULL CONSTRAINT DF_forms_status DEFAULT 'published',
  submission_seq  INT               NOT NULL CONSTRAINT DF_forms_seq DEFAULT 0,
  created_at      DATETIME2(3)      NOT NULL CONSTRAINT DF_forms_created DEFAULT SYSUTCDATETIME(),
  updated_at      DATETIME2(3)      NOT NULL CONSTRAINT DF_forms_updated DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_forms_scope CHECK (calendar_scope IN ('standard', 'track4')),
  CONSTRAINT CK_forms_status CHECK (status IN ('published', 'unpublished'))
);
CREATE UNIQUE INDEX UX_forms_key ON dbo.forms (form_key);

CREATE TABLE dbo.submissions (
  id                    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_submissions PRIMARY KEY,
  public_id             NVARCHAR(32)      NOT NULL,
  form_id               INT               NULL CONSTRAINT FK_submissions_form REFERENCES dbo.forms (id),
  form_key              NVARCHAR(60)      NULL,

  school_id             INT               NULL CONSTRAINT FK_submissions_school REFERENCES dbo.schools (id),
  school_name_raw       NVARCHAR(200)     NOT NULL,
  school_match_method   NVARCHAR(20)      NOT NULL CONSTRAINT DF_submissions_match DEFAULT 'unresolved',
  school_match_confidence DECIMAL(4,3)    NULL,

  school_year           NVARCHAR(9)       NOT NULL,
  calendar_type         NVARCHAR(30)      NOT NULL,
  calendar_group        NVARCHAR(20)      NOT NULL CONSTRAINT DF_submissions_calgroup DEFAULT 'standard',
  school_level          NVARCHAR(100)     NULL,

  student_first_name    NVARCHAR(100)     NOT NULL,
  student_last_name     NVARCHAR(100)     NOT NULL,
  student_grade_level   NVARCHAR(10)      NULL,
  student_id            NVARCHAR(20)      NOT NULL,
  student_canvas_id     NVARCHAR(40)      NULL,
  student_id_verified   NVARCHAR(20)      NOT NULL CONSTRAINT DF_submissions_verified DEFAULT 'unverified',
  student_id_checked_at DATETIME2(3)      NULL,
  student_id_check_error NVARCHAR(300)    NULL,

  parent_name           NVARCHAR(200)     NOT NULL,
  email                 NVARCHAR(256)     NOT NULL,
  request_area          NVARCHAR(10)      NOT NULL,
  homeroom_teacher      NVARCHAR(200)     NULL,

  is_duplicate          BIT               NOT NULL CONSTRAINT DF_submissions_dup DEFAULT 0,
  duplicate_of_id       INT               NULL,
  window_status         NVARCHAR(20)      NOT NULL CONSTRAINT DF_submissions_window DEFAULT 'within',
  window_id             INT               NULL CONSTRAINT FK_submissions_window REFERENCES dbo.submission_windows (id),

  received_at           DATETIME2(3)      NOT NULL CONSTRAINT DF_submissions_received DEFAULT SYSUTCDATETIME(),
  source                NVARCHAR(20)      NOT NULL CONSTRAINT DF_submissions_source DEFAULT 'google_form',
  created_by_user_id    INT               NULL,

  -- NULL means "not yet reviewed" — never default to No.
  qualified             NVARCHAR(10)      NULL,
  qualified_at          DATETIME2(3)      NULL,
  qualified_by_user_id  INT               NULL,
  parent_permission     NVARCHAR(10)      NULL,
  current_placement     NVARCHAR(300)     NULL,
  additional_information NVARCHAR(MAX)    NULL,

  row_version           ROWVERSION        NOT NULL,
  deleted_at            DATETIME2(3)      NULL,
  created_at            DATETIME2(3)      NOT NULL CONSTRAINT DF_submissions_created DEFAULT SYSUTCDATETIME(),
  updated_at            DATETIME2(3)      NOT NULL CONSTRAINT DF_submissions_updated DEFAULT SYSUTCDATETIME(),

  CONSTRAINT CK_submissions_qualified CHECK (qualified IN ('yes', 'no') OR qualified IS NULL),
  CONSTRAINT CK_submissions_permission CHECK (parent_permission IN ('yes', 'no') OR parent_permission IS NULL),
  CONSTRAINT CK_submissions_area CHECK (request_area IN ('Math', 'ELA')),
  CONSTRAINT CK_submissions_verified CHECK (student_id_verified IN ('verified', 'invalid', 'unverified', 'error')),
  CONSTRAINT CK_submissions_window CHECK (window_status IN ('within', 'outside')),
  CONSTRAINT CK_submissions_source CHECK (source IN ('google_form', 'manual')),
  CONSTRAINT CK_submissions_calgroup CHECK (calendar_group IN ('standard', 'track4')),
  CONSTRAINT CK_submissions_match CHECK (school_match_method IN ('exact', 'alias', 'fuzzy', 'manual', 'unresolved'))
);

CREATE UNIQUE INDEX UX_submissions_public_id ON dbo.submissions (public_id);
CREATE INDEX IX_submissions_school ON dbo.submissions (school_id, received_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IX_submissions_year ON dbo.submissions (school_year, received_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IX_submissions_dupe ON dbo.submissions (school_year, student_id, request_area);
CREATE INDEX IX_submissions_email ON dbo.submissions (email);
CREATE INDEX IX_submissions_window ON dbo.submissions (window_status) WHERE deleted_at IS NULL;

CREATE TABLE dbo.submission_comments (
  id            INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_submission_comments PRIMARY KEY,
  submission_id INT               NOT NULL CONSTRAINT FK_comments_submission REFERENCES dbo.submissions (id),
  user_id       INT               NULL CONSTRAINT FK_comments_user REFERENCES dbo.users (id),
  author_label  NVARCHAR(200)     NOT NULL,
  body          NVARCHAR(2000)    NOT NULL,
  created_at    DATETIME2(3)      NOT NULL CONSTRAINT DF_comments_created DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_comments_submission ON dbo.submission_comments (submission_id, created_at);

-- Register the 2027 standard form so the Apps Script can post to it.
IF NOT EXISTS (SELECT 1 FROM dbo.forms WHERE form_key = 'ssa-standard-2027')
  INSERT INTO dbo.forms (form_key, name, school_year, calendar_scope, status)
  VALUES ('ssa-standard-2027',
          'NEW - 2027 SSA Spring Testing Request (Leadership, Modified, Tracks 1-3, Traditional)',
          '2026-2027', 'standard', 'published');
