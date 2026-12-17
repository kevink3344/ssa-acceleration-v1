-- 019_submission_reviewed.sql
-- "Reviewed" acknowledgment for flagged submissions. NULL means "not yet reviewed".
-- window_status, school_id and is_duplicate are not changed: a reviewed record can
-- still be "Outside window", it just stops counting toward "Needs Review".
--
-- Applied manually for now (npm run migrate). The API degrades gracefully when
-- the columns are missing: a missing reviewed_at reads as "not reviewed".

ALTER TABLE dbo.submissions
  ADD reviewed_at         DATETIME2(3) NULL,
      reviewed_by_user_id INT          NULL CONSTRAINT FK_submissions_reviewed_by REFERENCES dbo.users (id);
