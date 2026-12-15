import { useState } from "react";
import { RefreshCw, RotateCcw } from "lucide-react";
import { isApiError } from "../app/AuthContext.js";
import {
  useReplayFailedWebhooks,
  useReplayWebhookEvent,
  useWebhookEvent,
  useWebhookEvents,
  type WebhookEvent
} from "../api/hooks.js";
import { FormAlert } from "../components/AuthLayout.js";

function statusPill(event: WebhookEvent) {
  return event.status === "succeeded" ? (
    <span className="wcpss-pill wcpss-pill--filled">succeeded</span>
  ) : (
    <span className="wcpss-pill wcpss-pill--vacant">failed</span>
  );
}

const ORIGIN_LABELS: Record<string, string> = {
  form: "Form",
  api: "API",
  test: "Test",
  replay: "Replay",
  unknown: "Unknown"
};

function originLabel(origin: string | null | undefined): string {
  return ORIGIN_LABELS[origin ?? "unknown"] ?? origin ?? "Unknown";
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function EventDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const detail = useWebhookEvent(id);
  const event = detail.data?.event;

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label="Webhook event detail">
        <div className="drawer__head">
          <h2>Webhook event #{id}</h2>
          <button className="drawer__close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="drawer__body">
          {detail.isLoading && <div className="wcpss-muted">Loading…</div>}
          {detail.isError && <FormAlert tone="error">Could not load the event.</FormAlert>}
          {event && (
            <>
              <dl className="kv">
                <dt>Received</dt>
                <dd>{formatDate(event.receivedAt)}</dd>
                <dt>Origin</dt>
                <dd>{originLabel(event.origin)}</dd>
                <dt>Status</dt>
                <dd>
                  {statusPill(event)} · HTTP {event.httpStatus}
                </dd>
                <dt>Error code</dt>
                <dd>{event.errorCode ?? "—"}</dd>
                <dt>Error</dt>
                <dd>{event.error ?? "—"}</dd>
                <dt>Form id</dt>
                <dd>{event.formId ?? "—"}</dd>
                <dt>Public ID</dt>
                <dd>{event.publicId ?? "—"}</dd>
                <dt>Submission id</dt>
                <dd>{event.submissionId ?? "—"}</dd>
                <dt>Auth</dt>
                <dd>{event.authResult}</dd>
                <dt>Remote IP</dt>
                <dd>{event.remoteIp ?? "—"}</dd>
                <dt>Replay of</dt>
                <dd>{event.replayOf ?? "—"}</dd>
                <dt>Payload</dt>
                <dd>
                  <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 12, margin: 0 }}>
                    {event.payloadRaw ? JSON.stringify(JSON.parse(event.payloadRaw), null, 2) : "—"}
                  </pre>
                </dd>
              </dl>
            </>
          )}
        </div>
        <div className="drawer__foot">
          <button className="wcpss-btn wcpss-btn--ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </aside>
    </>
  );
}

export function WebhookLogPage() {
  const [status, setStatus] = useState<"" | "succeeded" | "failed">("");
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const events = useWebhookEvents({ status, limit: 200 });
  const replayOne = useReplayWebhookEvent();
  const replayAll = useReplayFailedWebhooks();

  const list = events.data?.events ?? [];
  const failedIds = list.filter((e) => e.status === "failed" && e.payloadRaw !== null).map((e) => e.id);

  async function replay(id: number) {
    setError(null);
    try {
      await replayOne.mutateAsync(id);
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not replay the event.");
    }
  }

  async function replayFailed() {
    setError(null);
    try {
      await replayAll.mutateAsync(failedIds);
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not replay the failed events.");
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Webhook Log</h1>
          <div className="lede">Every inbound Google Forms webhook attempt, including rejected ones.</div>
        </div>
        <div className="spacer" style={{ flex: 1 }} />
        <button
          className="wcpss-btn wcpss-btn--ghost"
          onClick={() => void events.refetch()}
          disabled={events.isFetching}
        >
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {error && <FormAlert tone="error">{error}</FormAlert>}
      {events.isError && <FormAlert tone="error">Could not load the webhook log.</FormAlert>}

      <div className="wcpss-card">
        <div className="wcpss-card__head">
          <div>
            <div className="wcpss-card__title">Attempts</div>
            <div className="wcpss-card__sub">{events.data?.total ?? 0} total</div>
          </div>
          <div className="wcpss-row">
            <select
              className="wcpss-input"
              value={status}
              onChange={(e) => setStatus(e.target.value as "" | "succeeded" | "failed")}
              aria-label="Filter by status"
              style={{ maxWidth: 180 }}
            >
              <option value="">All statuses</option>
              <option value="succeeded">Succeeded</option>
              <option value="failed">Failed</option>
            </select>
            {failedIds.length > 0 && (
              <button
                className="wcpss-btn wcpss-btn--ghost"
                disabled={replayAll.isPending}
                onClick={() => void replayFailed()}
              >
                <RotateCcw size={14} /> Replay all failed ({failedIds.length})
              </button>
            )}
          </div>
        </div>

        <div className="wcpss-card__body">
          <div className="wcpss-table-wrap">
            <table className="wcpss-table wcpss-table--clickable">
              <thead>
                <tr>
                  <th>Received</th>
                  <th>Status</th>
                  <th>Origin</th>
                  <th>HTTP</th>
                  <th>Form</th>
                  <th>Public ID</th>
                  <th>Error</th>
                  <th style={{ textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {events.isLoading && (
                  <tr>
                    <td colSpan={8} className="wcpss-table-empty">
                      Loading webhook events…
                    </td>
                  </tr>
                )}
                {!events.isLoading && list.length === 0 && (
                  <tr>
                    <td colSpan={8} className="wcpss-table-empty">
                      No webhook attempts yet.
                    </td>
                  </tr>
                )}
                {list.map((event) => (
                  <tr key={event.id} onClick={() => setSelected(event.id)}>
                    <td>{formatDate(event.receivedAt)}</td>
                    <td>{statusPill(event)}</td>
                    <td>{originLabel(event.origin)}</td>
                    <td className="wcpss-mono">{event.httpStatus}</td>
                    <td>{event.formId ?? "—"}</td>
                    <td className="wcpss-mono">{event.publicId ?? "—"}</td>
                    <td>{event.errorCode ?? "—"}</td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
                      <button
                        className="wcpss-btn wcpss-btn--sm wcpss-btn--ghost"
                        disabled={event.status !== "failed" || replayOne.isPending}
                        onClick={() => void replay(event.id)}
                      >
                        Replay
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {selected !== null && <EventDrawer id={selected} onClose={() => setSelected(null)} />}
    </>
  );
}
