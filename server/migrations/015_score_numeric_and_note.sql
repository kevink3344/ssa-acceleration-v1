-- 015_score_numeric_and_note.sql
-- Split the free-text "Score" field into a numeric percentage and a note.
--   score      — numeric percent (0–100), NULL when not recorded
--   score_note — free text: level, subject, or any qualifying detail
--
-- Existing values are moved verbatim into score_note and score is cleared:
-- staff have entered arbitrary text ("92.5% Level 2 on writing", "level 1-2",
-- "26", "37.80%"), so a blind numeric cast would lose meaning. Staff re-enter
-- the numeric percent after the migration; the original text is preserved.
--
-- The runner sends the whole file as one batch, and SQL Server compiles a
-- batch before running it, so the UPDATE cannot reference score_note added
-- above. The backfill is dynamic (compiled only when it runs), same as 006/011.

ALTER TABLE dbo.submissions
  ADD score_note NVARCHAR(500) NULL;

EXEC sp_executesql N'
  UPDATE dbo.submissions
  SET score_note = score,
      score = NULL
  WHERE score IS NOT NULL;
';

ALTER TABLE dbo.submissions
  ALTER COLUMN score DECIMAL(5, 2) NULL;

ALTER TABLE dbo.submissions
  ADD CONSTRAINT CK_submissions_score CHECK (score IS NULL OR (score >= 0 AND score <= 100));
