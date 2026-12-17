import { useEffect, useState } from "react";
import { isApiError } from "../app/AuthContext.js";
import { apiRequest } from "../api/client.js";
import { usePlatformBadgeRules } from "../api/useHealth.js";
import { getAccessToken } from "../app/AuthContext.js";
import type { PlatformBadgeRule } from "../app/platformBadge.js";
import { FormAlert } from "./AuthLayout.js";
import { CollapsibleCard } from "./CollapsibleCard.js";

interface RuleDraft {
  title: string;
  urlContains: string;
}

function toDraft(rule: PlatformBadgeRule): RuleDraft {
  return { title: rule.title, urlContains: rule.urlContains.join(", ") };
}

function fromDraft(draft: RuleDraft): PlatformBadgeRule {
  return {
    title: draft.title.trim(),
    urlContains: draft.urlContains
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean)
  };
}

/**
 * "Platform badge": the badge shown in the app bar when the current URL
 * matches a rule. Each rule has a title (e.g. "sandbox") and a comma-separated
 * list of URL substrings (e.g. "dev, test"). Production has no rule, so no
 * badge is shown there.
 */
export function PlatformBadgeSection() {
  const rules = usePlatformBadgeRules();
  const [drafts, setDrafts] = useState<RuleDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (rules.data) setDrafts(rules.data.rules.map(toDraft));
  }, [rules.data]);

  const saved = (rules.data?.rules ?? []).map(toDraft);
  const dirty = JSON.stringify(drafts) !== JSON.stringify(saved);

  function addRule() {
    setDrafts((prev) => [...prev, { title: "", urlContains: "" }]);
  }

  function removeRule(index: number) {
    setDrafts((prev) => prev.filter((_, i) => i !== index));
  }

  function updateRule(index: number, patch: Partial<RuleDraft>) {
    setDrafts((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)));
  }

  async function save() {
    setError(null);
    setNotice(null);
    const parsed = drafts.map(fromDraft).filter((r) => r.title && r.urlContains.length > 0);
    setSaving(true);
    try {
      await apiRequest("/api/appearance/platform-badge", {
        method: "PUT",
        body: { rules: parsed },
        token: getAccessToken()
      });
      setNotice("Platform badge rules saved.");
      await rules.refetch();
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not save the platform badge rules.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <CollapsibleCard
      id="platform-badge"
      title="Platform badge"
      subtitle="Show a badge in the app bar when the URL contains one of these values"
      footer={
        <>
          <span>Changes are recorded in the Audit Trail. Leave no rules for production.</span>
          <button className="wcpss-btn" disabled={!dirty || saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </>
      }
    >
      {error && <FormAlert tone="error">{error}</FormAlert>}
      {notice && <FormAlert tone="success">{notice}</FormAlert>}

      <div className="wcpss-notice">
        <div>
          <b>How it works.</b> Each rule has a badge title and one or more URL substrings (comma-separated). The first
          rule whose substring appears in the page URL wins. For example, <b>sandbox</b> with <b>dev, test</b> and{" "}
          <b>staging</b> with <b>staging, qa</b>. With no rule for production, no badge is shown there.
        </div>
      </div>

      {drafts.length === 0 && (
        <div className="wcpss-muted" style={{ fontSize: 12.5 }}>
          No rules yet — no badge is shown anywhere.
        </div>
      )}

      {drafts.map((draft, index) => (
        <div className="form-grid" key={index}>
          <div className="wcpss-field">
            <label className="wcpss-label" htmlFor={`badge-title-${index}`}>
              Badge title
            </label>
            <input
              id={`badge-title-${index}`}
              className="wcpss-input"
              value={draft.title}
              placeholder="e.g. sandbox"
              onChange={(e) => updateRule(index, { title: e.target.value })}
            />
          </div>
          <div className="wcpss-field">
            <label className="wcpss-label" htmlFor={`badge-contains-${index}`}>
              URL contains
            </label>
            <input
              id={`badge-contains-${index}`}
              className="wcpss-input"
              value={draft.urlContains}
              placeholder="e.g. dev, test"
              onChange={(e) => updateRule(index, { urlContains: e.target.value })}
            />
          </div>
          <div style={{ gridColumn: "1 / -1" }}>
            <button className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm" onClick={() => removeRule(index)}>
              Remove rule
            </button>
          </div>
        </div>
      ))}

      <div>
        <button className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm" onClick={addRule}>
          + Add rule
        </button>
      </div>
    </CollapsibleCard>
  );
}
