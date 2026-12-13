import { useEffect, useState } from "react";
import { isApiError } from "../app/AuthContext.js";
import {
  useActivateWindow,
  useCreateWindow,
  useSettings,
  useTestStudentId,
  useUpdateSettings,
  useUpdateWindow,
  useWindows,
  type WindowInfo
} from "../api/hooks.js";
import { FormAlert } from "../components/AuthLayout.js";

/** ISO timestamp -> value for <input type="datetime-local"> in local time. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** datetime-local value (local time) -> ISO string. */
function fromLocalInput(value: string): string {
  return new Date(value).toISOString();
}

function formatRange(opens: string, closes: string): string {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return `${fmt(opens)} → ${fmt(closes)}`;
}

function statusPill(w: WindowInfo) {
  if (w.isActive) return <span className="wcpss-pill wcpss-pill--filled">{w.status === "open" ? "Open now" : "Active"}</span>;
  if (w.status === "open") return <span className="wcpss-pill wcpss-pill--filled">Open</span>;
  if (w.status === "upcoming") return <span className="wcpss-pill wcpss-pill--neutral">Upcoming</span>;
  return <span className="wcpss-pill wcpss-pill--neutral">Closed</span>;
}

function WindowEditor({ window: w, onClose }: { window: WindowInfo; onClose: () => void }) {
  const update = useUpdateWindow();
  const [form, setForm] = useState({
    standardOpens: toLocalInput(w.standardOpens),
    standardCloses: toLocalInput(w.standardCloses),
    track4Opens: toLocalInput(w.track4Opens),
    track4Closes: toLocalInput(w.track4Closes),
    notes: w.notes ?? ""
  });

  return (
    <div className="wcpss-card" style={{ marginTop: 14 }}>
      <div className="wcpss-card__head">
        <div>
          <div className="wcpss-card__title">Edit {w.label}</div>
          <div className="wcpss-card__sub">
            Editing a past year’s dates never re-evaluates submissions already received.
          </div>
        </div>
      </div>
      <div className="wcpss-card__body form-grid">
        <div className="wcpss-field">
          <span className="wcpss-label">Standard calendars — opens</span>
          <input
            className="wcpss-input"
            type="datetime-local"
            value={form.standardOpens}
            onChange={(e) => setForm({ ...form, standardOpens: e.target.value })}
          />
        </div>
        <div className="wcpss-field">
          <span className="wcpss-label">Standard calendars — closes</span>
          <input
            className="wcpss-input"
            type="datetime-local"
            value={form.standardCloses}
            onChange={(e) => setForm({ ...form, standardCloses: e.target.value })}
          />
        </div>
        <div className="wcpss-field">
          <span className="wcpss-label">Track 4 schools — opens</span>
          <input
            className="wcpss-input"
            type="datetime-local"
            value={form.track4Opens}
            onChange={(e) => setForm({ ...form, track4Opens: e.target.value })}
          />
        </div>
        <div className="wcpss-field">
          <span className="wcpss-label">Track 4 schools — closes</span>
          <input
            className="wcpss-input"
            type="datetime-local"
            value={form.track4Closes}
            onChange={(e) => setForm({ ...form, track4Closes: e.target.value })}
          />
        </div>
        <div className="wcpss-field" style={{ gridColumn: "1 / -1" }}>
          <span className="wcpss-label">Notes</span>
          <input
            className="wcpss-input"
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            placeholder="e.g. Extended one week due to weather"
          />
        </div>
        {update.error && (
          <div style={{ gridColumn: "1 / -1" }}>
            <FormAlert tone="error">
              {isApiError(update.error) ? update.error.message : "Could not save these dates."}
            </FormAlert>
          </div>
        )}
      </div>
      <div className="wcpss-card__foot">
        <span>Changes are recorded in the Audit Trail.</span>
        <div className="wcpss-row">
          <button className="wcpss-btn wcpss-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="wcpss-btn"
            disabled={update.isPending}
            onClick={async () => {
              await update.mutateAsync({
                id: w.id,
                body: {
                  standardOpens: fromLocalInput(form.standardOpens),
                  standardCloses: fromLocalInput(form.standardCloses),
                  track4Opens: fromLocalInput(form.track4Opens),
                  track4Closes: fromLocalInput(form.track4Closes),
                  notes: form.notes || null
                }
              });
              onClose();
            }}
          >
            {update.isPending ? "Saving…" : "Save dates"}
          </button>
        </div>
      </div>
    </div>
  );
}

