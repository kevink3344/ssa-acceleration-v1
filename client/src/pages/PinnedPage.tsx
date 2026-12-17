import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Pin, X } from "lucide-react";
import { isApiError } from "../app/AuthContext.js";
import { usePinnedSubmissions, useUnpinSubmission, type PinnedSubmission } from "../api/submissions.js";
import { SubmissionDrawer } from "../components/SubmissionDrawer.js";
import { FormAlert } from "../components/AuthLayout.js";

/**
 * Pinned submissions: the signed-in user's own pinned records, most recently
 * pinned first. Clicking a row opens the normal submission drawer; the X
 * unpins it.
 */
export function PinnedPage() {
  const pinned = usePinnedSubmissions();
  const unpin = useUnpinSubmission();
  const [searchParams, setSearchParams] = useSearchParams();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selected = (() => {
    const raw = searchParams.get("submissionId");
    const id = raw ? Number(raw) : NaN;
    return Number.isInteger(id) && id > 0 ? id : null;
  })();

  function openSubmission(id: number | null) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id === null) next.delete("submissionId");
        else next.set("submissionId", String(id));
        return next;
      },
      { replace: true }
    );
  }

  async function onUnpin(pin: PinnedSubmission) {
    setError(null);
    try {
      await unpin.mutateAsync(pin.submissionId);
      setNotice(`Unpinned ${pin.publicId ?? `submission #${pin.submissionId}`}`);
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not unpin this submission.");
    }
  }

  const list = pinned.data?.pinned ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Pinned</h1>
          <div className="lede">Submissions you pinned · only you see your pinned list</div>
        </div>
      </div>

      {notice && (
        <div style={{ marginBottom: 12 }}>
          <FormAlert tone="success">{notice}</FormAlert>
        </div>
      )}
      {error && (
        <div style={{ marginBottom: 12 }}>
          <FormAlert tone="error">{error}</FormAlert>
        </div>
      )}

      <div className="wcpss-table-wrap">
        <table className="wcpss-table wcpss-table--clickable wcpss-table--cards">
          <caption>
            {pinned.data ? `${list.length} pinned submission${list.length === 1 ? "" : "s"}` : "Loading…"}
          </caption>
          <thead>
            <tr>
              <th>Public ID</th>
              <th>Student</th>
              <th>School</th>
              <th style={{ textAlign: "right" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {pinned.isLoading && (
              <tr>
                <td colSpan={4} className="wcpss-table-empty">
                  Loading pinned submissions…
                </td>
              </tr>
            )}
            {!pinned.isLoading && list.length === 0 && (
              <tr>
                <td colSpan={4} className="wcpss-table-empty">
                  No pinned submissions yet. Open a submission and click the pin icon to add it here.
                </td>
              </tr>
            )}
            {list.map((pin) => (
              <tr
                key={pin.submissionId}
                tabIndex={0}
                onClick={() => openSubmission(pin.submissionId)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openSubmission(pin.submissionId);
                  }
                }}
              >
                <td data-label="Public ID">
                  <span className="wcpss-mono">{pin.publicId ?? `#${pin.submissionId}`}</span>
                </td>
                <td data-label="Student">
                  <span className="wcpss-cell-title">{pin.studentName}</span>
                </td>
                <td data-label="School">{pin.schoolName || "—"}</td>
                <td data-label="Actions" style={{ textAlign: "right", whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
                  <button
                    className="wcpss-btn wcpss-btn--sm wcpss-btn--ghost"
                    disabled={unpin.isPending}
                    onClick={() => void onUnpin(pin)}
                    title="Unpin"
                    aria-label={`Unpin ${pin.publicId ?? `submission #${pin.submissionId}`}`}
                  >
                    <X size={14} aria-hidden="true" /> Unpin
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="wcpss-muted" style={{ fontSize: 12, marginTop: 10 }}>
        <Pin size={12} aria-hidden="true" /> Open a submission from{" "}
        <Link to="/submissions" style={{ fontWeight: 700 }}>
          Submissions
        </Link>{" "}
        and click the pin icon in the detail panel to add it here.
      </div>

      {selected !== null && (
        <SubmissionDrawer
          submissionId={selected}
          onClose={() => openSubmission(null)}
          onSaved={(message) => setNotice(message)}
        />
      )}
    </>
  );
}
