import { Check, X } from "lucide-react";
import type { Submission } from "../api/submissions.js";

/** Filled green circle with a white check, or another state colour. */
export function VerifiedBadge({ submission }: { submission: Pick<Submission, "studentIdVerified" | "studentIdCheckedAt" | "studentIdCheckError"> }) {
  const state = submission.studentIdVerified;
  const tone =
    state === "verified"
      ? ""
      : state === "invalid"
        ? "verified--invalid"
        : state === "error"
          ? "verified--error"
          : state === "assumed"
            ? "verified--assumed"
            : "verified--unknown";
  const label =
    state === "verified"
      ? "Student ID verified"
      : state === "invalid"
        ? "Student ID not found"
        : state === "error"
          ? `Validation error${submission.studentIdCheckError ? `: ${submission.studentIdCheckError}` : ""}`
          : state === "assumed"
            ? "Student ID accepted without validation — no active webhook"
            : "Student ID not yet verified";
  const when = submission.studentIdCheckedAt
    ? ` · ${new Date(submission.studentIdCheckedAt).toLocaleString()}`
    : "";
  return (
    <span className={`verified ${tone}`} title={`${label}${when}`} aria-label={label} role="img">
      <Check strokeWidth={3.2} aria-hidden="true" />
    </span>
  );
}

/**
 * Small square status mark for dense table cells: a filled tick when the ID is
 * verified, an outline box when it is not, a cross when it is invalid.
 */
export function VerifiedMark({ submission }: { submission: Pick<Submission, "studentIdVerified" | "studentIdCheckedAt" | "studentIdCheckError"> }) {
  const state = submission.studentIdVerified;
  const tone =
    state === "verified"
      ? "is-verified"
      : state === "invalid"
        ? "is-invalid"
        : state === "error"
          ? "is-error"
          : state === "assumed"
            ? "is-assumed"
            : "is-unknown";
  const label =
    state === "verified"
      ? "Student ID verified"
      : state === "invalid"
        ? "Student ID not found"
        : state === "error"
          ? `Validation error${submission.studentIdCheckError ? `: ${submission.studentIdCheckError}` : ""}`
          : state === "assumed"
            ? "Student ID accepted without validation — no active webhook"
            : "Student ID not yet verified";
  const when = submission.studentIdCheckedAt
    ? ` · ${new Date(submission.studentIdCheckedAt).toLocaleString()}`
    : "";
  return (
    <span className={`verified-mark ${tone}`} title={`${label}${when}`} aria-label={label} role="img">
      {(state === "verified" || state === "assumed") && <Check strokeWidth={3.6} aria-hidden="true" />}
      {state === "invalid" && <X strokeWidth={3} aria-hidden="true" />}
    </span>
  );
}

export function QualifiedPill({ value }: { value: Submission["qualified"] }) {
  if (value === "yes") return <span className="wcpss-pill wcpss-pill--filled">Yes</span>;
  if (value === "no") return <span className="wcpss-pill wcpss-pill--neutral">No</span>;
  return <span className="wcpss-pill wcpss-pill--neutral">Pending</span>;
}

export function PermissionPill({ value }: { value: Submission["parentPermission"] }) {
  if (value === "yes") return <span className="wcpss-pill wcpss-pill--filled">Yes</span>;
  if (value === "no") return <span className="wcpss-pill wcpss-pill--neutral">No</span>;
  return <span className="wcpss-pill wcpss-pill--neutral">Pending</span>;
}

/** True when the record is flagged (outside window, duplicate, or unmatched school). */
export function isFlagged(s: Pick<Submission, "windowStatus" | "isDuplicate" | "schoolId">): boolean {
  return s.windowStatus === "outside" || s.isDuplicate || s.schoolId === null;
}

/**
 * Row tone: green when qualified, orange when flagged. A flagged row that has
 * been acknowledged as reviewed keeps its pill but reads muted instead.
 */
export function rowClass(s: Submission): string | undefined {
  if (s.qualified === "yes") return "row-qualified";
  if (isFlagged(s)) return s.reviewedAt ? "row-reviewed" : "row-flagged";
  return undefined;
}

export function StatusPill({ submission }: { submission: Submission }) {
  if (submission.schoolId === null) return <span className="wcpss-pill wcpss-pill--vacant">School not matched</span>;
  if (submission.isDuplicate) return <span className="wcpss-pill wcpss-pill--vacant">Duplicate</span>;
  if (submission.windowStatus === "outside") return <span className="wcpss-pill wcpss-pill--vacant">Outside window</span>;
  if (submission.qualified === "yes") return <span className="wcpss-pill wcpss-pill--filled">Qualified</span>;
  if (submission.qualified === "no") return <span className="wcpss-pill wcpss-pill--neutral">Not qualified</span>;
  return <span className="wcpss-pill wcpss-pill--neutral">Pending review</span>;
}

/** Small "Reviewed" marker for a flagged record that has been acknowledged. */
export function ReviewedPill({ submission }: { submission: Pick<Submission, "reviewedAt"> }) {
  if (!submission.reviewedAt) return null;
  return (
    <span
      className="wcpss-pill wcpss-pill--neutral reviewed-pill"
      title={`Reviewed ${formatDateTime(submission.reviewedAt)}`}
    >
      Reviewed
    </span>
  );
}

/** Small "Test" marker for a test record (SSA administrators only). */
export function TestPill({ submission }: { submission: Pick<Submission, "recordMode"> }) {
  if (submission.recordMode !== "test") return null;
  return (
    <span
      className="wcpss-pill wcpss-pill--vacant test-pill"
      title="Test record — hidden from staff"
    >
      Test
    </span>
  );
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  });
}
