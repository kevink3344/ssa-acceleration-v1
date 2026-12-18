import { useEffect, useState } from "react";
import { isApiError } from "../app/AuthContext.js";
import { useSettings, useUpdateSettings } from "../api/hooks.js";
import { FormAlert } from "./AuthLayout.js";
import { CollapsibleCard } from "./CollapsibleCard.js";

/**
 * "Navigation": optional sidebar menu items. School Matching and Build Plan
 * are hidden from the sidebar unless switched on here; the routes stay
 * reachable by URL.
 */
export function NavigationSection() {
  const settings = useSettings();
  const update = useUpdateSettings();

  const saved = settings.data?.settings;
  const [showSchoolMatching, setShowSchoolMatching] = useState(false);
  const [showBuildPlan, setShowBuildPlan] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const savedSchoolMatching = saved?.showSchoolMatching;
  const savedBuildPlan = saved?.showBuildPlan;

  useEffect(() => {
    if (savedSchoolMatching === undefined || savedBuildPlan === undefined) return;
    setShowSchoolMatching(savedSchoolMatching);
    setShowBuildPlan(savedBuildPlan);
  }, [savedSchoolMatching, savedBuildPlan]);

  const dirty =
    saved !== undefined &&
    (showSchoolMatching !== saved.showSchoolMatching || showBuildPlan !== saved.showBuildPlan);

  async function save() {
    setError(null);
    setSavedMessage(null);
    try {
      await update.mutateAsync({ showSchoolMatching, showBuildPlan });
      setSavedMessage("Navigation settings saved.");
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not save the navigation settings.");
    }
  }

  return (
    <CollapsibleCard
      id="navigation"
      title="Navigation"
      subtitle="Optional sidebar menu items · hidden from the sidebar unless switched on"
      footer={
        <>
          <span>Changes are recorded in the Audit Trail. Hidden pages stay reachable by URL.</span>
          <button className="wcpss-btn" disabled={!dirty || update.isPending} onClick={() => void save()}>
            {update.isPending ? "Saving…" : "Save changes"}
          </button>
        </>
      }
    >
      {error && <FormAlert tone="error">{error}</FormAlert>}
      {savedMessage && <FormAlert tone="success">{savedMessage}</FormAlert>}

      <label className="wcpss-checkbox">
        <input
          type="checkbox"
          checked={showSchoolMatching}
          onChange={(e) => setShowSchoolMatching(e.target.checked)}
        />
        Show School Matching in the sidebar
      </label>

      <label className="wcpss-checkbox">
        <input type="checkbox" checked={showBuildPlan} onChange={(e) => setShowBuildPlan(e.target.checked)} />
        Show Build Plan in the sidebar
      </label>
    </CollapsibleCard>
  );
}
