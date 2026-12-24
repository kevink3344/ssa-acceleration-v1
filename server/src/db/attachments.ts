import { query } from "./pool.js";

export interface AttachmentRow {
  id: number;
  submission_id: number;
  file_name: string;
  content_type: string;
  size_bytes: number;
  uploaded_by_user_id: number | null;
  uploaded_by_label: string;
  created_at: Date;
  deleted_at: Date | null;
  deleted_by_user_id: number | null;
}

export interface AttachmentMeta {
  id: number;
  submissionId: number;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedByUserId: number | null;
  uploadedBy: string;
  createdAt: string;
  deletedAt: string | null;
}

const META_COLUMNS =
  "id, submission_id, file_name, content_type, size_bytes, uploaded_by_user_id, uploaded_by_label, created_at, deleted_at, deleted_by_user_id";

export function toAttachmentMeta(row: AttachmentRow): AttachmentMeta {
  return {
    id: row.id,
    submissionId: row.submission_id,
    fileName: row.file_name,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    uploadedByUserId: row.uploaded_by_user_id,
    uploadedBy: row.uploaded_by_label,
    createdAt: row.created_at.toISOString(),
    deletedAt: row.deleted_at ? row.deleted_at.toISOString() : null
  };
}

/** Live (not deleted) attachments for a submission, newest first. No bytes. */
export async function listAttachments(submissionId: number): Promise<AttachmentRow[]> {
  const result = await query<AttachmentRow>(
    `SELECT ${META_COLUMNS} FROM dbo.submission_attachments
     WHERE submission_id = @id AND deleted_at IS NULL
     ORDER BY created_at DESC, id DESC`,
    { id: submissionId }
  );
  return result.recordset;
}

/** One live attachment's metadata (no bytes). */
export async function findAttachment(
  submissionId: number,
  attachmentId: number
): Promise<AttachmentRow | null> {
  const result = await query<AttachmentRow>(
    `SELECT ${META_COLUMNS} FROM dbo.submission_attachments
     WHERE id = @attachmentId AND submission_id = @submissionId AND deleted_at IS NULL`,
    { attachmentId, submissionId }
  );
  return result.recordset[0] ?? null;
}

/** One attachment's metadata plus its bytes (for viewing/downloading). */
export async function findAttachmentWithContent(
  submissionId: number,
  attachmentId: number
): Promise<(AttachmentRow & { content: Buffer }) | null> {
  const result = await query<AttachmentRow & { content: Buffer }>(
    `SELECT ${META_COLUMNS}, content FROM dbo.submission_attachments
     WHERE id = @attachmentId AND submission_id = @submissionId AND deleted_at IS NULL`,
    { attachmentId, submissionId }
  );
  return result.recordset[0] ?? null;
}

export async function insertAttachment(input: {
  submissionId: number;
  fileName: string;
  contentType: string;
  content: Buffer;
  uploadedByUserId: number | null;
  uploadedByLabel: string;
}): Promise<AttachmentRow> {
  const result = await query<AttachmentRow>(
    `SET NOCOUNT ON;
     DECLARE @out TABLE (id INT, submission_id INT, file_name NVARCHAR(255), content_type NVARCHAR(100),
       size_bytes INT, uploaded_by_user_id INT, uploaded_by_label NVARCHAR(200), created_at DATETIME2(3),
       deleted_at DATETIME2(3), deleted_by_user_id INT);
     INSERT INTO dbo.submission_attachments
       (submission_id, file_name, content_type, size_bytes, content, uploaded_by_user_id, uploaded_by_label)
     OUTPUT INSERTED.id, INSERTED.submission_id, INSERTED.file_name, INSERTED.content_type, INSERTED.size_bytes,
            INSERTED.uploaded_by_user_id, INSERTED.uploaded_by_label, INSERTED.created_at, INSERTED.deleted_at,
            INSERTED.deleted_by_user_id
       INTO @out (id, submission_id, file_name, content_type, size_bytes, uploaded_by_user_id, uploaded_by_label,
                  created_at, deleted_at, deleted_by_user_id)
     VALUES (@submissionId, @fileName, @contentType, @sizeBytes, @content, @userId, @label);
     SELECT * FROM @out;`,
    {
      submissionId: input.submissionId,
      fileName: input.fileName,
      contentType: input.contentType,
      sizeBytes: input.content.length,
      content: input.content,
      userId: input.uploadedByUserId,
      label: input.uploadedByLabel
    }
  );
  return result.recordset[0]!;
}

/** Soft-delete: moves the attachment to the Recycle Bin. */
export async function softDeleteAttachment(
  submissionId: number,
  attachmentId: number,
  deletedByUserId: number
): Promise<void> {
  await query(
    `UPDATE dbo.submission_attachments
     SET deleted_at = SYSUTCDATETIME(), deleted_by_user_id = @actor
     WHERE id = @attachmentId AND submission_id = @submissionId AND deleted_at IS NULL`,
    { attachmentId, submissionId, actor: deletedByUserId }
  );
}

/** Restore a soft-deleted attachment from the Recycle Bin. */
export async function restoreAttachment(submissionId: number, attachmentId: number): Promise<void> {
  await query(
    `UPDATE dbo.submission_attachments
     SET deleted_at = NULL, deleted_by_user_id = NULL
     WHERE id = @attachmentId AND submission_id = @submissionId AND deleted_at IS NOT NULL`,
    { attachmentId, submissionId }
  );
}

/** Permanently purge a soft-deleted attachment. */
export async function purgeAttachment(submissionId: number, attachmentId: number): Promise<void> {
  await query(
    `DELETE FROM dbo.submission_attachments
     WHERE id = @attachmentId AND submission_id = @submissionId AND deleted_at IS NOT NULL`,
    { attachmentId, submissionId }
  );
}

/** Soft-deleted attachments (Recycle Bin), newest deletion first. */
export async function listDeletedAttachments(limit: number, offset: number): Promise<{ rows: AttachmentRow[]; total: number }> {
  const total = await query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM dbo.submission_attachments WHERE deleted_at IS NOT NULL"
  );
  const rows = await query<AttachmentRow>(
    `SELECT ${META_COLUMNS} FROM dbo.submission_attachments
     WHERE deleted_at IS NOT NULL
     ORDER BY deleted_at DESC, id DESC
     OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`,
    { offset, limit }
  );
  return { rows: rows.recordset, total: total.recordset[0]?.n ?? 0 };
}

/**
 * Soft-deleted attachments whose parent submission is hidden from the caller
 * (test records for non-admins). Returns the attachment ids to drop.
 */
export async function deletedAttachmentIdsForTestRecords(): Promise<number[]> {
  const result = await query<{ id: number }>(
    `SELECT a.id FROM dbo.submission_attachments a
     JOIN dbo.submissions s ON s.id = a.submission_id
     WHERE a.deleted_at IS NOT NULL AND s.record_mode = 'test'`
  );
  return result.recordset.map((r) => r.id);
}
