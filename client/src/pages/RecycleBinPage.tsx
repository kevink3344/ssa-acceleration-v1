import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw, Search, Trash2 } from "lucide-react";
import { isApiError, useAuth } from "../app/AuthContext.js";
import { useSchools } from "../api/hooks.js";
import {
  usePermanentDeleteSubmission,
  useRecycleBin,
  useRestoreSubmission,
  useSubmissionYears,
  type RecycleBinFilters,
  type Submission
} from "../api/submissions.js";
import { FormAlert } from "../components/AuthLayout.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { formatDateTime, TestPill } from "../components/SubmissionBadges.js";

/**
 * Recycle Bin (SSA staff and admins only): deleted submissions, newest
 * deletion first. Each row can be restored to the live grid or permanently
 * deleted (irreversible, behind a second confirmation).
 */
export function RecycleBinPage() {
  const { isAdmin } = useAuth();
  const years = useSubmissionYears();
  const schools = useSchools();
  const [schoolYear, setSchoolYear] = useState("");
  const [schoolId, setSchoolId] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [purging, setPurging] = useState<Submission | null>(null);
  const [purgeError, setPurgeError] = useState<string | null>(null);

  const restore = useRestoreSubmission();
  const purge = usePermanentDeleteSubmission();

  const filters: RecycleBinFilters = useMemo(
    () => ({
      schoolYear: schoolYear || undefined,
      schoolId: schoolId || undefined,
      q: query || undefined,
      page,
      limit: 25
    }),
    [schoolYear, schoolId, query, page]
  );

  const list = useRecycleBin(filters);
  const totalPages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.limit)) : 1;

  function resetToFirstPage<T>(setter: (v: T) => void) {
    return (value: T) => {
      setter(value);
      setPage(1);
    };
  }

  async function onRestore(s: Submission) {
    setError(null);
    setNotice(null);
    try {
      await restore.mutateAsync(s.id);
      setNotice(`Restored ${s.publicId} to Submissions`);
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not restore this submission.");
    }
  }

  async function onPurge(reason: string) {
    void reason;
    if (!purging || purge.isPending) return;
    setPurgeError(null);
    try {
      await purge.mutateAsync(purging.id);
      setNotice(`Permanently deleted ${purging.publicId}`);
      setPurging(null);
    } catch (err) {
      setPurgeError(isApiError(err) ? err.message : "Could not permanently delete this submission.");
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Recycle Bin</h1>
          <div className="lede">Deleted submissions · restore them or delete them permanently</div>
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

      <div className="toolbar">
        <div className="wcpss-select-wrap">
          <select
            className="wcpss-select"
            style={{ minWidth: 140 }}
            value={schoolYear}
            onChange={(e) => resetToFirstPage(setSchoolYear)(e.target.value)}
            aria-label="School year"
          >
            <option value="">All years</option>
            {(years.data?.years ?? []).map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
        <div className="wcpss-select-wrap">
          <select
            className="wcpss-select"
            style={{ minWidth: 200 }}
            value={schoolId}
            onChange={(e) => resetToFirstPage(setSchoolId)(e.target.value)}
            aria-label="School"
          >
            <option value="">All schools</option>
            {(schools.data?.schools ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="wcpss-search">
          <Search size={14} aria-hidden="true" />
          <input
            className="wcpss-input"
            placeholder="Search student, parent, or ID…"
            value={query}
            onChange={(e) => resetToFirstPage(setQuery)(e.target.value)}
          />
        </div>
      </div>

      <div className="wcpss-table-wrap">
        <table className="wcpss-table wcpss-table--cards">
          <caption>
            {list.data
              ? `${list.data.total} deleted submission${list.data.total === 1 ? "" : "s"}`
              : "Loading…"}
          </caption>
          <thead>
            <tr>
              <th>Student</th>
              <th>Student ID</th>
              <th>School</th>
              <th>Area</th>
              <th>Deleted</th>
              <th>Deleted by</th>
              <th>Reason</th>
              <th style={{ textAlign: "right" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={8} className="wcpss-table-empty">
                  Loading deleted submissions…
                </td>
              </tr>
            )}
            {list.error && (
              <tr>
                <td colSpan={8} className="wcpss-table-empty">
                  {isApiError(list.error) ? list.error.message : "Could not load the Recycle Bin."}
                </td>
              </tr>
            )}
            {list.data?.submissions.length === 0 && (
              <tr>
                <td colSpan={8} className="wcpss-table-empty">
                  The Recycle Bin is empty.
                </td>
              </tr>
            )}
            {list.data?.submissions.map((s) => (
              <tr key={s.id}>
                <td data-label="Student">
                  <span className="wcpss-cell-title">
                    {s.studentLastName}, {s.studentFirstName}
                  </span>
                  <span className="wcpss-cell-sub">
                    {s.publicId}
                    {isAdmin && <TestPill submission={s} />}
                  </span>
                </td>
                <td className="wcpss-mono" data-label="Student ID">
                  {s.studentId}
                </td>
                <td data-label="School">{s.schoolName ?? s.schoolNameRaw}</td>
                <td data-label="Area">{s.requestArea}</td>
                <td className="wcpss-mono" data-label="Deleted">
                  {s.deletedAt ? formatDateTime(s.deletedAt) : "—"}
                </td>
                <td data-label="Deleted by">{s.deletedByName ?? "—"}</td>
                <td data-label="Reason">{s.deleteReason ?? "—"}</td>
                <td data-label="Actions" style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <span className="recycle-actions">
                    <button
                      type="button"
                      className="wcpss-btn wcpss-btn--sm wcpss-btn--ghost"
                      disabled={restore.isPending}
                      onClick={() => void onRestore(s)}
                      title="Restore to Submissions"
                    >
                      <RotateCcw size={14} aria-hidden="true" /> Restore
                    </button>
                    <button
                      type="button"
                      className="wcpss-btn wcpss-btn--sm wcpss-btn--danger"
                      disabled={purge.isPending}
                      onClick={() => {
                        setPurgeError(null);
                        setPurging(s);
                      }}
                      title="Delete permanently"
                    >
                      <Trash2 size={14} aria-hidden="true" /> Delete permanently
                    </button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="wcpss-table-foot">
          <span>Rows per page: {list.data?.limit ?? 25}</span>
          <div className="wcpss-pager">
            <button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} aria-label="Previous page">
              <ChevronLeft size={14} aria-hidden="true" />
            </button>
            <button aria-current="page">{page}</button>
            <span style={{ padding: "0 6px" }}>of {totalPages}</span>
            <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {purging && (
        <ConfirmDialog
          title="Permanently delete?"
          message={`Are you sure? This cannot be undone. ${purging.studentFirstName} ${purging.studentLastName} (${purging.publicId}) and its comments and Student ID checks will be permanently deleted.`}
          confirmLabel="Delete permanently"
          busyLabel="Deleting…"
          error={purgeError}
          busy={purge.isPending}
          onConfirm={(reason) => void onPurge(reason)}
          onCancel={() => setPurging(null)}
        />
      )}
    </>
  );
}
