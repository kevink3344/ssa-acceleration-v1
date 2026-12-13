-- 001_schools.sql
-- Canonical WCPSS school list, aliases learned from intake, and the review
-- queue for names that did not match confidently.

CREATE TABLE dbo.schools (
  id               INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_schools PRIMARY KEY,
  name             NVARCHAR(200)     NOT NULL,
  name_normalized  NVARCHAR(200)     NOT NULL,
  short_name       NVARCHAR(100)     NULL,
  school_code      NVARCHAR(20)      NULL,
  grade_span       NVARCHAR(20)      NULL,
  calendar         NVARCHAR(40)      NULL,
  is_track4        BIT               NOT NULL CONSTRAINT DF_schools_track4 DEFAULT 0,
  is_active        BIT               NOT NULL CONSTRAINT DF_schools_active DEFAULT 1,
  source           NVARCHAR(20)      NOT NULL CONSTRAINT DF_schools_source DEFAULT 'arcgis',
  created_at       DATETIME2(3)      NOT NULL CONSTRAINT DF_schools_created DEFAULT SYSUTCDATETIME(),
  updated_at       DATETIME2(3)      NOT NULL CONSTRAINT DF_schools_updated DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_schools_source CHECK (source IN ('arcgis', 'manual'))
);

-- Lower-cased in application code: the database collation is case-insensitive,
-- so we do not rely on it for uniqueness semantics.
CREATE UNIQUE INDEX UX_schools_name_normalized ON dbo.schools (name_normalized);
CREATE INDEX IX_schools_active ON dbo.schools (is_active) INCLUDE (name);
CREATE INDEX IX_schools_code ON dbo.schools (school_code) WHERE school_code IS NOT NULL;

CREATE TABLE dbo.school_aliases (
  id               INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_school_aliases PRIMARY KEY,
  school_id        INT               NOT NULL CONSTRAINT FK_school_aliases_school REFERENCES dbo.schools (id),
  alias            NVARCHAR(200)     NOT NULL,
  alias_normalized NVARCHAR(200)     NOT NULL,
  source           NVARCHAR(20)      NOT NULL CONSTRAINT DF_school_aliases_source DEFAULT 'manual',
  created_at       DATETIME2(3)      NOT NULL CONSTRAINT DF_school_aliases_created DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_school_aliases_source CHECK (source IN ('manual', 'auto', 'short_name'))
);

CREATE UNIQUE INDEX UX_school_aliases_normalized ON dbo.school_aliases (alias_normalized);
CREATE INDEX IX_school_aliases_school ON dbo.school_aliases (school_id);

CREATE TABLE dbo.school_match_reviews (
  id                  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_school_match_reviews PRIMARY KEY,
  raw_value           NVARCHAR(200)     NOT NULL,
  normalized          NVARCHAR(200)     NOT NULL,
  suggested_school_id INT               NULL CONSTRAINT FK_school_match_reviews_school REFERENCES dbo.schools (id),
  confidence          DECIMAL(4,3)      NOT NULL CONSTRAINT DF_school_match_reviews_conf DEFAULT 0,
  submission_id       INT               NULL,
  status              NVARCHAR(20)      NOT NULL CONSTRAINT DF_school_match_reviews_status DEFAULT 'pending',
  resolved_school_id  INT               NULL CONSTRAINT FK_school_match_reviews_resolved REFERENCES dbo.schools (id),
  resolved_by_user_id INT               NULL,
  resolved_at         DATETIME2(3)      NULL,
  created_at          DATETIME2(3)      NOT NULL CONSTRAINT DF_school_match_reviews_created DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_school_match_reviews_status CHECK (status IN ('pending', 'resolved', 'ignored'))
);

CREATE INDEX IX_school_match_reviews_status ON dbo.school_match_reviews (status, created_at DESC);
CREATE INDEX IX_school_match_reviews_normalized ON dbo.school_match_reviews (normalized);
