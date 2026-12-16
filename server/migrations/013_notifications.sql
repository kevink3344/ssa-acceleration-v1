-- 013_notifications.sql
-- In-app notifications. One row per recipient so "mark as read" is per user.
-- link_path is a client route (e.g. /submissions?submissionId=37) the bell
-- dropdown navigates to.

CREATE TABLE dbo.notifications (
  id            INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_notifications PRIMARY KEY,
  user_id       INT               NOT NULL CONSTRAINT FK_notifications_user REFERENCES dbo.users (id) ON DELETE CASCADE,
  type          NVARCHAR(40)      NOT NULL,
  title         NVARCHAR(200)     NOT NULL,
  body          NVARCHAR(500)     NULL,
  link_path     NVARCHAR(300)     NULL,
  submission_id INT               NULL CONSTRAINT FK_notifications_submission REFERENCES dbo.submissions (id) ON DELETE CASCADE,
  read_at       DATETIME2(3)      NULL,
  created_at    DATETIME2(3)      NOT NULL CONSTRAINT DF_notifications_created DEFAULT SYSUTCDATETIME()
);

CREATE INDEX IX_notifications_user ON dbo.notifications (user_id, read_at, created_at DESC);
CREATE INDEX IX_notifications_submission ON dbo.notifications (submission_id) WHERE submission_id IS NOT NULL;
