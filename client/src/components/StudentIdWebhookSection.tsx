import { useEffect, useState } from "react";
import { isApiError } from "../app/AuthContext.js";
import {
  useCreateWebhook,
  useDeleteWebhook,
  useSettings,
  useStudentIdWebhooks,
  useTestAllWebhooks,
  useTestWebhook,
  useUpdateSettings,
  useUpdateWebhook,
  type StudentIdWebhook,
  type WebhookInput
} from "../api/hooks.js";
import { FormAlert } from "./AuthLayout.js";

const EMPTY_FORM: WebhookInput = { name: "", url: "", timeoutMs: 10000, authHeader: "", authValue: "", isActive: true };

function statusPill(webhook: StudentIdWebhook) {
  if (!webhook.lastCheckedAt) return <span className="wcpss-pill wcpss-pill--neutral">Never tested</span>;
  if (webhook.lastCheckOk) return <span className="wcpss-pill wcpss-pill--filled">Last check OK · {webhook.lastCheckMs} ms</span>;
  return <span className="wcpss-pill wcpss-pill--vacant">Last check failed · {webhook.lastCheckMs} ms</span>;
}

/**
 * Student ID webhook settings: a list of endpoints (e.g. Production and Test),
 * each with its own active toggle. Every active endpoint is called on
 * validation and an ID is verified if any of them says Yes.
 */
