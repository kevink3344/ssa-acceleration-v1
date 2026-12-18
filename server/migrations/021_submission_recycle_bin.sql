-- 021_submission_recycle_bin.sql
-- Recycle Bin for submissions. `deleted_at` (003_submissions.sql) already marks
-- a row as binned; these two columns record who moved it there and why.
--
-- Applied manually for now (npm run migrate). The delete/restore routes degrade
-- gracefully when the columns are missing: the record is still binned/restored
-- using deleted_at alone, the actor and reason are simply not recorded.

ALTER TABLE dbo.submissions
  ADD deleted_by_user_id INT           NULL CONSTRAINT FK_submissions_deleted_by REFERENCES dbo.users (id),
      delete_reason      NVARCHAR(300) NULL;

CREATE INDEX IX_submissions_deleted ON dbo.submissions (deleted_at DESC) WHERE deleted_at IS NOT NULL;