function AddYearForm({ onDone }: { onDone: () => void }) {
  const create = useCreateWindow();
  const [form, setForm] = useState({
    schoolYear: "",
    standardOpens: "",
    standardCloses: "",
    track4Opens: "",
    track4Closes: "",
    notes: ""
  });

  return (
    <div className="wcpss-card" style={{ marginTop: 14 }}>
      <div className="wcpss-card__head">
        <div className="wcpss-card__title">Add a school year</div>
      </div>
      <div className="wcpss-card__body form-grid">
        <div className="wcpss-field">
          <span className="wcpss-label">School year</span>
          <input
            className="wcpss-input"
            placeholder="2028-2029"
            value={form.schoolYear}
            onChange={(e) => setForm({ ...form, schoolYear: e.target.value })}
          />
        </div>
        <div className="wcpss-field">
          <span className="wcpss-label">Notes</span>
          <input
            className="wcpss-input"
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </div>
        <div className="wcpss-field">
          <span className="wcpss-label">Standard opens</span>
          <input
            className="wcpss-input"
            type="datetime-local"
            value={form.standardOpens}
            onChange={(e) => setForm({ ...form, standardOpens: e.target.value })}
          />
        </div>
        <div className="wcpss-field">
          <span className="wcpss-label">Standard closes</span>
          <input
            className="wcpss-input"
            type="datetime-local"
            value={form.standardCloses}
            onChange={(e) => setForm({ ...form, standardCloses: e.target.value })}
          />
        </div>
        <div className="wcpss-field">
          <span className="wcpss-label">Track 4 opens</span>
          <input
            className="wcpss-input"
            type="datetime-local"
            value={form.track4Opens}
            onChange={(e) => setForm({ ...form, track4Opens: e.target.value })}
          />
        </div>
        <div className="wcpss-field">
          <span className="wcpss-label">Track 4 closes</span>
          <input
            className="wcpss-input"
            type="datetime-local"
            value={form.track4Closes}
            onChange={(e) => setForm({ ...form, track4Closes: e.target.value })}
          />
        </div>
        {create.error && (
          <div style={{ gridColumn: "1 / -1" }}>
            <FormAlert tone="error">
              {isApiError(create.error) ? create.error.message : "Could not add this year."}
            </FormAlert>
          </div>
        )}
      </div>
      <div className="wcpss-card__foot">
        <span />
        <div className="wcpss-row">
          <button className="wcpss-btn wcpss-btn--ghost" onClick={onDone}>
            Cancel
          </button>
          <button
            className="wcpss-btn"
            disabled={
              create.isPending ||
              !form.schoolYear ||
              !form.standardOpens ||
              !form.standardCloses ||
              !form.track4Opens ||
              !form.track4Closes
            }
            onClick={async () => {
              await create.mutateAsync({
                schoolYear: form.schoolYear.trim(),
                standardOpens: fromLocalInput(form.standardOpens),
                standardCloses: fromLocalInput(form.standardCloses),
                track4Opens: fromLocalInput(form.track4Opens),
                track4Closes: fromLocalInput(form.track4Closes),
                notes: form.notes || undefined
              });
              onDone();
            }}
          >
            {create.isPending ? "Adding…" : "Add year"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function SettingsPage() {
  const windows = useWindows();
  const activate = useActivateWindow();
  const settings = useSettings();
  const updateSettings = useUpdateSettings();
  const testStudentId = useTestStudentId();

  const [editing, setEditing] = useState<WindowInfo | null>(null);
  const [adding, setAdding] = useState(false);
  const [integration, setIntegration] = useState({ studentIdWebhookUrl: "", studentIdTimeoutMs: 10000, studentIdAuthValue: "" });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (settings.data) {
      setIntegration((prev) => ({
        ...prev,
        studentIdWebhookUrl: settings.data.settings.studentIdWebhookUrl,
        studentIdTimeoutMs: settings.data.settings.studentIdTimeoutMs
      }));
    }
  }, [settings.data]);

  const active = windows.data?.active ?? null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <div className="lede">Submission windows, integrations, and intake configuration.</div>
        </div>
      </div>

      <div className="wcpss-stack" style={{ gap: 16 }}>
        <div className="wcpss-card">
          <div className="wcpss-card__head">
            <div>
              <div className="wcpss-card__title">Submission windows</div>
              <div className="wcpss-card__sub">
                One row per school year · dates are kept for every year, never overwritten
              </div>
            </div>
            <button className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm" onClick={() => setAdding(true)}>
              + Add school year
            </button>
          </div>
          <div className="wcpss-card__body wcpss-stack">
            {active && (
              <div className="wcpss-notice">
                <div>
                  <b>Active year: {active.schoolYear}.</b> New submissions are assigned to this year.
                </div>
              </div>
            )}
            <div className="wcpss-table-wrap">
              <table className="wcpss-table">
                <thead>
                  <tr>
                    <th>School year</th>
                    <th>Standard calendars</th>
                    <th>Track 4 schools</th>
                    <th>Status</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {windows.isLoading && (
                    <tr>
                      <td colSpan={5} className="wcpss-table-empty">
                        Loading school years…
                      </td>
                    </tr>
                  )}
                  {windows.data?.windows.map((w) => (
                    <tr key={w.id} className={w.isActive ? "is-selected" : undefined}>
                      <td>
                        <span className="wcpss-cell-title">{w.schoolYear}</span>
                        <span className="wcpss-cell-sub">
                          {w.label}
                          {w.isActive ? " · Active" : ""}
                        </span>
                      </td>
                      <td className="wcpss-mono" style={{ fontSize: 12 }}>
                        {formatRange(w.standardOpens, w.standardCloses)}
                      </td>
                      <td className="wcpss-mono" style={{ fontSize: 12 }}>
                        {formatRange(w.track4Opens, w.track4Closes)}
                      </td>
                      <td>{statusPill(w)}</td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        <button className="wcpss-btn wcpss-btn--sm wcpss-btn--ghost" onClick={() => setEditing(w)}>
                          Edit
                        </button>{" "}
                        {!w.isActive && (
                          <button
                            className="wcpss-btn wcpss-btn--sm"
                            disabled={activate.isPending}
                            onClick={() => activate.mutate(w.id)}
                          >
                            Set active
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="wcpss-muted" style={{ fontSize: 12 }}>
              Editing a past year’s dates does not re-evaluate existing submissions — each submission keeps the
              window status it had when it was received.
            </div>
          </div>
          <div className="wcpss-card__foot">
            <span>Changes are recorded in the Audit Trail</span>
          </div>
        </div>

        {editing && <WindowEditor window={editing} onClose={() => setEditing(null)} />}
        {adding && <AddYearForm onDone={() => setAdding(false)} />}

        <div className="wcpss-card">
          <div className="wcpss-card__head">
            <div>
              <div className="wcpss-card__title">Integrations</div>
              <div className="wcpss-card__sub">Outbound Student ID validation endpoint</div>
            </div>
          </div>
          <div className="wcpss-card__body wcpss-stack">
            <div className="wcpss-field">
              <span className="wcpss-label">Student ID validation webhook URL</span>
              <input
                className="wcpss-input"
                placeholder="https://…"
                value={integration.studentIdWebhookUrl}
                onChange={(e) => setIntegration({ ...integration, studentIdWebhookUrl: e.target.value })}
              />
              <span className="wcpss-muted" style={{ fontSize: 12 }}>
                POST <code className="mono-inline">{'{"studentId":"4196783473"}'}</code> → 200{" "}
                <code className="mono-inline">{'{"valid":"Yes","canvasId":"1234567"}'}</code>. No auth header —
                the URL signature is the credential.
              </span>
            </div>
            <div className="form-grid">
              <div className="wcpss-field">
                <span className="wcpss-label">Timeout (ms)</span>
                <input
                  className="wcpss-input"
                  type="number"
                  min={1000}
                  max={60000}
                  value={integration.studentIdTimeoutMs}
                  onChange={(e) =>
                    setIntegration({ ...integration, studentIdTimeoutMs: Number(e.target.value) || 10000 })
                  }
                />
              </div>
              <div className="wcpss-field">
                <span className="wcpss-label">Auth value (optional)</span>
                <input
                  className="wcpss-input"
                  type="password"
                  placeholder={settings.data?.settings.studentIdAuthValueSet ? "•••••••• (saved)" : "Not set"}
                  value={integration.studentIdAuthValue}
                  onChange={(e) => setIntegration({ ...integration, studentIdAuthValue: e.target.value })}
                />
              </div>
            </div>
            <div className="wcpss-row">
              <button
                className="wcpss-btn wcpss-btn--ghost"
                disabled={testStudentId.isPending || !integration.studentIdWebhookUrl}
                onClick={() => testStudentId.mutate()}
              >
                {testStudentId.isPending ? "Testing…" : "Test connection"}
              </button>
              {testStudentId.data && (
                <span
                  className={
                    testStudentId.data.ok ? "wcpss-pill wcpss-pill--filled" : "wcpss-pill wcpss-pill--vacant"
                  }
                >
                  {testStudentId.data.ok
                    ? `HTTP ${testStudentId.data.status} · ${testStudentId.data.latencyMs} ms`
                    : `Failed · ${testStudentId.data.error ?? `HTTP ${testStudentId.data.status}`}`}
                </span>
              )}
              {!settings.data?.settings.validationEnabled && (
                <span className="wcpss-muted" style={{ fontSize: 12 }}>
                  Not configured — validation is skipped and IDs are marked “Unverified”.
                </span>
              )}
            </div>
            {testStudentId.data?.response !== undefined && (
              <pre className="code-block">{JSON.stringify(testStudentId.data.response, null, 2)}</pre>
            )}
            {saved && <FormAlert tone="success">Integration settings saved.</FormAlert>}
            {updateSettings.error && (
              <FormAlert tone="error">
                {isApiError(updateSettings.error) ? updateSettings.error.message : "Could not save settings."}
              </FormAlert>
            )}
          </div>
          <div className="wcpss-card__foot">
            <span>The auth value is encrypted (AES-256-GCM) before it is stored.</span>
            <button
              className="wcpss-btn"
              disabled={updateSettings.isPending}
              onClick={async () => {
                setSaved(false);
                await updateSettings.mutateAsync({
                  studentIdWebhookUrl: integration.studentIdWebhookUrl.trim(),
                  studentIdTimeoutMs: integration.studentIdTimeoutMs,
                  ...(integration.studentIdAuthValue
                    ? { studentIdAuthValue: integration.studentIdAuthValue }
                    : {})
                });
                setIntegration((prev) => ({ ...prev, studentIdAuthValue: "" }));
                setSaved(true);
              }}
            >
              {updateSettings.isPending ? "Saving…" : "Save integration"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
