import { useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { isApiError } from "../app/AuthContext.js";
import {
  useIgnoreSchoolMatch,
  usePreviewSchoolMatch,
  useRequeueUnresolved,
  useResolveSchoolMatch,
  useSchoolAliases,
  useSchoolMatchReviews,
  useSchools,
  type SchoolMatchReview
} from "../api/hooks.js";
import { FormAlert } from "../components/AuthLayout.js";

function confidencePill(confidence: number) {
  const pct = Math.round(confidence * 100);
  const cls =
    confidence >= 0.92 ? "wcpss-pill--filled" : confidence >= 0.75 ? "wcpss-pill--accent" : "wcpss-pill--vacant";
  return <span className={`wcpss-pill ${cls}`}>{pct}%</span>;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function ReviewRow({
  review,
  onDone
}: {
  review: SchoolMatchReview;
  onDone: (message: string) => void;
}) {
  const schools = useSchools();
  const resolve = useResolveSchoolMatch();
  const ignore = useIgnoreSchoolMatch();
  const [schoolId, setSchoolId] = useState<string>(
    review.suggestedSchoolId ? String(review.suggestedSchoolId) : ""
  );
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setError(null);
    if (!schoolId) {
      setError("Choose a school first.");
      return;
    }
    try {
      const res = await resolve.mutateAsync({ id: review.id, schoolId: Number(schoolId) });
      onDone(`Matched "${review.rawValue}" to ${res.school}${res.repointed ? ` (${res.repointed} submission(s) updated)` : ""}.`);
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not confirm the match.");
    }
  }

  async function skip() {
    setError(null);
    try {
      await ignore.mutateAsync(review.id);
      onDone(`Ignored "${review.rawValue}".`);
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not ignore this review.");
    }
  }

  return (
    <tr>
      <td>
        <span className="wcpss-cell-title">{review.rawValue}</span>
        <span className="wcpss-cell-sub">
          {review.submissionId ? `Submission #${review.submissionId}` : "No submission linked"} · {formatDate(review.createdAt)}
        </span>
      </td>
      <td>{confidencePill(review.confidence)}</td>
      <td>
        <select
          className="wcpss-input"
          value={schoolId}
          onChange={(e) => setSchoolId(e.target.value)}
          aria-label={`School for ${review.rawValue}`}
          style={{ minWidth: 240 }}
        >
          <option value="">— Select a school —</option>
          {(schools.data?.schools ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        {error && (
          <div style={{ marginTop: 6 }}>
            <FormAlert tone="error">{error}</FormAlert>
          </div>
        )}
      </td>
      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
        <button className="wcpss-btn wcpss-btn--sm" disabled={resolve.isPending || !schoolId} onClick={() => void confirm()}>
          {resolve.isPending ? "Saving…" : "Confirm"}
        </button>{" "}
        <button className="wcpss-btn wcpss-btn--sm wcpss-btn--ghost" disabled={ignore.isPending} onClick={() => void skip()}>
          Ignore
        </button>
      </td>
    </tr>
  );
}

type Tab = "pending" | "resolved" | "ignored";

const TABS: Array<{ key: Tab; label: string }> = [
  { key: "pending", label: "Pending" },
  { key: "resolved", label: "Resolved" },
  { key: "ignored", label: "Ignored" }
];

export function SchoolMatchingPage() {
  const [tab, setTab] = useState<Tab>("pending");
  const reviews = useSchoolMatchReviews(tab);
  const aliases = useSchoolAliases();
  const requeue = useRequeueUnresolved();
  const preview = usePreviewSchoolMatch();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewName, setPreviewName] = useState("");

  const list = reviews.data?.reviews ?? [];
  const aliasList = aliases.data?.aliases ?? [];

  async function onRequeue() {
    setError(null);
    try {
      const res = await requeue.mutateAsync();
      setNotice(`Queued ${res.queued} unresolved submission${res.queued === 1 ? "" : "s"} for review.`);
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not re-queue unresolved submissions.");
    }
  }

  async function onPreview() {
    setError(null);
    setNotice(null);
    if (!previewName.trim()) return;
    try {
      const res = await preview.mutateAsync(previewName.trim());
      setNotice(
        res.schoolName
          ? `"${previewName.trim()}" → ${res.schoolName} (${res.method}, ${Math.round(res.confidence * 100)}%${
              res.needsReview ? ", needs review" : ""
            })`
          : `"${previewName.trim()}" did not match any school (${Math.round(res.confidence * 100)}%).`
      );
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not test that name.");
    }
  }

  const pendingCount = tab === "pending" ? list.length : undefined;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>School Matching</h1>
          <div className="lede">
            Confirm form school names that did not match the canonical list exactly. Confirming saves an alias and
            re-points matching submissions.
          </div>
        </div>
        <div className="spacer" style={{ flex: 1 }} />
        <button className="wcpss-btn wcpss-btn--ghost" onClick={() => void reviews.refetch()} disabled={reviews.isFetching}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {notice && (
        <div style={{ marginBottom: 12 }}>
          <FormAlert tone="info">{notice}</FormAlert>
        </div>
      )}
      {error && (
        <div style={{ marginBottom: 12 }}>
          <FormAlert tone="error">{error}</FormAlert>
        </div>
      )}
      {reviews.isError && <FormAlert tone="error">Could not load the match review queue.</FormAlert>}

      <div className="wcpss-card" style={{ marginBottom: 18 }}>
        <div className="wcpss-card__head">
          <div>
            <div className="wcpss-card__title">Match review queue</div>
            <div className="wcpss-card__sub">
              {pendingCount !== undefined ? `${pendingCount} pending` : "Reviewing history"}
            </div>
          </div>
          <div className="wcpss-row">
            <button
              className="wcpss-btn wcpss-btn--ghost"
              disabled={requeue.isPending}
              onClick={() => void onRequeue()}
            >
              Re-queue unresolved
            </button>
          </div>
        </div>

        <div className="wcpss-card__body">
          <div className="toolbar">
            <div className="wcpss-segmented" role="tablist">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  role="tab"
                  aria-selected={tab === t.key}
                  className={tab === t.key ? "is-active" : undefined}
                  onClick={() => setTab(t.key)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="wcpss-table-wrap">
            <table className="wcpss-table">
              <thead>
                <tr>
                  <th>Name as submitted</th>
                  <th>Confidence</th>
                  <th>Confirm school</th>
                  <th style={{ textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {reviews.isLoading && (
                  <tr>
                    <td colSpan={4} className="wcpss-table-empty">
                      Loading…
                    </td>
                  </tr>
                )}
                {!reviews.isLoading && list.length === 0 && (
                  <tr>
                    <td colSpan={4} className="wcpss-table-empty">
                      {tab === "pending" ? "Nothing to review — every school name matched." : "No reviews in this view."}
                    </td>
                  </tr>
                )}
                {list.map((review) =>
                  tab === "pending" ? (
                    <ReviewRow
                      key={review.id}
                      review={review}
                      onDone={(message) => {
                        setNotice(message);
                        setError(null);
                      }}
                    />
                  ) : (
                    <tr key={review.id}>
                      <td>
                        <span className="wcpss-cell-title">{review.rawValue}</span>
                        <span className="wcpss-cell-sub">{formatDate(review.createdAt)}</span>
                      </td>
                      <td>{confidencePill(review.confidence)}</td>
                      <td>{review.suggestedSchoolName ?? "—"}</td>
                      <td style={{ textAlign: "right" }}>{review.status}</td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="wcpss-card" style={{ marginBottom: 18 }}>
        <div className="wcpss-card__head">
          <div>
            <div className="wcpss-card__title">Test a school name</div>
            <div className="wcpss-card__sub">See how the matcher would resolve a name without changing anything</div>
          </div>
        </div>
        <div className="wcpss-card__body">
          <div className="wcpss-row">
            <input
              className="wcpss-input"
              placeholder="e.g. Apex Elementary"
              value={previewName}
              onChange={(e) => setPreviewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void onPreview();
              }}
              aria-label="School name to test"
              style={{ maxWidth: 360 }}
            />
            <button className="wcpss-btn wcpss-btn--ghost" disabled={preview.isPending || !previewName.trim()} onClick={() => void onPreview()}>
              <Search size={14} /> Test
            </button>
          </div>
        </div>
      </div>

      <div className="wcpss-card">
        <div className="wcpss-card__head">
          <div>
            <div className="wcpss-card__title">Learned aliases</div>
            <div className="wcpss-card__sub">Variants remembered so future submissions resolve without review</div>
          </div>
          <span className="wcpss-pill wcpss-pill--neutral">{aliasList.length}</span>
        </div>
        <div className="wcpss-card__body">
          <div className="wcpss-table-wrap">
            <table className="wcpss-table">
              <thead>
                <tr>
                  <th>Alias</th>
                  <th>School</th>
                  <th>Source</th>
                  <th>Added</th>
                </tr>
              </thead>
              <tbody>
                {aliases.isLoading && (
                  <tr>
                    <td colSpan={4} className="wcpss-table-empty">
                      Loading…
                    </td>
                  </tr>
                )}
                {!aliases.isLoading && aliasList.length === 0 && (
                  <tr>
                    <td colSpan={4} className="wcpss-table-empty">
                      No aliases yet.
                    </td>
                  </tr>
                )}
                {aliasList.map((alias) => (
                  <tr key={alias.id}>
                    <td className="wcpss-mono">{alias.alias}</td>
                    <td>{alias.schoolName}</td>
                    <td>{alias.source}</td>
                    <td>{formatDate(alias.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}
