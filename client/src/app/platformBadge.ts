export interface PlatformBadgeRule {
  title: string;
  urlContains: string[];
}

/** The first rule whose substring appears in the current URL, or null. */
export function matchPlatformBadge(rules: PlatformBadgeRule[], url: string): PlatformBadgeRule | null {
  const haystack = url.toLowerCase();
  for (const rule of rules) {
    if (rule.urlContains.some((needle) => haystack.includes(needle.toLowerCase()))) return rule;
  }
  return null;
}
