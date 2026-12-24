import { query } from "../db/pool.js";
import { isMissingColumnError } from "./submission-review.js";

/**
 * Same student, year, and subject ⇒ duplicate of the earliest match.
 * `excludeId` skips the record being edited so it never matches itself.
 *
 * Test records are ignored: a demo row must not make a real submission look
 * like a duplicate (and vice versa).
 */
export async function findDuplicate(
  schoolYear: string,
  studentId: string,
  requestArea: string,
  excludeId?: number | null
): Promise<number | null> {
  const text = (withMode: boolean) => `
    SELECT TOP 1 id FROM dbo.submissions
    WHERE school_year = @year AND student_id = @studentId AND request_area = @area AND deleted_at IS NULL
      ${withMode ? "AND (record_mode IS NULL OR record_mode = 'production')" : ""}
      AND (@excludeId IS NULL OR id <> @excludeId)
    ORDER BY received_at ASC, id ASC
    `;
  const params = { year: schoolYear, studentId, area: requestArea, excludeId: excludeId ?? null };
  try {
    const result = await query<{ id: number }>(text(true), params);
    return result.recordset[0]?.id ?? null;
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
    const result = await query<{ id: number }>(text(false), params);
    return result.recordset[0]?.id ?? null;
  }
}
