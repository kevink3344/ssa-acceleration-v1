import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ExternalLink, X } from "lucide-react";
import { useSubmission } from "../api/submissions.js";
import { useAuth, isApiError } from "../app/AuthContext.js";
import { FormAlert } from "./AuthLayout.js";
import { StatusPill, formatDateTime } from "./SubmissionBadges.js";

interface SharedPanelState {
  submissionId: number | null;
  open: (submissionId: number) => void;
  close: () => void;
}

const SharedPanelContext = createContext<SharedPanelState | null>(null);

/**
 * App-level state for the "shared with you" detail panel. Mounted once in the
 * shell so the bell dropdown and the Notifications page both open the same
 * right-side panel.
 */
export function SharedSubmissionPanelProvider({ children }: { children: ReactNode }) {
  const [submissionId, setSubmissionId] = useState<number | null>(null);
  const value = useMemo<SharedPanelState>(
    () => ({
      submissionId,
      open: (id: number) => setSubmissionId(id),
      close: () => setSubmissionId(null)
    }),
    [submissionId]
  );
  return (
    <SharedPanelContext.Provider value={value}>
      {children}
      {submissionId !== null && <SharedSubmissionPanel submissionId={submissionId} onClose={() => setSubmissionId(null)} />}
    </SharedPanelContext.Provider>
  );
}

/** Opens the shared-submission panel from a notification. No-op outside the provider. */
export function useSharedSubmissionPanel(): SharedPanelState | null {
  return useContext(SharedPanelContext);
}

function SharedSubmissionPanel({ submissionId, onClose }: { submissionId: number; onClose: () => void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const detail = useSubmission(submissionId);
  const submission = detail.data?.submission ?? null;

  function openFull() {
    onClose();
    navigate(`/submissions?submissionId=${submissionId}`);
  }

  return (
    <>
      <div className="scrim is-open" onClick={onClose} aria-hidden="true" />
      <aside className="drawer shared-panel" role="dialog" aria-label="Shared submission" aria-modal="true">
        <div className="drawer__head">
          <div className="wcpss-row">
            {submission && (
              <>
                <span className="wcpss-pill wcpss-pill--neutral">{submission.requestArea}</span>
                <span className="wcpss-mono" style={{ fontSize: 12, color: "var(--wcpss-muted)" }}>
                  {submission.publicId}
                </span>
              </>
            )}
            <button className="drawer__close" onClick={onClose} aria-label="Close shared submission" title="Close (Esc)">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <h2 style={{ marginTop: 8 }}>
            {submission ? `${submission.studentFirstName} ${submission.studentLastName}` : "Shared submission"}
          </h2>
          {submission && (
            <div className="wcpss-muted" style={{ fontSize: 12.5 }}>
              {submission.schoolName ?? submission.schoolNameRaw} · Grade {submission.studentGradeLevel ?? "—"} ·{" "}
              {submission.calendarType}
            </div>
          )}
        </div>

        <div className="drawer__body">
          {detail.isLoading && <div className="wcpss-muted">Loading submission…</div>}
          {detail.error && (
            <FormAlert tone="error">
              {isApiError(detail.error) ? detail.error.message : "Could not load this submission."}
            </FormAlert>
          )}

          {submission && (
            <>
              <dl className="kv">
                <dt>Submitted by</dt>
                <dd>
                  <div style={{ fontWeight: 600, color: "var(--wcpss-ink-strong)" }}>{submission.parentName}</div>
                  <div style={{ fontSize: 12, color: "var(--wcpss-muted)" }}>{submission.email}</div>
                </dd>
                <dt>Status</dt>
                <dd>
                  <StatusPill submission={submission} />
                </dd>
                <dt>Student</dt>
                <dd>
                  {submission.studentFirstName} {submission.studentLastName}
                </dd>
                <dt>Student ID</dt>
                <dd className="wcpss-mono">{submission.studentId}</dd>
                <dt>School</dt>
                <dd>{submission.schoolName ?? submission.schoolNameRaw}</dd>
                <dt>Parent</dt>
                <dd>{submission.parentName}</dd>
                <dt>Email</dt>
                <dd>{submission.email}</dd>
                <dt>Request area</dt>
                <dd>{submission.requestArea}</dd>
                <dt>Received</dt>
                <dd>{formatDateTime(submission.receivedAt)}</dd>
                <dt>Qualified</dt>
                <dd>{submission.qualified === "yes" ? "Yes" : submission.qualified === "no" ? "No" : "Pending"}</dd>
                <dt>Parent permission</dt>
                <dd>
                  {submission.parentPermission === "yes"
                    ? "Yes"
                    : submission.parentPermission === "no"
                      ? "No"
                      : "Pending"}
                </dd>
              </dl>

              <button type="button" className="wcpss-btn shared-panel__open" onClick={openFull}>
                <ExternalLink size={14} aria-hidden="true" /> Open submission
              </button>
            </>
          )}
        </div>

        <div className="drawer__foot">
          <button type="button" className="wcpss-btn wcpss-btn--ghost" onClick={onClose}>
            Close
          </button>
          {submission && (
            <button type="button" className="wcpss-btn" onClick={openFull}>
              Open submission
            </button>
          )}
        </div>
      </aside>
      {user && <span className="wcpss-sr-only">Signed in as {user.email}</span>}
    </>
  );
}
