import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { isApiError } from "../app/AuthContext.js";
import {
  useCreateGoogleFormWebhook,
  useDeleteGoogleFormWebhook,
  useGoogleFormWebhooks,
  useSchools,
  useTestGoogleWebhook,
  useUpdateGoogleFormWebhook,
  type GoogleFormWebhook
} from "../api/hooks.js";
import { FormAlert } from "./AuthLayout.js";
import { CollapsibleCard } from "./CollapsibleCard.js";

const FORM_KEYS = [
  { value: "ssa-standard", label: "Standard (Leadership, Modified, Tracks 1–3, Traditional)" },
  { value: "ssa-track4", label: "Track 4 Calendar Only" }
];

const WIDTH_KEY = "ssa.gfwDrawer.width";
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

function formKeyLabel(key: string): string {
  const found = FORM_KEYS.find((f) => f.value === key);
  return found ? found.label.split(" (")[0]! : key;
}

interface DrawerProps {
  webhook: GoogleFormWebhook | null; // null = adding a new one
  onClose: () => void;
}

/**
 * Slide-out panel for one Google Form webhook: its details (name, base URL,
 * form key), the active toggle, and the test form. The test sends a sample
 * submission through the same intake path as the live Apps Script, so staff
 * can confirm the pipeline end-to-end.
 */
