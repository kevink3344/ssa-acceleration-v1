/**
 * School-name normalization used by the seed, the matcher, and the review queue.
 * The database collation is case-insensitive, so normalization must be
 * deterministic in code: trim, case-fold, strip punctuation, collapse spaces,
 * and remove a trailing "school" so "Broughton High" and "Broughton High School"
 * normalize the same way.
 */

const ABBREVIATIONS: Array<[RegExp, string]> = [
  [/\b(elem|el)\.?\b/g, "elementary"],
  [/\b(mid|ms)\.?\b/g, "middle school"],
  [/\b(hi|hs)\.?\b/g, "high school"],
  [/\bacad\b/g, "academy"],
  [/\bmt\b/g, "mount"],
  [/\bst\b/g, "saint"]
];

// Standalone two-letter school-type codes ("Apex ES", "Wake Forest MS").
// Applied after the word-level rules so they never rewrite "es" inside a name.
const TYPE_CODES: Array<[RegExp, string]> = [
  [/^es$/, "elementary"],
  [/^ms$/, "middle school"],
  [/^hs$/, "high school"]
];

function expandTypeCodes(value: string): string {
  return value
    .split(" ")
    .map((token) => {
      for (const [pattern, replacement] of TYPE_CODES) {
        if (pattern.test(token)) return replacement;
      }
      return token;
    })
    .join(" ");
}

export function normalizeSchoolName(raw: string): string {
  let value = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // strip accents
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  for (const [pattern, replacement] of ABBREVIATIONS) {
    value = value.replace(pattern, replacement);
  }

  value = expandTypeCodes(value.replace(/\s+/g, " ").trim());
  // "broughton high school" -> "broughton high"
  value = value.replace(/\s+school$/, "").trim();
  return value;
}

/** Tokens used for fuzzy comparison (drops the school-type words). */
export function schoolTokens(normalized: string): string[] {
  return normalized
    .split(" ")
    .filter((t) => t.length > 0 && !["elementary", "middle", "high", "academy", "school"].includes(t));
}
