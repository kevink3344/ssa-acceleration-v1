import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Link2, Search, X } from "lucide-react";
import { isApiError, useAuth } from "../app/AuthContext.js";
import {
  useShareRecipients,
  useShareSubmission,
  type ShareRecipient,
  type Submission
} from "../api/submissions.js";
import { FormAlert } from "./AuthLayout.js";

interface Props {
  submission: Submission;
  onClose: () => void;
  onShared: (message: string) => void;
}

const ROLE_LABEL: Record<ShareRecipient["role"], string> = {
  ssa_admin: "SSA Admin",
  ssa_staff: "SSA Staff",
  school_staff: "School Staff"
};

function submissionUrl(id: number): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/submissions?submissionId=${id}`;
}

/**
 * "Share" message preview: shows the link the recipient will get, a recipient
 * picker scoped to who the caller may share with, and a notes box. Sending
 * creates one in-app notification per recipient.
 */
export function ShareSubmissionModal({ submission, onClose, onShared }: Props) {
  const { user } = useAuth();
  const recipients = useShareRecipients();
  const share = useShareSubmission();

  const [selected, setSelected] = useState<number[]>([]);
  const [note, setNote] = useState("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const link = submissionUrl(submission.id);
  const sharerName = user ? `${user.firstName} ${user.lastName}`.trim() : "A colleague";

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const all = recipients.data?.users ?? [];
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter((u) =>
      `${u.firstName} ${u.lastName} ${u.email} ${u.schoolName ?? ""}`.toLowerCase().includes(q)
    );
  }, [all, query]);

  function toggle(id: number) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard may be unavailable; the link is still visible/selectable
    }
  }

  async function send() {
    if (selected.length === 0 || share.isPending) return;
    setError(null);
    try {
      const result = await share.mutateAsync({ id: submission.id, recipientIds: selected, note });
      onShared(`Shared with ${result.shared} ${result.shared === 1 ? "person" : "people"}`);
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not share this submission.");
    }
  }

  return (
    <>
      <div className="scrim is-open" onClick={onClose} aria-hidden="true" />
      <aside
        className="drawer share-drawer"
        style={{ "--drawer-width": "480px" } as React.CSSProperties}
        role="dialog"
        aria-modal="true"
        aria-label="Share submission"
      >
        <div className="drawer__head">
          <div className="wcpss-row">
            <h2>Share submission</h2>
            <button
              type="button"
              className="drawer__close"
              onClick={onClose}
              aria-label="Close share dialog"
              title="Close (Esc)"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="wcpss-muted" style={{ fontSize: 12.5, marginTop: 4 }}>
            {submission.studentFirstName} {submission.studentLastName} · {submission.publicId} ·{" "}
            {submission.schoolName ?? submission.schoolNameRaw}
          </div>
        </div>

        <div className="drawer__body drawer__body--top">
          <div className="share-preview" aria-label="Message preview">
            <div className="share-preview__label">Message preview</div>
            <div className="share-preview__title">Submission shared with you</div>
            <div className="share-preview__body">
              Shared by {sharerName}
              {note.trim() ? ` · ${note.trim()}` : ""}
            </div>
            <div className="share-preview__link">
              <Link2 size={14} aria-hidden="true" />
              <a href={link} target="_blank" rel="noreferrer" title={link}>
                {link}
              </a>
              <button type="button" className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm" onClick={() => void copyLink()}>
                {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
          </div>

          <div className="share-field">
            <label className="wcpss-label" htmlFor="share-recipients-search">
              Recipients
            </label>
            <div className="share-search">
              <Search size={14} aria-hidden="true" />
              <input
                id="share-recipients-search"
                className="wcpss-input"
                placeholder="Search staff by name, email, or school"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="share-recipients" role="group" aria-label="Choose recipients">
              {recipients.isLoading && <div className="wcpss-muted">Loading staff…</div>}
              {!recipients.isLoading && visible.length === 0 && (
                <div className="wcpss-muted">No staff match your search.</div>
              )}
              {visible.map((u) => (
                <label key={u.id} className={selected.includes(u.id) ? "share-recipient is-selected" : "share-recipient"}>
                  <input
                    type="checkbox"
                    checked={selected.includes(u.id)}
                    onChange={() => toggle(u.id)}
                  />
                  <span className="share-recipient__name">
                    {u.firstName} {u.lastName}
                  </span>
                  <span className="share-recipient__meta">
                    {ROLE_LABEL[u.role]}
                    {u.schoolName ? ` · ${u.schoolName}` : ""}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="share-field">
            <label className="wcpss-label" htmlFor="share-note">
              Add a note <span className="wcpss-muted">(optional)</span>
            </label>
            <textarea
              id="share-note"
              className="wcpss-textarea"
              rows={3}
              maxLength={500}
              placeholder="Add context for the people you're sharing with…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="share-count">{note.length}/500</div>
          </div>

          {error && <FormAlert tone="error">{error}</FormAlert>}
        </div>

        <div className="drawer__foot">
          <button type="button" className="wcpss-btn wcpss-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="wcpss-btn"
            onClick={() => void send()}
            disabled={selected.length === 0 || share.isPending}
          >
            {share.isPending ? "Sending…" : selected.length > 0 ? `Send to ${selected.length}` : "Send"}
          </button>
        </div>
      </aside>
    </>
  );
}