function GoogleFormWebhookDrawer({ webhook, onClose }: DrawerProps) {
  const create = useCreateGoogleFormWebhook();
  const update = useUpdateGoogleFormWebhook();
  const remove = useDeleteGoogleFormWebhook();
  const test = useTestGoogleWebhook();
  const schools = useSchools();

  const [form, setForm] = useState({
    name: webhook?.name ?? "",
    baseUrl: webhook?.baseUrl ?? "",
    formKey: webhook?.formKey ?? FORM_KEYS[0]!.value,
    isActive: webhook?.isActive ?? true
  });
  const [error, setError] = useState<string | null>(null);
  const [width, setWidth] = useState(readWidth);
  const [resizing, setResizing] = useState(false);

  const [testName, setTestName] = useState("");
  const [testStudentId, setTestStudentId] = useState("");
  const [testSchoolId, setTestSchoolId] = useState("");
  const [testFormKey, setTestFormKey] = useState(webhook?.formKey ?? FORM_KEYS[0]!.value);
  const [testError, setTestError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ publicId: string | null; eventId: number | null; name: string } | null>(
    null
  );

  useEffect(() => {
    setForm({
      name: webhook?.name ?? "",
      baseUrl: webhook?.baseUrl ?? "",
      formKey: webhook?.formKey ?? FORM_KEYS[0]!.value,
      isActive: webhook?.isActive ?? true
    });
    setTestFormKey(webhook?.formKey ?? FORM_KEYS[0]!.value);
    setError(null);
    setTestError(null);
    setTestResult(null);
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
            baseUrl: form.baseUrl.trim() || null,
            isActive: form.isActive
          }
        });
      } else {
        await create.mutateAsync({
          name: form.name,
          baseUrl: form.baseUrl.trim() || null,
          formKey: form.formKey,
          isActive: form.isActive
        });
      }
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not save this webhook.");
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

  async function sendTest() {
    setTestError(null);
    setTestResult(null);
    try {
      const res = await test.mutateAsync({
        name: testName.trim(),
        form_key: testFormKey,
        ...(testStudentId.trim() ? { student_id: testStudentId.trim() } : {}),
        ...(testSchoolId ? { school_id: Number(testSchoolId) } : {})
      });
      setTestResult({ publicId: res.public_id, eventId: res.event_id, name: res.name });
      setTestName("");
    } catch (err) {
      setTestError(isApiError(err) ? err.message : "Could not send the test webhook.");
    }
  }

  const busy = create.isPending || update.isPending;

  return (
    <>
      <div className="scrim is-open" onClick={onClose} aria-hidden="true" />
      <aside
        className={resizing ? "drawer is-resizing" : "drawer"}
        style={{ "--drawer-width": `${width}px` } as React.CSSProperties}
        aria-label={webhook ? `Google Form webhook ${webhook.name}` : "New Google Form webhook"}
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
              <span className={webhook.isActive ? "wcpss-pill wcpss-pill--filled" : "wcpss-pill wcpss-pill--neutral"}>
                {webhook.isActive ? "Active" : "Inactive"}
              </span>
            )}
            <button className="drawer__close" onClick={onClose} aria-label="Close panel" title="Close (Esc)">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <h2 style={{ marginTop: 8 }}>{webhook ? webhook.name : "New Google Form webhook"}</h2>
          <div className="wcpss-muted" style={{ fontSize: 12.5 }}>
            {webhook
              ? `Form key ${webhook.formKey} · last saved ${new Date(webhook.updatedAt).toLocaleString()}`
              : "Register a Google Form so its Apps Script can post submissions"}
          </div>
        </div>

        <div className="drawer__body">
          <fieldset className="fieldset">
            <legend>{webhook ? "Details" : "New webhook"}</legend>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="gfw-detail-name">
                Form name
              </label>
              <input
                id="gfw-detail-name"
                className="wcpss-input"
                placeholder="e.g. Standard 2027"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="gfw-detail-url">
                Webhook base URL
              </label>
              <input
                id="gfw-detail-url"
                className="wcpss-input"
                placeholder="https://…/api/webhook/google"
                value={form.baseUrl}
                onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
              />
              <span className="wcpss-muted" style={{ fontSize: 12 }}>
                The URL the Apps Script posts to. The shared secret is sent in the{" "}
                <code className="mono-inline">X-Webhook-Secret</code> header.
              </span>
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="gfw-detail-key">
                Form key
              </label>
              <select
                id="gfw-detail-key"
                className="wcpss-input"
                value={form.formKey}
                disabled={Boolean(webhook)}
                onChange={(e) => setForm({ ...form, formKey: e.target.value })}
              >
                {FORM_KEYS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
              {webhook && (
                <span className="wcpss-muted" style={{ fontSize: 12 }}>
                  The form key identifies the form in the payload; it cannot be changed after creation.
                </span>
              )}
            </div>
            <label className="wcpss-checkbox">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
              Active — accepting submissions
            </label>
          </fieldset>

          {webhook && (
            <fieldset className="fieldset">
              <legend>Test webhook</legend>
              {testError && <FormAlert tone="error">{testError}</FormAlert>}
              {testResult && (
                <FormAlert tone="success">
                  Test webhook accepted for <b>{testResult.name}</b> — submission{" "}
                  <code className="mono-inline">{testResult.publicId ?? "created"}</code>
                  {testResult.eventId ? ` (event #${testResult.eventId})` : ""}.
                </FormAlert>
              )}
              <div className="form-grid">
                <div className="wcpss-field">
                  <label className="wcpss-label" htmlFor="gfw-test-name">
                    Name
                  </label>
                  <input
                    id="gfw-test-name"
                    className="wcpss-input"
                    placeholder="e.g. Jane Smith"
                    value={testName}
                    onChange={(e) => setTestName(e.target.value)}
                  />
                </div>
                <div className="wcpss-field">
                  <label className="wcpss-label" htmlFor="gfw-test-student-id">
                    Student ID
                  </label>
                  <input
                    id="gfw-test-student-id"
                    className="wcpss-input"
                    placeholder="e.g. 1049283"
                    value={testStudentId}
                    onChange={(e) => setTestStudentId(e.target.value)}
                  />
                </div>
                <div className="wcpss-field">
                  <label className="wcpss-label" htmlFor="gfw-test-school">
                    School
                  </label>
                  <select
                    id="gfw-test-school"
                    className="wcpss-input"
                    value={testSchoolId}
                    onChange={(e) => setTestSchoolId(e.target.value)}
                  >
                    <option value="">Apex Elementary (default)</option>
                    {(schools.data?.schools ?? []).map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="wcpss-field">
                  <label className="wcpss-label" htmlFor="gfw-test-form">
                    Form
                  </label>
                  <select
                    id="gfw-test-form"
                    className="wcpss-input"
                    value={testFormKey}
                    onChange={(e) => setTestFormKey(e.target.value)}
                  >
                    {FORM_KEYS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="wcpss-row">
                <button
                  className="wcpss-btn"
                  disabled={test.isPending || !testName.trim()}
                  onClick={() => void sendTest()}
                >
                  {test.isPending ? "Sending…" : "Send test webhook"}
                </button>
              </div>
            </fieldset>
          )}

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
          <button className="wcpss-btn" disabled={busy || !form.name.trim()} onClick={() => void save()}>
            {busy ? "Saving…" : webhook ? "Save webhook" : "Add webhook"}
          </button>
        </div>
      </aside>
    </>
  );
}

/**
 * Google Forms webhook settings: one row per registered form. Open a row to
 * see its details (name, base URL, form key), toggle it, or send a test.
 */
export function GoogleFormWebhookSection() {
  const webhooks = useGoogleFormWebhooks();
  const update = useUpdateGoogleFormWebhook();

  const [selected, setSelected] = useState<GoogleFormWebhook | null>(null);
  const [adding, setAdding] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const list = webhooks.data?.webhooks ?? [];
  const activeCount = list.filter((w) => w.isActive).length;

  function openWebhook(webhook: GoogleFormWebhook) {
    setAdding(false);
    setSelected(webhook);
  }

  async function toggle(webhook: GoogleFormWebhook) {
    setActionError(null);
    try {
      await update.mutateAsync({ id: webhook.id, body: { isActive: !webhook.isActive } });
    } catch (err) {
      setActionError(isApiError(err) ? err.message : "Could not change the toggle.");
    }
  }

  return (
    <>
      <CollapsibleCard
        id="google-form-webhook"
        title="Google Forms webhook"
        subtitle="Registered Google Forms · open a row to see its details and send a test"
        actions={
          <span className={activeCount > 0 ? "wcpss-pill wcpss-pill--filled" : "wcpss-pill wcpss-pill--vacant"}>
            {activeCount} of {list.length} active
          </span>
        }
        footer={
          <>
            <span>Open a row to view its details, test it, or edit it. Changes are recorded in the Audit Trail.</span>
            <button
              className="wcpss-btn"
              onClick={() => {
                setSelected(null);
                setAdding(true);
              }}
            >
              + Add webhook
            </button>
          </>
        }
      >
        {actionError && <FormAlert tone="error">{actionError}</FormAlert>}

        <div className="wcpss-table-wrap">
          <table className="wcpss-table wcpss-table--clickable">
            <thead>
              <tr>
                <th>Form name</th>
                <th>Form key</th>
                <th>Base URL</th>
                <th>Active</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {webhooks.isLoading && (
                <tr>
                  <td colSpan={5} className="wcpss-table-empty">
                    Loading Google Form webhooks…
                  </td>
                </tr>
              )}
              {!webhooks.isLoading && list.length === 0 && (
                <tr>
                  <td colSpan={5} className="wcpss-table-empty">
                    No Google Form webhooks yet. Add one for each form the Apps Script posts to.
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
                  </td>
                  <td>
                    <span className="wcpss-pill wcpss-pill--neutral">{formKeyLabel(webhook.formKey)}</span>
                  </td>
                  <td className="wcpss-mono" style={{ fontSize: 11.5, wordBreak: "break-all" }}>
                    {webhook.baseUrl ?? "—"}
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <label
                      className="wcpss-checkbox"
                      title={webhook.isActive ? "Active — accepting submissions" : "Inactive"}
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
      </CollapsibleCard>

      {(selected || adding) && (
        <GoogleFormWebhookDrawer
          webhook={selected}
          onClose={() => {
            setSelected(null);
            setAdding(false);
          }}
        />
      )}
    </>
  );
}
