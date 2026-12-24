import { useEffect, useState } from "react";
import { isApiError } from "../app/AuthContext.js";
import { useSettings, useUpdateSettings } from "../api/hooks.js";
import { FormAlert } from "./AuthLayout.js";
import { CollapsibleCard } from "./CollapsibleCard.js";

/**
 * "Test mode": while on, every new manual submission is marked as a test
 * record (`record_mode = 'test'`), which staff cannot see. Existing records
 * are not changed. Off by default.
 */
export function TestModeSection() {
  const settings = useSettings();
  const update = useUpdateSettings();

  const saved = settings.data?.settings;
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!saved) return;
    setEnabled(saved.testMode);
  }, [saved?.testMode]);

  const dirty = saved !== undefined && enabled !== saved.testMode;

  async function save() {
    setError(null);
    setSavedMessage(null);
    try {
      await update.mutateAsync({ testMode: enabled });
      setSavedMessage("Test mode setting saved.");
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not save the test mode setting.");
    }
  }

  return (
    <CollapsibleCard
      id="test-mode"
      title="Test Mode"
      subtitle="Mark new submissions as test records — hidden from staff, visible to SSA administrators"
      actions={
        <span className={saved?.testMode ? "wcpss-pill wcpss-pill--vacant" : "wcpss-pill wcpss-pill--neutral"}>
          {saved?.testMode ? "Test mode on" : "Test mode off"}
        </span>
      }
      footer={
        <>
          <span>Changes are recorded in the Audit Trail. Existing records are not changed.</span>
          <button className="wcpss-btn" disabled={!dirty || update.isPending} onClick={() => void save()}>
            {update.isPending ? "Saving…" : "Save changes"}
          </button>
        </>
      }
    >
      {error && <FormAlert tone="error">{error}</FormAlert>}
      {savedMessage && <FormAlert tone="success">{savedMessage}</FormAlert>}

      <div className="wcpss-notice">
        <div>
          <b>{saved?.testMode ? "Test mode is ON." : "Test mode is OFF."}</b>{" "}
          {saved?.testMode
            ? "New manual submissions are marked as test records and hidden from staff; SSA administrators can still see them."
            : "New manual submissions are real records and visible to staff."}
        </div>
      </div>

      <label className="wcpss-checkbox">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Mark new manual submissions as test records
      </label>

      <div className="wcpss-muted" style={{ fontSize: 12 }}>
        Test records are hidden from SSA staff and school staff on every screen, report, and export. SSA
        administrators can see them in Submissions (with a Test pill) and can hide them with the "Show test
        records" toggle. The public sign-in card never counts them.
      </div>
    </CollapsibleCard>
  );
}
