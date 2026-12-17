/**
 * Platform badge.
 *
 * The app bar shows a small badge (e.g. "sandbox" or "staging") when the URL
 * the user is on matches one of the configured rules. Production has no rule,
 * so no badge is shown there.
 *
 * One row in dbo.settings:
 *   platform_badge_rules — JSON array of { title, urlContains[] }
 *
 * A rule matches when ANY of its `urlContains` substrings appears in the
 * current URL (case-insensitive). The first matching rule wins.
 */

export const PLATFORM_BADGE_KEY = "platform_badge_rules";

export interface PlatformBadgeRule {
  /** Text shown in the badge, e.g. "sandbox". */
  title: string;
  /** Substrings that identify the environment, e.g. ["dev", "test"]. */
  urlContains: string[];
}

export interface PlatformBadge {
  title: string;
}

/** Parses the stored JSON. A corrupt value degrades to no rules. */
export function parsePlatformBadgeRules(raw: string | null | undefined): PlatformBadgeRule[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const rules: PlatformBadgeRule[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      const title = typeof record["title"] === "string" ? record["title"].trim() : "";
      const urlContains = Array.isArray(record["urlContains"])
        ? record["urlContains"].filter((v): v is string => typeof v === "string").map((v) => v.trim()).filter(Boolean)
        : [];
      if (!title || urlContains.length === 0) continue;
      rules.push({ title, urlContains });
    }
    return rules;
  } catch {
    return [];
  }
}

/** The badge for a URL, or null when no rule matches (production). */
export function matchPlatformBadge(rules: PlatformBadgeRule[], url: string): PlatformBadge | null {
  const haystack = url.toLowerCase();
  for (const rule of rules) {
    if (rule.urlContains.some((needle) => haystack.includes(needle.toLowerCase()))) {
      return { title: rule.title };
    }
  }
  return null;
}
