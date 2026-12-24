import { useEffect, useRef, useState } from "react";
import { Forward, Pin, RotateCw, Trash2, X } from "lucide-react";
import type { Submission, SubmissionComment, SubmissionUpdate } from "../api/submissions.js";
import {
  useAddComment,
  useDeleteSubmission,
  usePinSubmission,
  usePinnedSubmissions,
  useSubmission,
  useSubmissionChecks,
  useUnpinSubmission,
  useUpdateSubmission,
  useVerifyStudentId
} from "../api/submissions.js";
import { useSchools, useWindows, type WindowInfo } from "../api/hooks.js";
import { useAuth, isApiError } from "../app/AuthContext.js";
import { FormAlert } from "./AuthLayout.js";
import { TestPill, VerifiedBadge, formatDateTime } from "./SubmissionBadges.js";
import { ShareSubmissionModal } from "./ShareSubmissionModal.js";
import { SubmissionAttachmentsPanel } from "./SubmissionAttachmentsPanel.js";
import { ConfirmDialog } from "./ConfirmDialog.js";

interface Props {
  submissionId: number;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const CALENDARS = ["Traditional", "Modified", "Leadership Academies", "Track 1", "Track 2", "Track 3", "Track 4"];

const DRAWER_WIDTH_KEY = "ssa.drawer.width";
const MIN_WIDTH = 360;
const MAX_WIDTH = 1100;

function readDrawerWidth(): number {
  try {
    const stored = Number(localStorage.getItem(DRAWER_WIDTH_KEY));
    if (Number.isFinite(stored) && stored >= MIN_WIDTH) return Math.min(stored, MAX_WIDTH);
  } catch {
    // ignore storage failures
  }
  return 480;
}

/**
 * Slide-out review panel. Qualified and Parent permission start blank —
 * NULL means "not yet reviewed", never "No".
 *
 * The panel is resizable: drag the handle on its left edge (or focus it and
 * use the arrow keys). The width is remembered across sessions.
 */
export function SubmissionDrawer({ submissionId, onClose, onSaved }: Props) {
  const { user, isStaff } = useAuth();
  const detail = useSubmission(submissionId);
  const update = useUpdateSubmission();
  const remove = useDeleteSubmission();
  const addComment = useAddComment(submissionId);
  const verify = useVerifyStudentId(submissionId);
  const checks = useSubmissionChecks(submissionId);
  const schools = useSchools();
  const windows = useWindows();
  const pinned = usePinnedSubmissions();
  const pin = usePinSubmission();
  const unpin = useUnpinSubmission();

  const [form, setForm] = useState<FormState | null>(null);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"general" | "details" | "activity" | "attachments">("general");
  const [width, setWidth] = useState(readDrawerWidth);
  const [resizing, setResizing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const resizingRef = useRef(false);
  const widthRef = useRef(width);

  const submission = detail.data?.submission ?? null;
  const isPinned = Boolean(pinned.data?.pinned.some((p) => p.submissionId === submissionId));
  const pinBusy = pin.isPending || unpin.isPending;
  const reviewBusy = update.isPending;
  const receivedAtDirty = Boolean(
    submission && form && toLocalInput(form.receivedAt) !== toLocalInput(submission.receivedAt)
  );
  const receivedAtWindow = (() => {
    if (!submission || !form || !receivedAtDirty) return null;
    const parsed = parseLocalInput(form.receivedAt);
    if (!parsed) return { valid: false as const };
    const win = windows.data?.windows.find((w) => w.schoolYear === submission.schoolYear);
    if (!win) return { valid: true as const, within: false, range: null };
    const range = pickRange(win, form.calendarType);
    if (!range) return { valid: true as const, within: false, range: null };
    const opens = new Date(range.opensAt);
    const closes = new Date(range.closesAt);
    const within = parsed.getTime() >= opens.getTime() && parsed.getTime() <= closes.getTime();
    return {
      valid: true as const,
      within,
      range: `${range.name}: from ${formatDateTime(range.opensAt)} to ${formatDateTime(range.closesAt)}`
    };
  })();
  const windowRange = (() => {
    if (!submission) return null;
    const win = windows.data?.windows.find((w) => w.schoolYear === submission.schoolYear);
    if (!win) return null;
    const range = pickRange(win, submission.calendarType);
    if (!range) return null;
    return `${range.name}: from ${formatDateTime(range.opensAt)} to ${formatDateTime(range.closesAt)}`;
  })();

  useEffect(() => {
    if (submission) setForm(fromSubmission(submission));
  }, [submission]);

  // Esc closes the panel.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function clampWidth(next: number): number {
    const maxByViewport = Math.round(window.innerWidth * 0.92);
    return Math.min(Math.max(next, MIN_WIDTH), Math.min(MAX_WIDTH, maxByViewport));
  }

  function persistWidth(next: number) {
    try {
      localStorage.setItem(DRAWER_WIDTH_KEY, String(next));
    } catch {
      // ignore storage failures
    }
  }

  function startResize(e: React.PointerEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizingRef.current = true;
    setResizing(true);
  }

  function onResizeMove(e: React.PointerEvent<HTMLButtonElement>) {
    if (!resizingRef.current) return;
    const next = clampWidth(window.innerWidth - e.clientX);
    widthRef.current = next;
    setWidth(next);
  }

  function endResize(e: React.PointerEvent<HTMLButtonElement>) {
    if (!resizingRef.current) return;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    resizingRef.current = false;
    setResizing(false);
    persistWidth(widthRef.current);
  }

  function onResizeKey(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const delta = e.key === "ArrowLeft" ? 24 : -24;
    const next = clampWidth(widthRef.current + delta);
    widthRef.current = next;
    setWidth(next);
    persistWidth(next);
  }

  async function save() {
    if (!submission || !form) return;
    setError(null);
    const body: SubmissionUpdate = {
      rowVersion: submission.rowVersion,
      score: form.score.trim() === "" ? null : Number(form.score),
      scoreNote: form.scoreNote.trim() || null,
      qualified: form.qualified,
      parentPermission: form.parentPermission,
      ssaFolder: form.ssaFolder,
      currentPlacement: form.currentPlacement || null,
      additionalInformation: form.additionalInformation || null
    };
    if (isStaff) {
      Object.assign(body, {
        studentFirstName: form.studentFirstName,
        studentLastName: form.studentLastName,
        studentGradeLevel: form.studentGradeLevel || null,
        studentId: form.studentId,
        parentName: form.parentName,
        email: form.email,
        requestArea: form.requestArea,
        homeroomTeacher: form.homeroomTeacher || null,
        calendarType: form.calendarType,
        schoolId: form.schoolId ? Number(form.schoolId) : null,
        receivedAt: (parseLocalInput(form.receivedAt) ?? new Date(form.receivedAt)).toISOString()
      });
    }
    try {
      await update.mutateAsync({ id: submission.id, body });
      onSaved(`Saved ${submission.publicId}`);
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not save changes.");
    }
  }

  async function postComment() {
    if (!comment.trim()) return;
    await addComment.mutateAsync(comment.trim());
    setComment("");
  }

  async function confirmDelete(reason: string) {
    if (!submission || remove.isPending) return;
    setDeleteError(null);
    try {
      await remove.mutateAsync({ id: submission.id, reason });
      setConfirmingDelete(false);
      onSaved(`Moved ${submission.publicId} to Recycle Bin`);
      onClose();
    } catch (err) {
      setDeleteError(isApiError(err) ? err.message : "Could not delete this submission.");
    }
  }

  /**
   * Marks the record reviewed (or not reviewed) immediately, without waiting
   * for Save changes. Uses the current rowVersion so a concurrent edit still
   * surfaces as a conflict.
   */
  async function toggleReviewed() {
    if (!submission || reviewBusy) return;
    setError(null);
    try {
      await update.mutateAsync({
        id: submission.id,
        body: { rowVersion: submission.rowVersion, reviewed: !submission.reviewedAt }
      });
      onSaved(submission.reviewedAt ? `Marked ${submission.publicId} not reviewed` : `Marked ${submission.publicId} reviewed`);
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not update the reviewed state.");
    }
  }

  return (
    <>
      <div className="scrim is-open" onClick={onClose} aria-hidden="true" />
      <aside
        className={resizing ? "drawer is-resizing" : "drawer"}
        style={{ "--drawer-width": `${width}px` } as React.CSSProperties}
        aria-label="Submission detail"
        aria-hidden={false}
      >
        <button
          type="button"
          className="drawer__resizer"
          aria-label="Resize detail panel"
          title="Drag to resize (arrow keys also work)"
          onPointerDown={startResize}
          onPointerMove={onResizeMove}
          onPointerUp={endResize}
          onPointerCancel={endResize}
          onKeyDown={onResizeKey}
        />
        <div className="drawer__head">
          <div className="wcpss-row">
            {submission && (
              <>
                <span className="wcpss-pill wcpss-pill--neutral">{submission.requestArea}</span>
                <span className="wcpss-mono" style={{ fontSize: 12, color: "var(--wcpss-muted)" }}>
                  {submission.publicId}
                </span>
                <TestPill submission={submission} />
              </>
            )}
            {submission && (
              <button
                type="button"
                className="pin-btn share-btn"
                onClick={() => setSharing(true)}
                title="Share this submission"
                aria-label="Share this submission"
              >
                <Forward size={17} aria-hidden="true" />
              </button>
            )}
            {submission && (
              <button
                type="button"
                className={isPinned ? "pin-btn is-pinned" : "pin-btn"}
                disabled={pinBusy}
                onClick={() => (isPinned ? unpin.mutate(submission.id) : pin.mutate(submission.id))}
                title={isPinned ? "Unpin this submission" : "Pin this submission"}
                aria-label={isPinned ? "Unpin this submission" : "Pin this submission"}
                aria-pressed={isPinned}
              >
                <Pin size={17} aria-hidden="true" />
              </button>
            )}
            <button className="drawer__close" onClick={onClose} aria-label="Close detail panel" title="Close (Esc)">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <h2 style={{ marginTop: 8 }}>
            {submission ? `${submission.studentFirstName} ${submission.studentLastName}` : "Loading…"}
          </h2>
          {submission && (
            <div className="wcpss-muted" style={{ fontSize: 12.5 }}>
              {submission.schoolName ?? submission.schoolNameRaw} · Grade {submission.studentGradeLevel ?? "—"} ·{" "}
              {submission.calendarType}
              {submission.homeroomTeacher ? ` · ${submission.homeroomTeacher}` : ""}
            </div>
          )}
        </div>

        <div className="drawer__body">
          {detail.isLoading && <div className="wcpss-muted">Loading submission…</div>}
          {detail.error && <FormAlert tone="error">{isApiError(detail.error) ? detail.error.message : "Could not load this submission."}</FormAlert>}

          {submission && form && (
            <>
              <div className="drawer-tabs" role="tablist" aria-label="Submission sections">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "general"}
                  className={tab === "general" ? "drawer-tab is-active" : "drawer-tab"}
                  onClick={() => setTab("general")}
                >
                  General
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "details"}
                  className={tab === "details" ? "drawer-tab is-active" : "drawer-tab"}
                  onClick={() => setTab("details")}
                >
                  Details
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "activity"}
                  className={tab === "activity" ? "drawer-tab is-active" : "drawer-tab"}
                  onClick={() => setTab("activity")}
                >
                  Activity
                  <span className="drawer-tab__count">{detail.data?.comments.length ?? 0}</span>

                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "attachments"}
                  className={tab === "attachments" ? "drawer-tab is-active" : "drawer-tab"}
                  onClick={() => setTab("attachments")}
                >
                  Attachments
                  <span className="drawer-tab__count">{detail.data?.attachments?.length ?? 0}</span>
                </button>
              </div>

