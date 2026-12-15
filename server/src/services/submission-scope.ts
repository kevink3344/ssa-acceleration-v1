import type { Role } from "../auth/schemas.js";

export interface ScopeAuth {
  role: Role;
  schoolId: number | null;
}

/**
 * School staff are pinned to their own school; SSA staff may see every school.
 * Returns the school id to filter on, or null for "all schools".
 */
export function scopedSchoolId(auth: ScopeAuth, requested?: number | null): number | null {
  if (auth.role === "school_staff") return auth.schoolId ?? -1;
  return requested ?? null;
}

/**
 * True when a school staff member may touch a submission belonging to
 * `rowSchoolId`. SSA staff may touch anything.
 */
export function canAccessSchool(auth: ScopeAuth, rowSchoolId: number | null): boolean {
  if (auth.role !== "school_staff") return true;
  return rowSchoolId !== null && rowSchoolId === auth.schoolId;
}
