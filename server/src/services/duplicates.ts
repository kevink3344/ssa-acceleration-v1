import { query } from "../db/pool.js";

/**
 * Same student, year, and subject ⇒ duplicate of the earliest match.
 * `excludeId` skips the record being edited so it never matches itself.
 */
export async function findDuplicate(
  schoolYear: string,
  studentId: string,
  requestArea: string,
  excludeId?: number | null
): Promise<number | null> {
  const result = await query<{ id: number }>(
    `
    SELECT TOP 1 id FROM dbo.submissions
    WHERE school_year = @year AND student_id = @studentId AND request_area = @area AND deleted_at IS NULL
      AND (@excludeId IS NULL OR id <> @excludeId)
    ORDER BY received_at ASC, id ASC
    `,
    { year: schoolYear, studentId, area: requestArea, excludeId: excludeId ?? null }
  );
  return result.recordset[0]?.id ?? null;
}
