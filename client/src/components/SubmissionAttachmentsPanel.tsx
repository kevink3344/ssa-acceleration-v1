import { useEffect, useRef, useState } from "react";
import { Download, FileText, Trash2, Upload, X } from "lucide-react";
import { isApiError, useAuth } from "../app/AuthContext.js";
import {
  fetchAttachmentBlob,
  useDeleteAttachment,
  useSubmission,
  useUploadAttachment,
  type SubmissionAttachment
} from "../api/submissions.js";
import { FormAlert } from "./AuthLayout.js";
import { formatDateTime } from "./SubmissionBadges.js";

/** Minimal shape of the PDF.js document we use (avoids importing its types at module load). */
interface PdfDocument {
  numPages: number;
  getPage(page: number): Promise<{ getViewport(args: { scale: number }): { width: number; height: number }; render(args: Record<string, unknown>): { promise: Promise<void>; cancel(): void } }>;
  destroy(): Promise<void>;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Right-side PDF viewer panel (slides in from the right, like the detail drawer). */
function PdfViewerPanel({
  submissionId,
  attachment,
  onClose
}: {
  submissionId: number;
  attachment: SubmissionAttachment;
  onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pdf, setPdf] = useState<PdfDocument | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderTaskRef = useRef<{ cancel: () => void } | null>(null);

  // Load the PDF bytes and parse them with PDF.js (renders everywhere, no browser PDF plugin).
  useEffect(() => {
    let cancelled = false;
    let loaded: PdfDocument | null = null;
    setLoading(true);
    setError(null);
    setPdf(null);
    setPageCount(0);
    setPage(1);
    (async () => {
      try {
        const blob = await fetchAttachmentBlob(submissionId, attachment.id);
        const data = await blob.arrayBuffer();
        const pdfjs = await import("pdfjs-dist/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url
        ).toString();
        const doc = await pdfjs.getDocument({ data }).promise;
        if (cancelled) {
          await doc.destroy();
          return;
        }
        loaded = doc;
        setPdf(doc);
        setPageCount(doc.numPages);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load the PDF.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      if (loaded) void loaded.destroy();
    };
  }, [submissionId, attachment.id]);

  // Render the current page into the canvas.
  useEffect(() => {
    if (!pdf || !canvasRef.current) return;
    let cancelled = false;
    renderTaskRef.current?.cancel();
    (async () => {
      try {
        const pdfPage = await pdf.getPage(page);
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const containerWidth = canvas.parentElement?.clientWidth ?? 680;
        const base = pdfPage.getViewport({ scale: 1 });
        const scale = Math.min(2, Math.max(0.5, (containerWidth - 4) / base.width));
        const viewport = pdfPage.getViewport({ scale });
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const task = pdfPage.render({
          canvasContext: ctx,
          viewport,
          transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined
        });
        renderTaskRef.current = task;
        await task.promise;
      } catch (err) {
        if (!cancelled && (err as { name?: string })?.name !== "RenderingCancelledException") {
          setError(err instanceof Error ? err.message : "Could not render the PDF.");
        }
      }
    })();
    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
    };
  }, [pdf, page]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function onDownload() {
    try {
      const blob = await fetchAttachmentBlob(submissionId, attachment.id);
      downloadBlob(blob, attachment.fileName);
    } catch {
      // ignore; the viewer already shows the file
    }
  }

  return (
    <>
      <div className="scrim is-open" onClick={onClose} aria-hidden="true" />
      <aside
        className="drawer pdf-viewer"
        style={{ "--drawer-width": "720px" } as React.CSSProperties}
        role="dialog"
        aria-modal="true"
        aria-label={`PDF viewer: ${attachment.fileName}`}
      >
        <div className="drawer__head">
          <div className="wcpss-row">
            <h2>{attachment.fileName}</h2>
            <button type="button" className="drawer__close" onClick={onClose} aria-label="Close PDF viewer" title="Close (Esc)">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="wcpss-muted" style={{ fontSize: 12.5, marginTop: 4 }}>
            {formatSize(attachment.sizeBytes)} · Uploaded by {attachment.uploadedBy} · {formatDateTime(attachment.createdAt)}
          </div>
        </div>
        <div className="pdf-viewer__body">
          {loading && <div className="wcpss-muted">Loading PDF…</div>}
          {error && <FormAlert tone="error">{error}</FormAlert>}
          {!error && (
            <div className="pdf-viewer__scroll">
              <canvas ref={canvasRef} className="pdf-viewer__canvas" />
            </div>
          )}
          {pageCount > 1 && (
            <div className="pdf-viewer__pager">
              <button
                type="button"
                className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
              >
                Previous
              </button>
              <span className="wcpss-muted" style={{ fontSize: 12 }}>
                Page {page} of {pageCount}
              </span>
              <button
                type="button"
                className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                disabled={page >= pageCount}
              >
                Next
              </button>
            </div>
          )}
        </div>
        <div className="drawer__foot">
          <button type="button" className="wcpss-btn wcpss-btn--ghost" onClick={onClose}>
            Close
          </button>
          <button type="button" className="wcpss-btn" onClick={() => void onDownload()}>
            <Download size={14} aria-hidden="true" /> Download
          </button>
        </div>
      </aside>
    </>
  );
}

/**
 * Attachments tab: upload a PDF (one at a time), list the submission's
 * attachments, view one in a right-side PDF viewer, download, or delete.
 * School staff may only delete attachments they uploaded; SSA staff any.
 */
export function SubmissionAttachmentsPanel({ submissionId }: { submissionId: number }) {
  const { user, isStaff } = useAuth();
  const detail = useSubmissionAttachments(submissionId);
  const upload = useUploadAttachment(submissionId);
  const remove = useDeleteAttachment(submissionId);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<SubmissionAttachment | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const attachments = detail.attachments;

  async function onFile(file: File | null | undefined) {
    if (!file) return;
    setError(null);
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
      setError("Only PDF files can be attached.");
      return;
    }
    try {
      await upload.mutateAsync(file);
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not upload this file.");
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function onDelete(a: SubmissionAttachment) {
    setError(null);
    try {
      await remove.mutateAsync(a.id);
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not delete this attachment.");
    }
  }

  function canDelete(a: SubmissionAttachment): boolean {
    if (isStaff) return true;
    return a.uploadedByUserId !== null && a.uploadedByUserId === user?.id;
  }

  return (
    <div>
      <div className="wcpss-row wcpss-row--between" style={{ marginTop: 0 }}>
        <div className="wcpss-section-title" style={{ marginTop: 0 }}>
          Attachments
        </div>
        <button
          type="button"
          className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
          onClick={() => inputRef.current?.click()}
          disabled={upload.isPending}
        >
          <Upload size={14} aria-hidden="true" /> {upload.isPending ? "Uploading…" : "Upload PDF"}
        </button>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        style={{ display: "none" }}
        onChange={(e) => void onFile(e.target.files?.[0])}
      />

      <div
        className={dragOver ? "attachment-drop is-over" : "attachment-drop"}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void onFile(e.dataTransfer.files?.[0]);
        }}
      >
        Drag a PDF here, or use <b>Upload PDF</b>.
      </div>

      {error && <FormAlert tone="error">{error}</FormAlert>}

      {attachments.length === 0 ? (
        <div className="wcpss-muted" style={{ fontSize: 12.5, marginTop: 10 }}>
          No attachments yet. Upload a PDF to attach it to this submission.
        </div>
      ) : (
        <ul className="attachment-list">
          {attachments.map((a) => (
            <li key={a.id} className="attachment-row">
              <span className="attachment-row__icon" aria-hidden="true">
                <FileText size={16} />
              </span>
              <span className="attachment-row__body">
                <button type="button" className="attachment-row__name" onClick={() => setViewing(a)} title="View PDF">
                  {a.fileName}
                </button>
                <span className="attachment-row__meta">
                  {formatSize(a.sizeBytes)} · Uploaded by {a.uploadedBy} · {formatDateTime(a.createdAt)}
                </span>
              </span>
              <span className="attachment-row__actions">
                <button
                  type="button"
                  className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                  onClick={() => setViewing(a)}
                >
                  View
                </button>
                {canDelete(a) && (
                  <button
                    type="button"
                    className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                    onClick={() => void onDelete(a)}
                    disabled={remove.isPending}
                    title="Move to Recycle Bin"
                    aria-label={`Delete ${a.fileName}`}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      {viewing && (
        <PdfViewerPanel submissionId={submissionId} attachment={viewing} onClose={() => setViewing(null)} />
      )}
    </div>
  );
}

// Small local hook so the panel reads the attachments from the drawer's detail cache.
function useSubmissionAttachments(submissionId: number): { attachments: SubmissionAttachment[] } {
  const q = useSubmission(submissionId);
  return { attachments: q.data?.attachments ?? [] };
}
