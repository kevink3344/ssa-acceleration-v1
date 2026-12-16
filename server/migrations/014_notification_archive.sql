-- 014_notification_archive.sql
-- Archived notifications stay in the list under the Archived tab but are
-- excluded from the unread count and the bell dropdown.

ALTER TABLE dbo.notifications ADD archived_at DATETIME2(3) NULL;

CREATE INDEX IX_notifications_user_archived ON dbo.notifications (user_id, archived_at, created_at DESC);
