-- 022_exception_windows.sql
-- Staff-created exception windows (e.g. student transfers) that make a request
-- "within window" even though it arrived outside the yearly standard/Track 4 dates.
-- Exception windows apply to every school (no school scoping).

CREATE TABLE dbo.exception_windows (
  id                 INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_exception_windows PRIMARY KEY,
  name               NVARCHAR(120)     NOT NULL,
  school_year        NVARCHAR(9)       NOT NULL,
  opens_at           DATETIME2(3)      NOT NULL,
  closes_at          DATETIME2(3)      NOT NULL,
  is_active          BIT               NOT NULL CONSTRAINT DF_ew_active DEFAULT 1,
  notes              NVARCHAR(500)     NULL,
  created_by_user_id INT               NULL CONSTRAINT FK_exception_windows_created_by REFERENCES dbo.users (id),
  created_at         DATETIME2(3)      NOT NULL CONSTRAINT DF_ew_created DEFAULT SYSUTCDATETIME(),
  updated_at         DATETIME2(3)      NOT NULL CONSTRAINT DF_ew_updated DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_ew_dates CHECK (closes_at > opens_at),
  CONSTRAINT CK_ew_year CHECK (school_year LIKE '[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]')
);
CREATE INDEX IX_ew_year ON dbo.exception_windows (school_year, is_active);

-- Which exception window made a submission "within window" (NULL when the
-- normal yearly window applied, or the record is outside window).
ALTER TABLE dbo.submissions
  ADD exception_window_id INT NULL CONSTRAINT FK_submissions_exception_window
      REFERENCES dbo.exception_windows (id);
