-- 006_review_fields.sql
-- School staff review fields added to the slide-out panel:
--   score      — test score recorded by school staff
--   ssa_folder — "If the student qualified, did you receive written permission
--                and created the grey SSA Folder?" (yes/no)
-- Both are NULL until reviewed, like qualified and parent_permission.
--
-- The migration runner sends the whole file as one batch, and SQL Server
-- compiles a batch before running it, so the constraint cannot reference the
-- new column directly. Add the columns first, then add the constraint via a
-- dynamic statement (compiled only when it runs).

ALTER TABLE dbo.submissions
  ADD score      NVARCHAR(40) NULL,
      ssa_folder NVARCHAR(10) NULL;

EXEC sp_executesql N'ALTER TABLE dbo.submissions ADD CONSTRAINT CK_submissions_ssa_folder CHECK (ssa_folder IN (''yes'', ''no'') OR ssa_folder IS NULL)';
