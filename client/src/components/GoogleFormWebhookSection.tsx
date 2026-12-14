import { useState } from "react";
import { isApiError } from "../app/AuthContext.js";
import { useTestGoogleWebhook } from "../api/hooks.js";
import { FormAlert } from "./AuthLayout.js";

const FORM_KEYS = [
  { value: "ssa-standard-2027", label: "Standard (Leadership, Modified, Tracks 1–3, Traditional)" },
  { value: "ssa-track4-2027", label: "Track 4 Calendar Only" }
];

/**
 * Google Forms webhook test: sends a sample submission through the same
 * intake path as the live Apps Script, so staff can confirm the pipeline
 * end-to-end without submitting the real form.
 */
export function GoogleFormWebhookSection() {
  const test = useTestGoogleWebhook();
  const [name, setName] = useState("");
  const [formKey, setFormKey] = useState(FORM_KEYS[0]?.value ?? "ssa-standard-2027");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ publicId: string | null; eventId: number | null; name: string } | null>(
    null
  );

  async function send() {
    setError(null);
    setResult(null);
    try {
      const res = await test.mutateAsync({ name: name.trim(), form_key: formKey });
      setResult({ publicId: res.public_id, eventId: res.event_id, name: res.name });
      setName("");
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not send the test webhook.");
    }
  }

  return (
    <div className="wcpss-card" id="google-form-webhook">
      <div className="wcpss-card__head">
        <div>
          <div className="wcpss-card__title">Google Forms webhook</div>
          <div className="wcpss-card__sub">
            Send a sample submission through the intake path to test the Apps Script connection
          </div>
        </div>
      </div>

      <div className="wcpss-card__body wcpss-stack">
        {error && <FormAlert tone="error">{error}</FormAlert>}
        {result && (
          <FormAlert tone="success">
            Test webhook accepted for <b>{result.name}</b> — submission{" "}
            <code className="mono-inline">{result.publicId ?? "created"}</code>
            {result.eventId ? ` (event #${result.eventId})` : ""}.
          </FormAlert>
        )}

        <div className="form-grid">
          <div className="wcpss-field">
            <label className="wcpss-label" htmlFor="gfw-name">
              Test name
            </label>
            <input
              id="gfw-name"
              className="wcpss-input"
              placeholder="e.g. Jane Smith"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <span className="wcpss-muted" style={{ fontSize: 12 }}>
              Used as the test student's last name and recorded on the webhook event.
            </span>
          </div>
          <div className="wcpss-field">
            <label className="wcpss-label" htmlFor="gfw-form">
              Form
            </label>
            <select
              id="gfw-form"
              className="wcpss-input"
              value={formKey}
              onChange={(e) => setFormKey(e.target.value)}
            >
              {FORM_KEYS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="wcpss-card__foot">
        <span>The test creates a normal submission and is recorded in the Webhook Log.</span>
        <button
          className="wcpss-btn"
          disabled={test.isPending || !name.trim()}
          onClick={() => void send()}
        >
          {test.isPending ? "Sending…" : "Send test webhook"}
        </button>
      </div>
    </div>
  );
}
