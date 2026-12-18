import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { FormAlert } from "./AuthLayout.js";

interface Props {
  title: string;
  message: string;
  confirmLabel: string;
  busyLabel?: string;
  tone?: "danger" | "default";
  /** Optional free-text reason (e.g. why the record is being moved to the Recycle Bin). */
  reasonLabel?: string;
  reasonPlaceholder?: string;
  reasonMaxLength?: number;
  error?: string | null;
  busy?: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

/**
 * "Are you sure?" dialog for destructive actions. Esc cancels; the confirm
 * button is focused so Enter confirms.
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  busyLabel,
  tone = "danger",
  reasonLabel,
  reasonPlaceholder,
  reasonMaxLength = 300,
  error,
  busy,
  onConfirm,
  onCancel
}: Props) {
  const [reason, setReason] = useState("");
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  useEffect(() => {
    confirmRef.current?.focus();
  }, []);

  return (
    <>
      <div className="scrim is-open" onClick={onCancel} aria-hidden="true" />
      <div className="share-modal confirm-modal" role="alertdialog" aria-modal="true" aria-label={title}>
        <div className="share-modal__head">
          <div>
            <h2 className="share-modal__title">{title}</h2>
          </div>
          <button type="button" className="drawer__close" onClick={onCancel} aria-label="Close dialog" title="Close (Esc)">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="share-modal__body">
          <p style={{ margin: 0 }}>{message}</p>
          {reasonLabel && (
            <div className="share-field">
              <label className="wcpss-label" htmlFor="confirm-reason">
                {reasonLabel} <span className="wcpss-muted">(optional)</span>
              </label>
              <textarea
                id="confirm-reason"
                className="wcpss-textarea"
                rows={2}
                maxLength={reasonMaxLength}
                placeholder={reasonPlaceholder}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <div className="share-count">
                {reason.length}/{reasonMaxLength}
              </div>
            </div>
          )}
          {error && <FormAlert tone="error">{error}</FormAlert>}
        </div>
        <div className="share-modal__foot">
          <button type="button" className="wcpss-btn wcpss-btn--ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={tone === "danger" ? "wcpss-btn wcpss-btn--danger" : "wcpss-btn"}
            onClick={() => onConfirm(reason)}
            disabled={busy}
          >
            {busy ? busyLabel ?? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </>
  );
}
