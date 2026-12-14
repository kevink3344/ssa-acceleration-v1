import { query } from "../db/pool.js";
import { normalizeSchoolName } from "../db/schools-normalize.js";

export type MatchMethod = "exact" | "alias" | "fuzzy" | "manual" | "unresolved";

export interface SchoolCandidate {
  id: number;
  name: string;
  name_normalized: string;
  short_name: string | null;
  school_code: string | null;
}

export interface MatchResult {
  schoolId: number | null;
  method: MatchMethod;
  confidence: number;
  /** True when the match is good enough to accept silently. */
  accepted: boolean;
  /** True when an admin should confirm it. */
  needsReview: boolean;
  candidateName: string | null;
}

const ACCEPT_THRESHOLD = 0.92;
const REVIEW_THRESHOLD = 0.75;

/**
 * Similarity over the full normalized name, with a small penalty when the
 * school-type words differ. Dropping "elementary"/"middle"/"high" would make
 * "Apex Elementary" and "Apex Middle School" identical, so the type word is
 * part of the score.
 */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const ta = new Set(a.split(" ").filter(Boolean));
  const tb = new Set(b.split(" ").filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const token of ta) if (tb.has(token)) shared += 1;
  const dice = (2 * shared) / (ta.size + tb.size);

  const typeWords = ["elementary", "middle", "high", "academy"];
  const typeA = typeWords.filter((w) => ta.has(w));
  const typeB = typeWords.filter((w) => tb.has(w));
  const sameType = typeA.length > 0 && typeB.length > 0 && typeA.some((w) => typeB.includes(w));
  const typeConflict = typeA.length > 0 && typeB.length > 0 && !sameType;

  // A conflicting school type (elementary vs middle) must never auto-match.
  return typeConflict ? dice * 0.5 : dice;
}

export async function loadSchools(): Promise<SchoolCandidate[]> {
  const result = await query<SchoolCandidate>(
    `SELECT id, name, name_normalized, short_name, school_code FROM dbo.schools WHERE is_active = 1`
  );
  return result.recordset;
}

/**
 * Resolves a school name from a form or a manual entry.
 *
 * Order: school code (when supplied) → exact normalized name → alias →
 * fuzzy token similarity. ≥ 0.92 is accepted and remembered as an alias;
 * 0.75–0.92 is accepted but queued for review; below that it is unresolved.
 * The caller always stores the raw value, so nothing is lost.
 */
export async function matchSchool(
  rawName: string,
  options: { schoolCode?: string | null; schools?: SchoolCandidate[] } = {}
): Promise<MatchResult> {
  const raw = rawName.trim();
  const normalized = normalizeSchoolName(raw);
  const schools = options.schools ?? (await loadSchools());

  if (options.schoolCode) {
    const byCode = schools.find((s) => s.school_code === options.schoolCode);
    if (byCode) {
      return {
        schoolId: byCode.id,
        method: "exact",
        confidence: 1,
        accepted: true,
        needsReview: false,
        candidateName: byCode.name
      };
    }
  }

  const exact = schools.find((s) => s.name_normalized === normalized);
  if (exact) {
    return { schoolId: exact.id, method: "exact", confidence: 1, accepted: true, needsReview: false, candidateName: exact.name };
  }

  const alias = await query<{ school_id: number; name: string }>(
    `
    SELECT a.school_id, s.name
    FROM dbo.school_aliases a
    JOIN dbo.schools s ON s.id = a.school_id
    WHERE a.alias_normalized = @normalized AND s.is_active = 1
    `,
    { normalized }
  );
  const aliasRow = alias.recordset[0];
  if (aliasRow) {
    return {
      schoolId: aliasRow.school_id,
      method: "alias",
      confidence: 1,
      accepted: true,
      needsReview: false,
      candidateName: aliasRow.name
    };
  }

  // Fuzzy: the best token overlap wins.
  let best: { school: SchoolCandidate; score: number } | null = null;
  for (const school of schools) {
    const score = similarity(normalized, school.name_normalized);
    if (!best || score > best.score) best = { school, score };
  }

  if (best && best.score >= ACCEPT_THRESHOLD) {
    await rememberAlias(best.school.id, raw, "auto");
    return {
      schoolId: best.school.id,
      method: "fuzzy",
      confidence: best.score,
      accepted: true,
      needsReview: false,
      candidateName: best.school.name
    };
  }

  if (best && best.score >= REVIEW_THRESHOLD) {
    return {
      schoolId: best.school.id,
      method: "fuzzy",
      confidence: best.score,
      accepted: true,
      needsReview: true,
      candidateName: best.school.name
    };
  }

  return {
    schoolId: null,
    method: "unresolved",
    confidence: best?.score ?? 0,
    accepted: false,
    needsReview: true,
    candidateName: best?.school.name ?? null
  };
}

/** Stores a variant so the next submission resolves without fuzzy work. */
export async function rememberAlias(schoolId: number, alias: string, source: "auto" | "manual"): Promise<void> {
  const normalized = normalizeSchoolName(alias);
  if (!normalized) return;
  await query(
    `
    IF NOT EXISTS (SELECT 1 FROM dbo.school_aliases WHERE alias_normalized = @normalized)
      INSERT INTO dbo.school_aliases (school_id, alias, alias_normalized, source)
      VALUES (@schoolId, @alias, @normalized, @source);
    `,
    { schoolId, alias: alias.trim(), normalized, source }
  );
}

/** Queues a low-confidence or unresolved name for an administrator. */
export async function queueMatchReview(
  rawName: string,
  result: MatchResult,
  submissionId: number | null
): Promise<void> {
  const normalized = normalizeSchoolName(rawName);
  const existing = await query<{ id: number }>(
    `SELECT TOP 1 id FROM dbo.school_match_reviews WHERE normalized = @normalized AND status = 'pending'`,
    { normalized }
  );
  if (existing.recordset.length > 0) {
    await query(
      `UPDATE dbo.school_match_reviews SET submission_id = COALESCE(submission_id, @submissionId) WHERE id = @id`,
      { id: existing.recordset[0]!.id, submissionId }
    );
    return;
  }
  await query(
    `
    INSERT INTO dbo.school_match_reviews (raw_value, normalized, suggested_school_id, confidence, submission_id)
    VALUES (@raw, @normalized, @suggested, @confidence, @submissionId)
    `,
    {
      raw: rawName.trim(),
      normalized,
      suggested: result.schoolId,
      confidence: result.confidence,
      submissionId
    }
  );
}

export const MATCH_THRESHOLDS = { accept: ACCEPT_THRESHOLD, review: REVIEW_THRESHOLD };