              {tab === "general" && (
              <div className="drawer-panel" role="tabpanel" aria-label="General">
              <dl className="kv">
                <dt>Student ID</dt>
                <dd className="wcpss-mono student-id-row">
                  <span>{submission.studentId}</span>
                  <VerifiedBadge submission={submission} />
                  <button
                    type="button"
                    className="recheck-btn"
                    onClick={() => verify.mutate()}
                    disabled={verify.isPending}
                    title="Re-check Student ID"
                    aria-label="Re-check Student ID"
                  >
                    <RotateCw className={verify.isPending ? "is-spinning" : undefined} aria-hidden="true" />
                  </button>
                  {verify.data && (
                    <span
                      className={
                        verify.data.status === "verified"
                          ? "wcpss-pill wcpss-pill--filled"
                          : verify.data.status === "invalid" || verify.data.status === "assumed"
                            ? "wcpss-pill wcpss-pill--vacant"
                            : "wcpss-pill wcpss-pill--neutral"
                      }
                      style={{ marginLeft: 6 }}
                    >
                      {verify.data.status === "assumed" ? "not validated" : verify.data.status} · {verify.data.latencyMs} ms
                    </span>
                  )}
                  {submission.studentCanvasId && (
                    <span className="wcpss-muted" style={{ marginLeft: 8, fontSize: 12 }}>
                      Canvas {submission.studentCanvasId}
                    </span>
                  )}
                  {checks.data && checks.data.checks.length > 0 && (
                    <ul className="check-list">
                      {latestChecks(checks.data.checks).map((c) => (
                        <li key={c.id}>
                          <span className="wcpss-muted">{c.webhookName}</span>{" "}
                          <span className={`check-status is-${c.status}`}>{c.status}</span>{" "}
                          <span className="wcpss-muted">{c.latencyMs ?? 0} ms</span>
                          {c.error && <span className="wcpss-muted"> · {c.error}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
                <dt>Parent</dt>
                <dd>{submission.parentName}</dd>
                <dt>Email</dt>
                <dd>
                  <a href={`mailto:${submission.email}`}>{submission.email}</a>
                </dd>
                <dt>Request area</dt>
                <dd>{submission.requestArea}</dd>
                <dt>School year</dt>
                <dd>{submission.schoolYear}</dd>
                <dt>Received</dt>
                <dd>
                  {formatDateTime(submission.receivedAt)}{" "}
                  <span className="wcpss-muted">
                    ({submission.source === "google_form" ? "Google Form" : "Manual"})
                  </span>
                </dd>
                <dt>Window</dt>
                <dd>
                  {submission.windowStatus === "within" ? (
                    <span className="wcpss-pill wcpss-pill--filled">Within window</span>
                  ) : (
                    <span className="wcpss-pill wcpss-pill--vacant">Outside window</span>
                  )}
                  {submission.exceptionWindowId !== null && (
                    <span className="wcpss-pill wcpss-pill--filled" style={{ marginLeft: 6 }}>
                      Exception: {submission.exceptionWindowName ?? "Exception window"}
                    </span>
                  )}
                  {submission.isDuplicate && (
                    <span className="wcpss-pill wcpss-pill--vacant" style={{ marginLeft: 6 }}>
                      Duplicate
                    </span>
                  )}
                  {windowRange && (
                    <div className="wcpss-muted" style={{ fontSize: 12, marginTop: 4 }}>
                      The testing window for this entry was {windowRange}.
                    </div>
                  )}
                </dd>
                {submission.schoolId === null && (
                  <>
                    <dt>School name</dt>
                    <dd className="wcpss-pill wcpss-pill--vacant">{submission.schoolNameRaw}</dd>
                  </>
                )}
              </dl>

              <fieldset className="fieldset">
                <legend>School staff review</legend>
                <div className="form-grid">
                  <div className="wcpss-field">
                    <label className="wcpss-label" htmlFor="score">
                      Score (%)
                    </label>
                    <input
                      id="score"
                      className="wcpss-input"
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      inputMode="decimal"
                      value={form.score}
                      onChange={(e) => setForm({ ...form, score: e.target.value })}
                      placeholder="e.g. 85"
                    />
                  </div>
                  <div className="wcpss-field">
                    <label className="wcpss-label" htmlFor="scoreNote">
                      Score note
                    </label>
                    <input
                      id="scoreNote"
                      className="wcpss-input"
                      type="text"
                      maxLength={500}
                      value={form.scoreNote}
                      onChange={(e) => setForm({ ...form, scoreNote: e.target.value })}
                      placeholder="e.g. Level 2 on writing"
                    />
                  </div>
                  <div className="wcpss-field">
                    <label className="wcpss-label" htmlFor="qualified">
                      Qualified
                    </label>
                    <div className="wcpss-select-wrap" style={{ display: "block" }}>
                      <select
                        id="qualified"
                        className="wcpss-select"
                        style={{ width: "100%" }}
                        value={form.qualified ?? ""}
                        onChange={(e) => setForm({ ...form, qualified: (e.target.value || null) as "yes" | "no" | null })}
                      >
                        <option value="">— Select —</option>
                        <option value="yes">Yes</option>
                        <option value="no">No</option>
                      </select>
                    </div>
                  </div>
                  <div className="wcpss-field">
                    <label className="wcpss-label" htmlFor="permission">
                      Printed parent permission letter
                    </label>
                    <div className="wcpss-select-wrap" style={{ display: "block" }}>
                      <select
                        id="permission"
                        className="wcpss-select"
                        style={{ width: "100%" }}
                        value={form.parentPermission ?? ""}
                        onChange={(e) =>
                          setForm({ ...form, parentPermission: (e.target.value || null) as "yes" | "no" | null })
                        }
                      >
                        <option value="">— Select —</option>
                        <option value="yes">Yes</option>
                        <option value="no">No</option>
                      </select>
                    </div>
                  </div>
                </div>
                <div className="wcpss-field">
                  <label className="wcpss-label" htmlFor="ssa-folder">
                    If the student qualified, did you receive written permission and created the grey SSA Folder?
                  </label>
                  <div className="wcpss-select-wrap" style={{ display: "block" }}>
                    <select
                      id="ssa-folder"
                      className="wcpss-select"
                      style={{ width: "100%" }}
                      value={form.ssaFolder ?? ""}
                      onChange={(e) => setForm({ ...form, ssaFolder: (e.target.value || null) as "yes" | "no" | null })}
                    >
                      <option value="">— Select —</option>
                      <option value="yes">Yes</option>
                      <option value="no">No</option>
                    </select>
                  </div>
                </div>
                <div className="wcpss-field">
                  <label className="wcpss-label" htmlFor="placement">
                    Next placement
                  </label>
                  <input
                    id="placement"
                    className="wcpss-input"
                    value={form.currentPlacement}
                    onChange={(e) => setForm({ ...form, currentPlacement: e.target.value })}
                    placeholder="e.g. Grade 4 Math — Ms. Patterson"
                  />
                </div>
                <div className="wcpss-field">
                  <label className="wcpss-label" htmlFor="notes">
                    Additional information
                  </label>
                  <textarea
                    id="notes"
                    className="wcpss-textarea"
                    rows={3}
                    value={form.additionalInformation}
                    onChange={(e) => setForm({ ...form, additionalInformation: e.target.value })}
                    placeholder="Notes about this student…"
                  />
                </div>
              </fieldset>
              </div>
              )}

              {tab === "details" && (
              <div className="drawer-panel" role="tabpanel" aria-label="Details">
              {isStaff ? (
                <fieldset className="fieldset">
                  <legend>Submission details (SSA staff)</legend>
                  <div className="form-grid">
                    <Field label="First name" value={form.studentFirstName} onChange={(v) => setForm({ ...form, studentFirstName: v })} />
                    <Field label="Last name" value={form.studentLastName} onChange={(v) => setForm({ ...form, studentLastName: v })} />
                    <Field label="Student ID" value={form.studentId} onChange={(v) => setForm({ ...form, studentId: v })} />
                    {form.studentId !== submission.studentId && (
                      <div className="wcpss-muted" style={{ fontSize: 12, gridColumn: "1 / -1" }}>
                        Saving will re-verify this Student ID.
                      </div>
                    )}
                    <Field label="Grade" value={form.studentGradeLevel} onChange={(v) => setForm({ ...form, studentGradeLevel: v })} />
                    <Field label="Parent name" value={form.parentName} onChange={(v) => setForm({ ...form, parentName: v })} />
                    <Field label="Email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} />
                    <Field label="Homeroom teacher" value={form.homeroomTeacher} onChange={(v) => setForm({ ...form, homeroomTeacher: v })} />
                    <div className="wcpss-field">
                      <span className="wcpss-label">Request area</span>
                      <div className="wcpss-select-wrap" style={{ display: "block" }}>
                        <select
                          className="wcpss-select"
                          style={{ width: "100%" }}
                          value={form.requestArea}
                          onChange={(e) => setForm({ ...form, requestArea: e.target.value as "Math" | "ELA" })}
                        >
                          <option value="Math">Math</option>
                          <option value="ELA">ELA</option>
                        </select>
                      </div>
                    </div>
                    <div className="wcpss-field">
                      <span className="wcpss-label">Calendar type</span>
                      <div className="wcpss-select-wrap" style={{ display: "block" }}>
                        <select
                          className="wcpss-select"
                          style={{ width: "100%" }}
                          value={form.calendarType}
                          onChange={(e) => setForm({ ...form, calendarType: e.target.value })}
                        >
                          {CALENDARS.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="wcpss-field">
                      <label className="wcpss-label" htmlFor="received-at">
                        Date received
                      </label>
                      <input
                        id="received-at"
                        className="wcpss-input"
                        type="datetime-local"
                        step="1"
                        value={toLocalInput(form.receivedAt)}
                        onChange={(e) => setForm({ ...form, receivedAt: e.target.value })}
                      />
                    </div>
                    {receivedAtWindow && (
                      <div className="wcpss-muted" style={{ fontSize: 12, gridColumn: "1 / -1" }}>
                        {!receivedAtWindow.valid
                          ? "Enter a valid date and time."
                          : receivedAtWindow.within
                            ? `This date falls within the ${form.calendarType} window${receivedAtWindow.range ? ` (${receivedAtWindow.range})` : ""}.`
                            : `This date falls outside the ${form.calendarType} window${receivedAtWindow.range ? ` (${receivedAtWindow.range})` : ""}.`}
                      </div>
                    )}
                    <div className="wcpss-field">
                      <span className="wcpss-label">School</span>
                      <div className="wcpss-select-wrap" style={{ display: "block" }}>
                        <select
                          className="wcpss-select"
                          style={{ width: "100%" }}
                          value={form.schoolId}
                          onChange={(e) => setForm({ ...form, schoolId: e.target.value })}
                        >
                          <option value="">— Not matched —</option>
                          {(schools.data?.schools ?? []).map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                </fieldset>
              ) : (
                <fieldset className="fieldset">
                  <legend>Submission details</legend>
                  <dl className="kv">
                    <dt>First name</dt>
                    <dd>{submission.studentFirstName}</dd>
                    <dt>Last name</dt>
                    <dd>{submission.studentLastName}</dd>
                    <dt>Student ID</dt>
                    <dd className="wcpss-mono">{submission.studentId}</dd>
                    <dt>Grade</dt>
                    <dd>{submission.studentGradeLevel ?? "—"}</dd>
                    <dt>Parent name</dt>
                    <dd>{submission.parentName}</dd>
                    <dt>Email</dt>
                    <dd>
                      <a href={`mailto:${submission.email}`}>{submission.email}</a>
                    </dd>
                    <dt>Homeroom teacher</dt>
                    <dd>{submission.homeroomTeacher ?? "—"}</dd>
                    <dt>Request area</dt>
                    <dd>{submission.requestArea}</dd>
                    <dt>Calendar type</dt>
                    <dd>{submission.calendarType}</dd>
                    <dt>Date received</dt>
                    <dd>{formatDateTime(submission.receivedAt)}</dd>
                    <dt>School</dt>
                    <dd>{submission.schoolName ?? submission.schoolNameRaw}</dd>
                  </dl>
                </fieldset>
              )}
              </div>
              )}

              {tab === "activity" && (
              <div className="drawer-panel" role="tabpanel" aria-label="Activity">
              <div>
                <div className="wcpss-section-title" style={{ marginTop: 0 }}>
                  Activity &amp; comments
                </div>
                <div className="timeline">
                  {detail.data?.comments.length === 0 && (
                    <div className="wcpss-muted" style={{ fontSize: 12.5 }}>
                      No activity yet.
                    </div>
                  )}
                  {detail.data?.comments.map((c: SubmissionComment) =>
                    c.eventType === "comment" ? (
                      <div className="tl-item" key={c.id}>
                        <div className="tl-dot">{initials(c.author)}</div>
                        <div className="tl-body">
                          <div className="tl-meta">
                            <b style={{ color: "var(--wcpss-ink-strong)" }}>{c.author}</b> · {formatDateTime(c.createdAt)}
                          </div>
                          <p>{c.body}</p>
                        </div>
                      </div>
                    ) : (
                      <div className="tl-item tl-item--event" key={c.id}>
                        <div className="tl-dot tl-dot--event" aria-hidden="true">
                          {c.eventType === "student_id_checked" || c.eventType === "record_reviewed" || c.eventType === "record_unreviewed"
                            ? "✓"
                            : c.eventType === "record_edited"
                              ? "✎"
                              : "+"}
                        </div>
                        <div className="tl-body">
                          <div className="tl-meta">{formatDateTime(c.createdAt)}</div>
                          <p>{c.body}</p>
                        </div>
                      </div>
                    )
                  )}
                </div>
                <textarea
                  className="wcpss-textarea"
                  rows={2}
                  placeholder="Add a comment…"
                  style={{ width: "100%" }}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                />
                <div className="wcpss-row" style={{ justifyContent: "flex-end", marginTop: 8 }}>
                  <button
                    className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                    onClick={postComment}
                    disabled={!comment.trim() || addComment.isPending}
                  >
                    {addComment.isPending ? "Posting…" : "Post comment"}
                  </button>
                </div>
              </div>
              </div>
              )}

              {tab === "attachments" && submission && (
                <div className="drawer-panel" role="tabpanel" aria-label="Attachments">
                  <SubmissionAttachmentsPanel submissionId={submission.id} />
                </div>
              )}

              {error && <FormAlert tone="error">{error}</FormAlert>}
            </>
          )}
        </div>

        <div className="drawer__foot">
          {submission && (
            <div className="drawer__review">
              <button
                type="button"
                className="wcpss-btn wcpss-btn--ghost drawer__review-btn"
                onClick={() => void toggleReviewed()}
                disabled={reviewBusy || !submission}
                aria-pressed={Boolean(submission.reviewedAt)}
                title={
                  submission.reviewedAt
                    ? `Reviewed ${formatDateTime(submission.reviewedAt)}${submission.reviewedByName ? ` by ${submission.reviewedByName}` : ""} — click to mark not reviewed`
                    : "Mark this record as reviewed so it stops counting toward Needs Review"
                }
              >
                {submission.reviewedAt ? "Mark as unreviewed" : "Mark as reviewed"}
              </button>
            </div>
          )}
          <button className="wcpss-btn wcpss-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          {submission && (
            <button
              type="button"
              className="wcpss-btn wcpss-btn--danger drawer__delete"
              onClick={() => {
                setDeleteError(null);
                setConfirmingDelete(true);
              }}
              disabled={remove.isPending}
              title="Move this submission to the Recycle Bin"
            >
              <Trash2 size={14} aria-hidden="true" /> Delete
            </button>
          )}
          <button className="wcpss-btn" onClick={save} disabled={!submission || update.isPending || !form}>
            {update.isPending ? "Saving…" : "Save changes"}
          </button>
        </div>
      </aside>
      {sharing && submission && (
        <ShareSubmissionModal
          submission={submission}
          onClose={() => setSharing(false)}
          onShared={(message) => onSaved(message)}
        />
      )}
      {confirmingDelete && submission && (
        <ConfirmDialog
          title="Move to Recycle Bin?"
          message={`Are you sure? ${submission.studentFirstName} ${submission.studentLastName} (${submission.publicId}) will be moved to the Recycle Bin. It disappears from the submissions list and reports, and SSA staff can restore it later.`}
          confirmLabel="Move to Recycle Bin"
          busyLabel="Moving…"
          reasonLabel="Reason"
          reasonPlaceholder="e.g. Duplicate, Entered in error"
          error={deleteError}
          busy={remove.isPending}
          onConfirm={(reason) => void confirmDelete(reason)}
          onCancel={() => setConfirmingDelete(false)}
        />
      )}
      {user && <span className="wcpss-sr-only">Signed in as {user.email}</span>}
    </>
  );
}

interface FormState {
  score: string;
  scoreNote: string;
  qualified: "yes" | "no" | null;
  parentPermission: "yes" | "no" | null;
  ssaFolder: "yes" | "no" | null;
  currentPlacement: string;
  additionalInformation: string;
  studentFirstName: string;
  studentLastName: string;
  studentGradeLevel: string;
  studentId: string;
  parentName: string;
  email: string;
  requestArea: "Math" | "ELA";
  homeroomTeacher: string;
  calendarType: string;
  schoolId: string;
  receivedAt: string;
}

/** Picks the year's window range for a calendar type (exact match, then group fallback). */
function pickRange(win: WindowInfo, calendarType: string): WindowInfo["ranges"][number] | null {
  const active = win.ranges.filter((r) => r.isActive);
  const wanted = calendarType.trim().toLowerCase();
  const exact = active.find((r) => r.calendarTypes.some((t) => t.trim().toLowerCase() === wanted));
  if (exact) return exact;
  if (/track\s*4/i.test(calendarType)) {
    return active.find((r) => r.calendarTypes.some((t) => /track\s*4/i.test(t))) ?? null;
  }
  return active.find((r) => /standard/i.test(r.name)) ?? null;
}

/** ISO timestamp → the "YYYY-MM-DDTHH:mm:ss" local value a datetime-local input expects. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Parses a datetime-local value as local time (older engines treat it as UTC). */
function parseLocalInput(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!m) return null;
  const d = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6] ?? "0")
  );
  return Number.isNaN(d.getTime()) ? null : d;
}

