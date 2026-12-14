import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { isApiError } from "../app/AuthContext.js";
import {
  useCreateWebhook,
  useDeleteWebhook,
  useStudentIdWebhooks,
  useTestAllWebhooks,
  useTestWebhook,
  useUpdateWebhook,
  type StudentIdWebhook,
  type WebhookInput
} from "../api/hooks.js";
import { FormAlert } from "./AuthLayout.js";

const EMPTY_FORM: WebhookInput = { name: "", url: "", timeoutMs: 10000, authHeader: "", authValue: "", isActive: true };

const WIDTH_KEY = "ssa.webhookDrawer.width";
const MIN_WIDTH = 380;
const MAX_WIDTH = 1100;

function readWidth(): number {
  try {
    const stored = Number(localStorage.getItem(WIDTH_KEY));
    if (Number.isFinite(stored) && stored >= MIN_WIDTH) return Math.min(stored, MAX_WIDTH);
  } catch {
    // ignore storage failures
  }
  return 480;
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

function checkPill(webhook: StudentIdWebhook) {
  if (!webhook.lastCheckedAt) return <span className="wcpss-pill wcpss-pill--neutral">Never tested</span>;
  if (webhook.lastCheckOk) return <span className="wcpss-pill wcpss-pill--filled">OK · {webhook.lastCheckMs} ms</span>;
  return <span className="wcpss-pill wcpss-pill--vacant">Failed · {webhook.lastCheckMs} ms</span>;
}

interface DrawerProps {
  webhook: StudentIdWebhook | null; // null = adding a new one
  onClose: () => void;
}

/**
 * Slide-out panel for one Student ID webhook: the full URL (redacted), the
 * settings, a test result, and the edit form. Same pattern as the submission
 * drawer — fixed to the right, resizable, Esc to close.
 */
function WebhookDrawer({ webhook, onClose }: DrawerProps) {
  const create = useCreateWebhook();
  const update = useUpdateWebhook();
  const remove = useDeleteWebhook();
  const testOne = useTestWebhook();
  const testAll = useTestAllWebhooks();

  const [form, setForm] = useState<WebhookInput>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [width, setWidth] = useState(readWidth);
  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    if (webhook) {
      setForm({
        name: webhook.name,
        url: webhook.url,
        timeoutMs: webhook.timeoutMs,
        authHeader: webhook.authHeader,
        authValue: "",
        isActive: webhook.isActive
      });
    } else {
      setForm(EMPTY_FORM);
    }
    setError(null);
  }, [webhook]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function clampWidth(next: number): number {
    return Math.min(Math.max(next, MIN_WIDTH), Math.min(MAX_WIDTH, Math.round(window.innerWidth * 0.92)));
  }

  function startResize(e: React.PointerEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setResizing(true);
  }

  function onResizeMove(e: React.PointerEvent<HTMLButtonElement>) {
    if (!resizing) return;
    setWidth(clampWidth(window.innerWidth - e.clientX));
  }

  function endResize(e: React.PointerEvent<HTMLButtonElement>) {
    if (!resizing) return;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    setResizing(false);
    try {
      localStorage.setItem(WIDTH_KEY, String(width));
    } catch {
      // ignore storage failures
    }
  }

  async function save() {
    setError(null);
    try {
      if (webhook) {
        await update.mutateAsync({
          id: webhook.id,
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
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not save this webhook.");
    }
  }

  async function toggleActive() {
    if (!webhook) return;
    setError(null);
    try {
      await update.mutateAsync({ id: webhook.id, body: { isActive: !webhook.isActive } });
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not change the toggle.");
    }
  }

  async function deleteWebhook() {
    if (!webhook) return;
    setError(null);
    try {
      await remove.mutateAsync(webhook.id);
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not delete this webhook.");
    }
  }

  const busy = create.isPending || update.isPending;

  return (
    <>
      <div className="scrim is-open" onClick={onClose} aria-hidden="true" />
      <aside
        className={resizing ? "drawer is-resizing" : "drawer"}
        style={{ "--drawer-width": `${width}px` } as React.CSSProperties}
        aria-label={webhook ? `Webhook ${webhook.name}` : "New webhook"}
        aria-hidden={false}
      >
        <button
          type="button"
          className="drawer__resizer"
          aria-label="Resize panel"
          title="Drag to resize (arrow keys also work)"
          onPointerDown={startResize}
          onPointerMove={onResizeMove}
          onPointerUp={endResize}
          onPointerCancel={endResize}
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            setWidth((w) => clampWidth(w + (e.key === "ArrowLeft" ? 24 : -24)));
          }}
        />
        <div className="drawer__head">
          <div className="wcpss-row">
            {webhook && (
              <>
                <span className={webhook.isActive ? "wcpss-pill wcpss-pill--filled" : "wcpss-pill wcpss-pill--neutral"}>
                  {webhook.isActive ? "Active" : "Inactive"}
                </span>
                {checkPill(webhook)}
              </>
            )}
            <button className="drawer__close" onClick={onClose} aria-label="Close panel" title="Close (Esc)">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <h2 style={{ marginTop: 8 }}>{webhook ? webhook.name : "New webhook"}</h2>
          <div className="wcpss-muted" style={{ fontSize: 12.5 }}>
            {webhook
              ? `Last saved ${new Date(webhook.updatedAt).toLocaleString()}`
              : "Add a Student ID validation endpoint, for example a test flow"}
          </div>
        </div>

        <div className="drawer__body">
          {webhook && (
            <>
              <dl className="kv">
                <dt>URL</dt>
                <dd className="wcpss-mono" style={{ fontSize: 11.5, wordBreak: "break-all" }}>
                  {redactUrl(webhook.url)}
                </dd>
                <dt>Timeout</dt>
                <dd className="wcpss-mono">{webhook.timeoutMs} ms</dd>
                <dt>Auth</dt>
                <dd>{webhook.authValueSet ? `Set${webhook.authHeader ? ` (${webhook.authHeader})` : ""}` : "None"}</dd>
                <dt>Last check</dt>
                <dd>
                  {webhook.lastCheckedAt
                    ? `${new Date(webhook.lastCheckedAt).toLocaleString()} · ${webhook.lastCheckOk ? "OK" : "Failed"} · ${webhook.lastCheckMs} ms`
                    : "Never tested"}
                </dd>
              </dl>

              <label className="wcpss-checkbox">
                <input type="checkbox" checked={webhook.isActive} onChange={() => void toggleActive()} />
                Active — called on every validation
              </label>

              <div className="wcpss-row">
                <button
                  className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                  disabled={testOne.isPending}
                  onClick={() => testOne.mutate(webhook.id)}
                >
                  {testOne.isPending ? "Testing…" : "Test this webhook"}
                </button>
                <button
                  className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                  disabled={testAll.isPending}
                  onClick={() => testAll.mutate()}
                >
                  {testAll.isPending ? "Testing…" : "Test all active"}
                </button>
              </div>

              {testOne.data && (
                <div className="wcpss-stack" style={{ gap: 6 }}>
                  <div className="wcpss-label" style={{ margin: 0 }}>
                    {testOne.data.result.status} · {testOne.data.result.latencyMs} ms
                  </div>
                  <pre className="code-block">{JSON.stringify(testOne.data.request, null, 2)}</pre>
                  <pre className="code-block">
                    {JSON.stringify(
                      testOne.data.result.error ?? {
                        valid: testOne.data.result.status === "verified" ? "Yes" : "No",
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
                      <span className="wcpss-cell-title" style={{ minWidth: 120 }}>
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
            </>
          )}

          <fieldset className="fieldset">
            <legend>{webhook ? "Edit" : "Details"}</legend>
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
              <span className="wcpss-muted" style={{ fontSize: 12 }}>
                The Power Automate URL. The <code className="mono-inline">sig</code> parameter is the credential —
                treat the whole URL as a secret.
              </span>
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
                  placeholder={webhook?.authValueSet ? "•••••••• (saved)" : "Not set"}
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
          </fieldset>

          {error && <FormAlert tone="error">{error}</FormAlert>}
        </div>

        <div className="drawer__foot">
          {webhook && (
            <button className="wcpss-btn wcpss-btn--ghost" disabled={remove.isPending} onClick={() => void deleteWebhook()}>
              Delete
            </button>
          )}
          <button className="wcpss-btn wcpss-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="wcpss-btn"
            disabled={busy || !form.name.trim() || !form.url.trim()}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : webhook ? "Save webhook" : "Add webhook"}
          </button>
        </div>
      </aside>
    </>
  );
}

/**
 * Student ID webhook settings: a list of endpoints (e.g. Production and Test),
 * each with its own active toggle. Every active endpoint is called on
 * validation and an ID is verified if any of them says Yes. The URL lives in
 * the slide-out panel rather than the table.
 */
export function StudentIdWebhookSection() {
  const webhooks = useStudentIdWebhooks();
  const update = useUpdateWebhook();
  const testAll = useTestAllWebhooks();

  const [selected, setSelected] = useState<StudentIdWebhook | null>(null);
  const [adding, setAdding] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const list = webhooks.data?.webhooks ?? [];
  const activeCount = webhooks.data?.activeCount ?? 0;

  function openWebhook(webhook: StudentIdWebhook) {
    setAdding(false);
    setSelected(webhook);
  }

  async function toggle(webhook: StudentIdWebhook) {
    setActionError(null);
    try {
      await update.mutateAsync({ id: webhook.id, body: { isActive: !webhook.isActive } });
    } catch (err) {
      setActionError(isApiError(err) ? err.message : "Could not change the toggle.");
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
          <table className="wcpss-table wcpss-table--clickable">
            <thead>
              <tr>
                <th>Name</th>
                <th>Timeout</th>
                <th>Active</th>
                <th>Last check</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {webhooks.isLoading && (
                <tr>
                  <td colSpan={5} className="wcpss-table-empty">
                    Loading webhooks…
                  </td>
                </tr>
              )}
              {!webhooks.isLoading && list.length === 0 && (
                <tr>
                  <td colSpan={5} className="wcpss-table-empty">
                    No webhooks yet. Add one for production and one for testing.
                  </td>
                </tr>
              )}
              {list.map((webhook) => (
                <tr
                  key={webhook.id}
                  className={webhook.isActive ? undefined : "is-muted"}
                  tabIndex={0}
                  onClick={() => openWebhook(webhook)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openWebhook(webhook);
                    }
                  }}
                >
                  <td>
                    <span className="wcpss-cell-title">{webhook.name}</span>
                    <span className="wcpss-cell-sub">{webhook.authValueSet ? "Auth value set" : "No auth value"}</span>
                  </td>
                  <td className="wcpss-mono">{webhook.timeoutMs} ms</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <label
                      className="wcpss-checkbox"
                      title={webhook.isActive ? "Active — called on validation" : "Inactive — skipped"}
                    >
                      <input
                        type="checkbox"
                        checked={webhook.isActive}
                        onChange={() => void toggle(webhook)}
                        aria-label={`${webhook.isActive ? "Deactivate" : "Activate"} ${webhook.name}`}
                      />
                      {webhook.isActive ? "On" : "Off"}
                    </label>
                  </td>
                  <td>{checkPill(webhook)}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
                    <button className="wcpss-btn wcpss-btn--sm wcpss-btn--ghost" onClick={() => openWebhook(webhook)}>
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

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
      </div>

      <div className="wcpss-card__foot">
        <span>Open a row to see its URL, test it, or edit it. Changes are recorded in the Audit Trail.</span>
        <div className="wcpss-row">
          <button
            className="wcpss-btn wcpss-btn--ghost"
            disabled={testAll.isPending || activeCount === 0}
            onClick={() => testAll.mutate()}
          >
            {testAll.isPending ? "Testing…" : "Test all active"}
          </button>
          <button
            className="wcpss-btn"
            onClick={() => {
              setSelected(null);
              setAdding(true);
            }}
          >
            + Add webhook
          </button>
        </div>
      </div>

      {(selected || adding) && (
        <WebhookDrawer
          webhook={selected}
          onClose={() => {
            setSelected(null);
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}
