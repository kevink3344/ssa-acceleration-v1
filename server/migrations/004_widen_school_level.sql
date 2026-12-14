-- 004_widen_school_level.sql
-- The Google Form's school-level answer is "Elementary school (Kindergarten -
-- 5th grade)" / "Middle School (6th grade - 7th Grade)" — longer than the
-- original NVARCHAR(20). Widen it so the full answer is stored verbatim.

ALTER TABLE dbo.submissions ALTER COLUMN school_level NVARCHAR(100) NULL;
