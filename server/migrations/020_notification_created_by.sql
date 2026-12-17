-- 020_notification_created_by.sql
-- Record who triggered a notification (e.g. the staff member who shared a
-- submission). NULL for system-generated notifications.
--
-- Applied manually for now (npm run migrate). The share route degrades
-- gracefully when this column is missing: the notification is still sent, the
-- "Shared by" attribution is simply omitted until the migration runs.

ALTER TABLE dbo.notifications
  ADD created_by_user_id INT NULL CONSTRAINT FK_notifications_created_by REFERENCES dbo.users (id);