function fromSubmission(s: Submission): FormState {
  return {
    score: s.score === null ? "" : String(s.score),
    scoreNote: s.scoreNote ?? "",
    qualified: s.qualified,
    parentPermission: s.parentPermission,
    ssaFolder: s.ssaFolder,
    currentPlacement: s.currentPlacement ?? "",
    additionalInformation: s.additionalInformation ?? "",
    studentFirstName: s.studentFirstName,
    studentLastName: s.studentLastName,
    studentGradeLevel: s.studentGradeLevel ?? "",
    studentId: s.studentId,
    parentName: s.parentName,
    email: s.email,
    requestArea: s.requestArea,
    homeroomTeacher: s.homeroomTeacher ?? "",
    calendarType: s.calendarType,
    schoolId: s.schoolId ? String(s.schoolId) : "",
    receivedAt: s.receivedAt
  };
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="wcpss-field">
      <span className="wcpss-label">{label}</span>
      <input className="wcpss-input" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** The newest check per endpoint, so the drawer shows the current answer. */
function latestChecks<T extends { webhookName: string; checkedAt: string }>(checks: T[]): T[] {
  const seen = new Map<string, T>();
  for (const check of checks) {
    if (!seen.has(check.webhookName)) seen.set(check.webhookName, check);
  }
  return Array.from(seen.values());
}

function initials(name: string): string {  return name
    .replace(/\(.*\)/, "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("");
}
