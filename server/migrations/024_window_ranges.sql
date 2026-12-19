-- 024_window_ranges.sql
-- Per-year window definitions, one row per named window (Standard, Track 4, ...).
-- A school year can have any number of named windows, each with its own dates
-- and the calendar types it covers. Replaces the two hard-coded pairs on
-- dbo.submission_windows (those columns are kept for now, unused after the switch).

CREATE TABLE dbo.submission_window_ranges (
  id                INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_submission_window_ranges PRIMARY KEY,
  window_id         INT               NOT NULL CONSTRAINT FK_swr_window REFERENCES dbo.submission_windows (id),
  school_year       NVARCHAR(9)       NOT NULL,
  name              NVARCHAR(80)      NOT NULL,
  calendar_types    NVARCHAR(400)     NOT NULL,   -- comma-separated, e.g. "Track 4"
  opens_at          DATETIME2(3)      NOT NULL,
  closes_at         DATETIME2(3)      NOT NULL,
  is_active         BIT               NOT NULL CONSTRAINT DF_swr_active DEFAULT 1,
  created_at        DATETIME2(3)      NOT NULL CONSTRAINT DF_swr_created DEFAULT SYSUTCDATETIME(),
  updated_at        DATETIME2(3)      NOT NULL CONSTRAINT DF_swr_updated DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_swr_dates CHECK (closes_at > opens_at),
  CONSTRAINT CK_swr_year CHECK (school_year LIKE '[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]')
);
CREATE INDEX IX_swr_year ON dbo.submission_window_ranges (school_year, is_active);

-- Backfill from the existing two pairs (only when a year has no ranges yet).
INSERT INTO dbo.submission_window_ranges (window_id, school_year, name, calendar_types, opens_at, closes_at)
SELECT w.id, w.school_year, 'Standard',
       'Traditional,Modified,Early College,Year Round,Track 1,Track 2,Track 3,Leadership',
       w.standard_opens, w.standard_closes
FROM dbo.submission_windows w
WHERE NOT EXISTS (SELECT 1 FROM dbo.submission_window_ranges r WHERE r.window_id = w.id);

INSERT INTO dbo.submission_window_ranges (window_id, school_year, name, calendar_types, opens_at, closes_at)
SELECT w.id, w.school_year, 'Track 4', 'Track 4', w.track4_opens, w.track4_closes
FROM dbo.submission_windows w
WHERE w.track4_opens IS NOT NULL AND w.track4_closes IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM dbo.submission_window_ranges r WHERE r.window_id = w.id AND r.name = 'Track 4'
  );

-- Which range a submission matched (NULL when outside the yearly window, or
-- when the exception window made it "within").
ALTER TABLE dbo.submissions
  ADD window_range_id INT NULL CONSTRAINT FK_submissions_window_range
      REFERENCES dbo.submission_window_ranges (id);
