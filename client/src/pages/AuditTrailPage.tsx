import { useState } from "react";
import { Link } from "react-router-dom";
import { Download, Search } from "lucide-react";
import { isApiError } from "../app/AuthContext.js";
import { downloadFile, useAudit } from "../api/hooks.js";
import { FormAlert } from "../components/AuthLayout.js";

const ACTIONS = [
  { value: "", label: "All actions" },
  { value: "submission.updated", label: "Submission updated" },
  { value: "submission.created", label: "Submission created" },
  { value: "submission.received", label: "Submission received" },
  { value: "submission.deleted", label: "Submission moved to Recycle Bin" },
  { value: "submission.restored", label: "Submission restored" },
  { value: "submission.purged", label: "Submission permanently deleted" },
  { value: "school_match.resolved", label: "School match resolved" },
  { value: "webhook.replayed", label: "Webhook replayed" },
  { value: "user.approved", label: "Account approved" },
  { value: "user.rejected", label: "Account rejected" },
  { value: "user.updated", label: "Account updated" },
  { value: "window.updated", label: "Window updated" },
  { value: "settings.updated", label: "Settings changed" }
];

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function actionPill(action: string) {
  const cls = action.startsWith("submission")
    ? "wcpss-pill--neutral"
    : action.startsWith("user") || action.startsWith("school")
      ? "wcpss-pill--filled"
      : action.startsWith("webhook")
        ? "wcpss-pill--accent"
        : "wcpss-pill--neutral";
  return <span className={`wcpss-pill ${cls}`}>{action}</span>;
}

function summarize(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return "—";
    return entries
      .map(([k, v]) => `${k}: ${v === null ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v)}`)
      .join("; ");
  }
  return String(value);
}

export function AuditTrailPage() {
  const [action, setAction] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);

  const audit = useAudit({ action: action || undefined, q: query || undefined, page, limit: 50 });
  const entries = audit.data?.entries ?? [];
  const total = audit.data?.total ?? 0;
  const pages = audit.data ? Math.max(1, Math.ceil(total / audit.data.limit)) : 1;

  async function exportCsv() {
    setError(null);
    try {
      const params = new URLSearchParams();
      if (action) params.set("action", action);
      if (query) params.set("q", query);
      const qs = params.toString();
      await downloadFile(
        `/api/audit/export.csv${qs ? `?${qs}` : ""}`,
        `ssa-audit-${new Date().toISOString().slice(0, 10)}.csv`
      );
    } catch (err) {
      setError(isApiError(err) ? err.message : "Export failed.");
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Audit Trail</h1>
          <div className="lede">
            Every change to a submission, account, or setting — who, when, and the before/after values.
          </div>
        </div>
      </div>

      {error && (
        <div style={{ marginBottom: 12 }}>
          <FormAlert tone="error">{error}</FormAlert>
        </div>
      )}

      <div className="toolbar">
        <div className="wcpss-search">
          <Search size={14} aria-hidden="true" />
          <input
            className="wcpss-input"
            placeholder="Search user, record, or change…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <div className="wcpss-select-wrap">
          <select
            className="wcpss-select"
            style={{ minWidth: 190 }}
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by action"
          >
            {ACTIONS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
        <div className="spacer" style={{ flex: 1 }} />
        <button className="wcpss-btn wcpss-btn--ghost" onClick={() => void exportCsv()}>
          <Download size={14} aria-hidden="true" /> CSV
        </button>
      </div>

      <div className="wcpss-table-wrap">
        <table className="wcpss-table">
          <caption>
            Most recent first · {total.toLocaleString()} entr{total === 1 ? "y" : "ies"}
          </caption>
          <thead>
            <tr>
              <th>When</th>
              <th>User</th>
              <th>Action</th>
              <th>Record</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {audit.isLoading && (
              <tr>
                <td colSpan={5} className="wcpss-table-empty">
                  Loading audit trail…
                </td>
              </tr>
            )}
            {!audit.isLoading && entries.length === 0 && (
              <tr>
                <td colSpan={5} className="wcpss-table-empty">
                  No audit entries match these filters.
                </td>
              </tr>
            )}
            {entries.map((e) => (
              <tr key={e.id}>
                <td className="wcpss-mono" style={{ whiteSpace: "nowrap" }}>
                  {formatDate(e.createdAt)}
                </td>
                <td>
                  <span className="wcpss-cell-title">{e.actorLabel}</span>
                  {e.ip && <span className="wcpss-cell-sub">{e.ip}</span>}
                </td>
                <td>{actionPill(e.action)}</td>
                <td className="wcpss-mono">
                  {e.entityType === "submission" && e.entityId ? (
                    <Link
                      to={`/submissions?submissionId=${encodeURIComponent(e.entityId)}`}
                      title="Open the submission record"
                    >
                      {e.entityType} #{e.entityId}
                    </Link>
                  ) : (
                    <>
                      {e.entityType}
                      {e.entityId ? ` #${e.entityId}` : ""}
                    </>
                  )}
                </td>
                <td>
                  {e.before && (
                    <div>
                      <span className="wcpss-muted">Before: </span>
                      {summarize(e.before)}
                    </div>
                  )}
                  {e.after && (
                    <div>
                      <span className="wcpss-muted">After: </span>
                      {summarize(e.after)}
                    </div>
                  )}
                  {!e.before && !e.after && "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="wcpss-table-foot">
          <span>Audit rows are append-only — they cannot be edited or deleted from the app.</span>
          <div className="wcpss-pager">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous page"
            >
              ‹
            </button>
            <button aria-current="page">{page}</button>
            <span style={{ padding: "0 6px" }}>of {pages}</span>
            <button
              disabled={page >= pages}
              onClick={() => setPage((p) => Math.min(pages, p + 1))}
              aria-label="Next page"
            >
              ›
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