export function StudentIdWebhookSection() {
  const webhooks = useStudentIdWebhooks();
  const create = useCreateWebhook();
  const update = useUpdateWebhook();
  const remove = useDeleteWebhook();
  const testOne = useTestWebhook();
  const testAll = useTestAllWebhooks();
  const settings = useSettings();
  const updateSettings = useUpdateSettings();

  const [editing, setEditing] = useState<StudentIdWebhook | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<WebhookInput>(EMPTY_FORM);
  const [actionError, setActionError] = useState<string | null>(null);
  const [payload, setPayload] = useState('{"studentId":"4196783473"}');
  const [payloadSaved, setPayloadSaved] = useState(false);

  useEffect(() => {
    if (settings.data) setPayload(settings.data.settings.studentIdSamplePayload);
  }, [settings.data]);

  const list = webhooks.data?.webhooks ?? [];
  const activeCount = webhooks.data?.activeCount ?? 0;
  const payloadValid = (() => {
    try {
      const parsed: unknown = JSON.parse(payload || "{}");
      return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
    } catch {
      return false;
    }
  })();

  function startAdd() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setAdding(true);
    setActionError(null);
  }

  function startEdit(webhook: StudentIdWebhook) {
    setAdding(false);
    setForm({
      name: webhook.name,
      url: webhook.url,
      timeoutMs: webhook.timeoutMs,
      authHeader: webhook.authHeader,
      authValue: "",
      isActive: webhook.isActive
    });
    setEditing(webhook);
    setActionError(null);
  }

  async function save() {
    setActionError(null);
    try {
      if (editing) {
        await update.mutateAsync({
          id: editing.id,
          body: {
            name: form.name,
            url: form.url,
            timeoutMs: form.timeoutMs,
            authHeader: form.authHeader || undefined,
            isActive: form.isActive,
            ...(form.authValue ? { authValue: form.authValue } : {})
          }
        });
      } else {
        await create.mutateAsync(form);
      }
      setAdding(false);
      setEditing(null);
    } catch (err) {
      setActionError(isApiError(err) ? err.message : "Could not save this webhook.");
    }
  }

  async function toggle(webhook: StudentIdWebhook) {
    setActionError(null);
    try {
      await update.mutateAsync({ id: webhook.id, body: { isActive: !webhook.isActive } });
    } catch (err) {
      setActionError(isApiError(err) ? err.message : "Could not change the toggle.");
    }
  }

  async function removeWebhook(webhook: StudentIdWebhook) {
    setActionError(null);
    try {
      await remove.mutateAsync(webhook.id);
    } catch (err) {
      setActionError(isApiError(err) ? err.message : "Could not delete this webhook.");
    }
  }

  return (
    <div className="wcpss-card" id="student-id-webhook">
      <div className="wcpss-card__head">
        <div>
          <div className="wcpss-card__title">Student ID webhook</div>
          <div className="wcpss-card__sub">
            Outbound validation of submitted Student IDs · every active endpoint is called; an ID is verified if any
            says Yes
          </div>
        </div>
        <span className={activeCount > 0 ? "wcpss-pill wcpss-pill--filled" : "wcpss-pill wcpss-pill--vacant"}>
          {activeCount} of {list.length} active
        </span>
      </div>

      <div className="wcpss-card__body wcpss-stack">
        {actionError && <FormAlert tone="error">{actionError}</FormAlert>}
        {activeCount === 0 && (
          <FormAlert tone="info">
            No endpoints are active — validation is skipped and IDs are stored as <b>Unverified</b>.
          </FormAlert>
        )}
        {activeCount > 1 && (
          <div className="wcpss-notice">
            <div>
              <b>{activeCount} endpoints are active.</b> Each submission is sent to all of them; the ID is verified if
              any endpoint answers Yes, and every answer is recorded on the submission.
            </div>
          </div>
        )}

        <div className="wcpss-table-wrap">
          <table className="wcpss-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>URL</th>
                <th>Timeout</th>
                <th>Active</th>
                <th>Last check</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {webhooks.isLoading && (
                <tr>
                  <td colSpan={6} className="wcpss-table-empty">
                    Loading webhooks…
                  </td>
                </tr>
              )}
              {!webhooks.isLoading && list.length === 0 && (
                <tr>
                  <td colSpan={6} className="wcpss-table-empty">
                    No webhooks yet. Add one for production and one for testing.
                  </td>
                </tr>
              )}
              {list.map((webhook) => (
                <tr key={webhook.id} className={webhook.isActive ? undefined : "is-muted"}>
                  <td>
                    <span className="wcpss-cell-title">{webhook.name}</span>
                    <span className="wcpss-cell-sub">{webhook.authValueSet ? "Auth value set" : "No auth value"}</span>
                  </td>
                  <td className="wcpss-mono" style={{ fontSize: 11.5, maxWidth: 320, wordBreak: "break-all" }}>
                    {redactUrl(webhook.url)}
                  </td>
                  <td className="wcpss-mono">{webhook.timeoutMs} ms</td>
                  <td>
                    <label className="wcpss-checkbox" title={webhook.isActive ? "Active — called on validation" : "Inactive — skipped"}>
                      <input
                        type="checkbox"
                        checked={webhook.isActive}
                        onChange={() => void toggle(webhook)}
                        aria-label={`${webhook.isActive ? "Deactivate" : "Activate"} ${webhook.name}`}
                      />
                      {webhook.isActive ? "On" : "Off"}
                    </label>
                  </td>
                  <td>{statusPill(webhook)}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    <button
                      className="wcpss-btn wcpss-btn--sm wcpss-btn--ghost"
                      disabled={testOne.isPending}
                      onClick={() => testOne.mutate(webhook.id)}
                    >
                      Test
                    </button>{" "}
                    <button className="wcpss-btn wcpss-btn--sm wcpss-btn--ghost" onClick={() => startEdit(webhook)}>
                      Edit
                    </button>{" "}
                    <button
                      className="wcpss-btn wcpss-btn--sm wcpss-btn--ghost"
                      disabled={remove.isPending}
                      onClick={() => void removeWebhook(webhook)}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {(adding || editing) && (
          <fieldset className="fieldset">
            <legend>{editing ? `Edit ${editing.name}` : "New webhook"}</legend>
            <div className="form-grid">
              <div className="wcpss-field">
                <label className="wcpss-label" htmlFor="wh-name">
                  Name
                </label>
                <input
                  id="wh-name"
                  className="wcpss-input"
                  placeholder="Production"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div className="wcpss-field">
                <label className="wcpss-label" htmlFor="wh-timeout">
                  Timeout (ms)
                </label>
                <input
                  id="wh-timeout"
                  className="wcpss-input"
                  type="number"
                  min={1000}
                  max={60000}
                  value={form.timeoutMs}
                  onChange={(e) => setForm({ ...form, timeoutMs: Number(e.target.value) || 10000 })}
                />
              </div>
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="wh-url">
                URL
              </label>
              <input
                id="wh-url"
                className="wcpss-input"
                placeholder="https://…"
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
              />
            </div>
            <div className="form-grid">
              <div className="wcpss-field">
                <label className="wcpss-label" htmlFor="wh-header">
                  Auth header (optional)
                </label>
                <input
                  id="wh-header"
                  className="wcpss-input"
                  placeholder="Authorization"
                  value={form.authHeader ?? ""}
                  onChange={(e) => setForm({ ...form, authHeader: e.target.value })}
                />
              </div>
              <div className="wcpss-field">
                <label className="wcpss-label" htmlFor="wh-value">
                  Auth value (optional)
                </label>
                <input
                  id="wh-value"
                  className="wcpss-input"
                  type="password"
                  placeholder={editing?.authValueSet ? "•••••••• (saved)" : "Not set"}
                  value={form.authValue ?? ""}
                  onChange={(e) => setForm({ ...form, authValue: e.target.value })}
                />
              </div>
            </div>
            <label className="wcpss-checkbox">
              <input
                type="checkbox"
                checked={form.isActive !== false}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
              Active
            </label>
            <div className="wcpss-row" style={{ justifyContent: "flex-end" }}>
              <button
                className="wcpss-btn wcpss-btn--ghost"
                onClick={() => {
                  setAdding(false);
                  setEditing(null);
                }}
              >
                Cancel
              </button>
              <button
                className="wcpss-btn"
                disabled={create.isPending || update.isPending || !form.name.trim() || !form.url.trim()}
                onClick={() => void save()}
              >
                {create.isPending || update.isPending ? "Saving…" : editing ? "Save webhook" : "Add webhook"}
              </button>
            </div>
          </fieldset>
        )}

        {testOne.data && (
          <div className="wcpss-stack" style={{ gap: 6 }}>
            <div className="wcpss-label" style={{ margin: 0 }}>
              {testOne.data.webhook.name} — {testOne.data.result.status} · {testOne.data.result.latencyMs} ms
            </div>
            <pre className="code-block">{JSON.stringify(testOne.data.request, null, 2)}</pre>
            <pre className="code-block">
              {JSON.stringify(
                testOne.data.result.error ?? {
                  status: testOne.data.result.status,
                  canvasId: testOne.data.result.canvasId
                },
                null,
                2
              )}
            </pre>
          </div>
        )}

        {testAll.data && (
          <div className="wcpss-stack" style={{ gap: 6 }}>
            <div className="wcpss-label" style={{ margin: 0 }}>
              Test all active ({testAll.data.activeCount})
            </div>
            {testAll.data.results.map((r) => (
              <div key={r.webhookId} className="wcpss-row">
                <span className="wcpss-cell-title" style={{ minWidth: 140 }}>
                  {r.name}
                </span>
                <span
                  className={
                    r.status === "verified"
                      ? "wcpss-pill wcpss-pill--filled"
                      : r.status === "invalid"
                        ? "wcpss-pill wcpss-pill--neutral"
                        : "wcpss-pill wcpss-pill--vacant"
                  }
                >
                  {r.status}
                </span>
                <span className="wcpss-mono">{r.latencyMs} ms</span>
                {r.error && <span className="wcpss-muted">{r.error}</span>}
              </div>
            ))}
          </div>
        )}

        <div className="wcpss-field">
          <label className="wcpss-label" htmlFor="siw-sample">
            Sample payload (shared by every endpoint)
          </label>
          <textarea
            id="siw-sample"
            className="wcpss-textarea"
            rows={3}
            spellCheck={false}
            value={payload}
            onChange={(e) => {
              setPayload(e.target.value);
              setPayloadSaved(false);
            }}
          />
          <span className="wcpss-muted" style={{ fontSize: 12 }}>
            {payloadValid
              ? "Used by Test and Test all. The real student ID replaces the value in this object."
              : 'Not valid JSON — enter an object such as {"studentId":"4196783473"}.'}
          </span>
        </div>
        {payloadSaved && <FormAlert tone="success">Sample payload saved.</FormAlert>}
        {updateSettings.error && (
          <FormAlert tone="error">
            {isApiError(updateSettings.error) ? updateSettings.error.message : "Could not save the sample payload."}
          </FormAlert>
        )}
      </div>

      <div className="wcpss-card__foot">
        <span>Changes are recorded in the Audit Trail. Secrets are never returned by the API.</span>
        <div className="wcpss-row">
          <button
            className="wcpss-btn wcpss-btn--ghost"
            disabled={testAll.isPending || activeCount === 0}
            onClick={() => testAll.mutate()}
          >
            {testAll.isPending ? "Testing…" : "Test all active"}
          </button>
          <button className="wcpss-btn wcpss-btn--ghost" onClick={startAdd}>
            + Add webhook
          </button>
          <button
            className="wcpss-btn"
            disabled={updateSettings.isPending || !payloadValid}
            onClick={async () => {
              await updateSettings.mutateAsync({ studentIdSamplePayload: payload.trim() });
              setPayloadSaved(true);
            }}
          >
            {updateSettings.isPending ? "Saving…" : "Save sample payload"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Hides the Power Automate `sig` parameter, which is the credential. */
function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.searchParams.has("sig")) parsed.searchParams.set("sig", "••••");
    return parsed.toString();
  } catch {
    return url;
  }
}
