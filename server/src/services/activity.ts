import { query } from "../db/pool.js";
import { logger } from "../config/logger.js";

export type ActivityEventType = "record_added" | "student_id_checked" | "record_edited";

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
