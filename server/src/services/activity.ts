import { query } from "../db/pool.js";
import { logger } from "../config/logger.js";

export type ActivityEventType =
  | "record_added"
  | "student_id_checked"
  | "record_edited"
  | "record_deleted"
  | "record_restored"
  | "record_reviewed"
  | "record_unreviewed"
  | "attachment_added"
  | "attachment_deleted";

export interface ActivityEvent {
  submissionId: number;
  eventType: ActivityEventType;
  body: string;
}

/**
 * Appends a system event to a submission's Activity timeline. Stored in
 * dbo.submission_comments with event_type set and user_id NULL so the timeline
 * (comments + events) stays in one ordered list. Never throws: an activity
 * entry must not fail the action that triggered it.
 */
export async function recordActivityEvent(event: ActivityEvent): Promise<void> {
  try {
    await query(
      `INSERT INTO dbo.submission_comments (submission_id, user_id, author_label, body, event_type)
       VALUES (@submissionId, NULL, @author, @body, @eventType)`,
      {
        submissionId: event.submissionId,
        author: "System",
        body: event.body,
        eventType: event.eventType
      }
    );
  } catch (err) {
    logger.error({ err, submissionId: event.submissionId, eventType: event.eventType }, "Could not record activity event");
  }
}

/** Human label for where a submission was added from. */
export function recordAddedLabel(source: "google_form" | "manual", origin?: string | null): string {
  if (source === "manual") return "manual entry";
  if (origin === "test") return "API test";
  if (origin === "replay") return "replay";
  return "Google Form";
}

/** Human label for a change made to an existing record. */
export function recordEditedLabel(changes: string[]): string {
  return `Record edited: ${changes.join("; ")}`;
}

/** Human label for a record moved to the Recycle Bin. */
export function recordDeletedLabel(actorLabel: string, reason?: string | null): string {
  const who = actorLabel ? ` by ${actorLabel}` : "";
  const why = reason ? ` (${reason})` : "";
  return `Moved to Recycle Bin${who}${why}`;
}

/** Human label for a record restored from the Recycle Bin. */
export function recordRestoredLabel(actorLabel: string): string {
  return actorLabel ? `Restored from Recycle Bin by ${actorLabel}` : "Restored from Recycle Bin";
}

/** Human label for a submission marked as reviewed. */
export function recordReviewedLabel(actorLabel: string): string {
  const who = actorLabel ? ` by ${actorLabel}` : "";
  return `Marked as reviewed${who}`;
}

/** Human label for a submission whose reviewed acknowledgment was taken back. */
export function recordUnreviewedLabel(actorLabel: string): string {
  const who = actorLabel ? ` by ${actorLabel}` : "";
  return `Marked as not reviewed${who}`;
}

/** Human label for an attachment added to a submission. */
export function attachmentAddedLabel(fileName: string, actorLabel: string): string {
  const who = actorLabel ? ` by ${actorLabel}` : "";
  return `Attachment added: ${fileName}${who}`;
}

/** Human label for an attachment moved to the Recycle Bin. */
export function attachmentDeletedLabel(fileName: string, actorLabel: string): string {
  const who = actorLabel ? ` by ${actorLabel}` : "";
  return `Attachment moved to Recycle Bin: ${fileName}${who}`;
}

/** Human label for the Student ID check result. */
export function studentIdCheckLabel(status: string, webhookNames: string[]): string {
  const via = webhookNames.length > 0 ? ` (${webhookNames.join(", ")})` : "";
  switch (status) {
    case "verified":
      return `Student ID verified via webhook${via}`;
    case "invalid":
      return `Student ID not found via webhook${via}`;
    case "assumed":
      return "Student ID accepted without validation (no active webhook)";
    case "error":
      return `Student ID check failed via webhook${via}`;
    default:
      return `Student ID check: ${status}`;
  }
}
