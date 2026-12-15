import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { isApiError } from "../app/AuthContext.js";
import {
  LOGIN_PANEL_PRESETS,
  applyLoginPanel,
  currentLoginPanel,
  saveLoginPanel,
  syncLoginPanel
} from "../app/loginPanel.js";
import { FormAlert } from "./AuthLayout.js";
import { CollapsibleCard } from "./CollapsibleCard.js";

/**
 * Appearance → Login screen panel: pick the background of the left panel on
 * the auth screens (sign-in, register, password reset, verify email). The
 * choice applies to everyone immediately.
 */
export function AppearanceSection() {
  const [panelId, setPanelId] = useState<string>(() => currentLoginPanel());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void syncLoginPanel().then((id) => {
      if (!cancelled) setPanelId(id);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function choose(id: string) {
    if (id === panelId || saving) return;
    setError(null);
    setNotice(null);
    setSaving(true);
    const previous = panelId;
    setPanelId(id);
    applyLoginPanel(id);
    try {
      await saveLoginPanel(id);
      setNotice(`Login screen panel set to ${LOGIN_PANEL_PRESETS.find((p) => p.id === id)?.name ?? id}.`);
    } catch (err) {
      setPanelId(previous);
      applyLoginPanel(previous);
      setError(isApiError(err) ? err.message : "Could not save the login screen panel.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <CollapsibleCard
      id="appearance"
      title="Appearance"
      subtitle="How the app looks to everyone · changes apply immediately to the auth screens"
      footer={<span>The login screen panel is recorded in the Audit Trail</span>}
    >
      {error && <FormAlert tone="error">{error}</FormAlert>}
      {notice && <FormAlert tone="success">{notice}</FormAlert>}

      <div>
        <div className="appearance-preview-label">Preview — the sign-in screen for everyone</div>
        <div className="appearance-preview" aria-hidden="true">
          <div className="auth__aside" data-panel={panelId}>
            <span className="appearance-preview-mark" />
            <span className="appearance-preview-eyebrow">Single Subject Acceleration</span>
            <span className="appearance-preview-title">One place for every SSA test request.</span>
            <span className="appearance-preview-copy">School staff review requests for their own school.</span>
          </div>
        </div>
      </div>

      <div className="appearance-grid" role="group" aria-label="Login screen panel">
        {LOGIN_PANEL_PRESETS.map((preset) => {
          const current = preset.id === panelId;
          return (
            <button
              key={preset.id}
              type="button"
              className={current ? "appearance-card appearance-card--current" : "appearance-card"}
              disabled={saving}
              aria-pressed={current}
              onClick={() => void choose(preset.id)}
            >
              <span className="appearance-thumb" aria-hidden="true">
                <span className="auth__aside" data-panel={preset.id}>
                  <span className="appearance-thumb-mark" />
                  <span className="appearance-thumb-eyebrow">Single Subject Acceleration</span>
                  <span className="appearance-thumb-title">SSA Acceleration</span>
                </span>
              </span>
              <span className="appearance-card-body">
                <span className="appearance-card-name">{preset.name}</span>
                <span className="appearance-card-desc">{preset.description}</span>
                {current && (
                  <span className="appearance-current">
                    <Check size={11} aria-hidden="true" /> Current
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </CollapsibleCard>
  );
}
