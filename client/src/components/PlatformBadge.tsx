import { usePlatformBadgeRules } from "../api/useHealth.js";
import { matchPlatformBadge } from "../app/platformBadge.js";

/**
 * A small badge in the app bar naming the environment (e.g. "sandbox" or
 * "staging") when this page's URL matches a configured rule. Production has
 * no matching rule, so nothing renders.
 */
export function PlatformBadge() {
  const rules = usePlatformBadgeRules();
  const match = rules.data ? matchPlatformBadge(rules.data.rules, window.location.href) : null;
  if (!match) return null;
  return (
    <span className="wcpss-pill platform-badge" title={`Environment: ${match.title}`}>
      {match.title}
    </span>
  );
}
