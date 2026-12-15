-- 009_assumed_student_id.sql
-- When no Student ID validation webhook is active, the app accepts the ID
-- without checking it against real data. That is now recorded as 'assumed'
-- rather than 'unverified', so the grid and drawer can show that the ID was
-- accepted but was not actually validated.
--
-- The migration runner sends the whole file as one batch, and SQL Server
-- compiles a batch before running it, so the constraint change is done via a
-- dynamic statement (compiled only when it runs), same as 006.

ALTER TABLE dbo.submissions DROP CONSTRAINT CK_submissions_verified;
EXEC sp_executesql N'ALTER TABLE dbo.submissions ADD CONSTRAINT CK_submissions_verified CHECK (student_id_verified IN (''verified'', ''invalid'', ''unverified'', ''error'', ''assumed''))';
