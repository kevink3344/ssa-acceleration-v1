import type { Role } from "../auth/schemas.js";

/**
 * Sharing rules for a submission.
 *
 * - School staff may share only with active users at their own school and with
 *   SSA admins (the people who act on a school's submissions).
 * - SSA staff and SSA admins may share with anyone active in the system.
 *
 * The same helper backs the recipient picker and the send route so the UI and
 * the API can never disagree.
 */

export interface ShareCaller {
  userId: number;
  role: Role;
  schoolId: number | null;
}

export interface ShareTarget {
  id: number;
  role: Role;
  schoolId: number | null;
  status: string;
}

export function canShareWith(caller: ShareCaller, target: ShareTarget): boolean {
  if (target.status !== "active") return false;
  if (target.id === caller.userId) return false;
  if (caller.role === "ssa_admin" || caller.role === "ssa_staff") return true;
  // School staff: own school's staff, plus SSA admins and SSA staff.
  if (target.role === "ssa_admin" || target.role === "ssa_staff") return true;
  return caller.schoolId !== null && target.schoolId === caller.schoolId;
}

export interface ShareRecipient {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  schoolId: number | null;
  schoolName: string | null;
}

/** Link a shared notification opens — the Submissions grid with the drawer open. */
export function submissionLinkPath(submissionId: number): string {
  return `/submissions?submissionId=${submissionId}`;
}

/** The notification body: who shared it, plus any note they added. */
export function shareNotificationBody(sharerName: string, note?: string | null): string {
  const who = `Shared by ${sharerName}`;
  const trimmed = note?.trim();
  const body = trimmed ? `${who} · ${trimmed}` : who;
  return body.slice(0, 500);
}
