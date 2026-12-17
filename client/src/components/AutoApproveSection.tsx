import { useEffect, useState } from "react";
import { isApiError } from "../app/AuthContext.js";
import { useSettings, useUpdateSettings } from "../api/hooks.js";
import { FormAlert } from "./AuthLayout.js";
import { CollapsibleCard } from "./CollapsibleCard.js";

/** ISO timestamp → value for <input type="datetime-local"> in local time. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** datetime-local value (local time) → ISO string, or null when empty. */
function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  });
}

/**
 * "Auto-approve new registrations": when on, a school-staff account that
 * confirms its email becomes active immediately instead of waiting for an
 * administrator. An optional end time turns it off automatically.
 */
export function AutoApproveSection() {
  const settings = useSettings();
  const update = useUpdateSettings();

  const saved = settings.data?.settings;
  const [enabled, setEnabled] = useState(false);
  const [until, setUntil] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!saved) return;
    setEnabled(saved.autoApproveRegistrations);
    setUntil(toLocalInput(saved.autoApproveUntil));
  }, [saved?.autoApproveRegistrations, saved?.autoApproveUntil]);

  const dirty =
    saved !== undefined &&
    (enabled !== saved.autoApproveRegistrations || toLocalInput(saved.autoApproveUntil) !== until);

  const statusText = (() => {
    if (!saved) return "Loading…";
    if (!saved.autoApproveRegistrations) return "OFF — new accounts wait for approval";
    if (!saved.autoApproveUntil) return "ON — no end time";
    if (!saved.autoApproveActive) return `Expired ${formatWhen(saved.autoApproveUntil)} — new accounts wait for approval`;
    return `ON until ${formatWhen(saved.autoApproveUntil)}`;
  })();

  async function save() {
    setError(null);
    setSavedMessage(null);
    try {
      await update.mutateAsync({
        autoApproveRegistrations: enabled,
        autoApproveUntil: fromLocalInput(until)
      });
      setSavedMessage("Auto-approve setting saved.");
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not save the auto-approve setting.");
    }
  }

  return (
    <CollapsibleCard
      id="auto-approve"
      title="Registration approval"
      subtitle="Auto-approve new school staff registrations, optionally until a set time"
      actions={
        <span className={saved?.autoApproveActive ? "wcpss-pill wcpss-pill--filled" : "wcpss-pill wcpss-pill--neutral"}>
          {saved?.autoApproveActive ? "Auto-approve on" : "Manual approval"}
        </span>
      }
      footer={
        <>
          <span>Changes are recorded in the Audit Trail. Existing pending accounts are not affected.</span>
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
          <b>{statusText}</b>
          {saved?.autoApproveRegistrations && (
            <>
              {" "}
              — a school staff account that confirms its email becomes active immediately.
            </>
          )}
        </div>
      </div>

      <label className="wcpss-checkbox">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Auto-approve new registrations
      </label>

      <div className="form-grid">
        <div className="wcpss-field">
          <label className="wcpss-label" htmlFor="auto-approve-until">
            Until (optional)
          </label>
          <input
            id="auto-approve-until"
            className="wcpss-input"
            type="datetime-local"
            value={until}
            disabled={!enabled}
            onChange={(e) => setUntil(e.target.value)}
          />
          <span className="wcpss-muted" style={{ fontSize: 12 }}>
            Leave blank for no end time. After this moment new accounts wait for approval again.
          </span>
        </div>
      </div>
    </CollapsibleCard>
  );
}
