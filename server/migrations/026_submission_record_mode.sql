-- 026_submission_record_mode.sql
-- Test records: submissions created for testing/demo are hidden from staff once
-- the app goes live, but SSA administrators can still see them.
--
-- `record_mode` is NULL (or 'production') for real records and 'test' for
-- test/demo records. Production rows carry no meaningful value: only test rows
-- are labelled. The API degrades gracefully when this column is missing
-- (a missing column reads as "no test records exist").
--
-- Applied manually for now (npm run migrate targets dev; prod is applied by hand).
-- Backfill: mark every record created before go-live (2027-01-01) as 'test'.

ALTER TABLE dbo.submissions
  ADD record_mode NVARCHAR(10) NULL
      CONSTRAINT DF_submissions_mode DEFAULT 'production'
      CONSTRAINT CK_submissions_mode CHECK (record_mode IN ('production', 'test'));

CREATE INDEX IX_submissions_mode ON dbo.submissions (record_mode) WHERE deleted_at IS NULL;
