-- 012_activity_events.sql
-- The Activity tab on a submission shows two kinds of entries: comments posted
-- by staff, and system events (the record being added, the Student ID check
-- result). System events live in the same table so one ordered timeline shows
-- everything; event_type distinguishes them and user_id is NULL for them.

ALTER TABLE dbo.submission_comments ADD event_type NVARCHAR(30) NOT NULL CONSTRAINT DF_comments_event_type DEFAULT 'comment';

CREATE INDEX IX_comments_activity ON dbo.submission_comments (submission_id, created_at, id);
