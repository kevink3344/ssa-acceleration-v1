-- 025_submission_attachments.sql
-- PDF attachments on a submission. The bytes live in SQL Server (VARBINARY(MAX));
-- the row also carries the metadata the UI and the audit trail need.
-- Deleting an attachment is a soft delete (deleted_at); it goes to the Recycle
-- Bin first and can be restored or permanently purged from there.

CREATE TABLE dbo.submission_attachments (
  id                  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_submission_attachments PRIMARY KEY,
  submission_id       INT               NOT NULL CONSTRAINT FK_att_submission REFERENCES dbo.submissions (id),
  file_name           NVARCHAR(255)     NOT NULL,
  content_type        NVARCHAR(100)     NOT NULL CONSTRAINT DF_att_ct DEFAULT 'application/pdf',
  size_bytes          INT               NOT NULL,
  content             VARBINARY(MAX)    NOT NULL,
  uploaded_by_user_id INT               NULL CONSTRAINT FK_att_user REFERENCES dbo.users (id),
  uploaded_by_label   NVARCHAR(200)     NOT NULL,
  created_at          DATETIME2(3)      NOT NULL CONSTRAINT DF_att_created DEFAULT SYSUTCDATETIME(),
  deleted_at          DATETIME2(3)      NULL,
  deleted_by_user_id  INT               NULL,
  CONSTRAINT CK_att_pdf CHECK (content_type = 'application/pdf'),
  CONSTRAINT CK_att_size CHECK (size_bytes > 0 AND size_bytes <= 20971520)
);
CREATE INDEX IX_att_submission ON dbo.submission_attachments (submission_id, created_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IX_att_deleted ON dbo.submission_attachments (deleted_at DESC)
  WHERE deleted_at IS NOT NULL;
