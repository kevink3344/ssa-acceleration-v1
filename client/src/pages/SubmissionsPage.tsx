import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import { useAuth, isApiError } from "../app/AuthContext.js";
import { downloadFile, useSchools, useWindows, type School } from "../api/hooks.js";
import {
  downloadCsv,
  useSubmissionSummary,
  useSubmissionYears,
  useSubmissions,
  useUpdateSubmission,
  type Submission,
  type SubmissionFilters
} from "../api/submissions.js";
import { FormAlert } from "../components/AuthLayout.js";
import { SubmissionDrawer } from "../components/SubmissionDrawer.js";
import {
  PermissionPill,
  QualifiedPill,
  ReviewedPill,
  StatusPill,
  TestPill,
  VerifiedMark,
  formatDate,
  rowClass
} from "../components/SubmissionBadges.js";

const CALENDAR_FILTERS = [
  { value: "", label: "All calendars" },
  { value: "traditional", label: "Traditional" },
  { value: "track4", label: "Track 4" }
];

export function SubmissionsPage() {
  const { user, isStaff, isAdmin } = useAuth();
  // SSA staff/admin see 50 rows per page (bigger result sets); school staff 25.
  const pageSize = isStaff ? 50 : 25;
  const windows = useWindows();
  const years = useSubmissionYears();
  const schools = useSchools();

  const [searchParams, setSearchParams] = useSearchParams();
  const activeYear = windows.data?.active?.schoolYear ?? "";
  const [year, setYear] = useState<string>("");
  const [schoolId, setSchoolId] = useState<string>(
    searchParams.get("schoolId") ?? (user?.schoolId ? String(user.schoolId) : "")
  );
  const [area, setArea] = useState<string>("");
  const [calendar, setCalendar] = useState<string>("");
  const [grade, setGrade] = useState<string>("");
  const [status, setStatus] = useState<string>("");
  const [query, setQuery] = useState("");
  const [showTest, setShowTest] = useState(true);
  const [sort, setSort] = useState<"received" | "student" | "school">("received");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number | null>(() => {
    const raw = searchParams.get("submissionId");
    const id = raw ? Number(raw) : NaN;
    return Number.isInteger(id) && id > 0 ? id : null;
  });
  const [notice, setNotice] = useState<string | null>(null);

  // Keep the open record in the URL so a link (e.g. from the Audit Trail) can open it.
  function openSubmission(id: number | null) {
    setSelected(id);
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

  const effectiveYear = year || activeYear || (years.data?.years[0] ?? "");
  const summary = useSubmissionSummary(effectiveYear || undefined);

  const filters: SubmissionFilters = useMemo(
    () => ({
      schoolYear: effectiveYear || undefined,
      schoolId: schoolId || undefined,
      requestArea: area || undefined,
      calendarType: calendar || undefined,
      grade: grade || undefined,
      q: query || undefined,
      qualified: status === "yes" || status === "pending" ? status : undefined,
      flagged: status === "flagged" ? true : status === "needs-review" ? "needs-review" : undefined,
      reviewed: status === "reviewed" ? true : undefined,
      // SSA admins can hide test records; staff never receive them.
      testRecords: isAdmin && !showTest ? "exclude" : undefined,
      sort,
      dir,
      page,
      limit: pageSize
    }),
    [effectiveYear, schoolId, area, calendar, grade, query, status, showTest, isAdmin, sort, dir, page, pageSize]
  );

  const list = useSubmissions(filters);
  const totalPages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.limit)) : 1;
  const yearOptions = Array.from(new Set([activeYear, ...(years.data?.years ?? [])].filter(Boolean)));

  function resetToFirstPage<T>(setter: (v: T) => void) {
    return (value: T) => {
      setter(value);
      setPage(1);
    };
  }

  function toggleSort(column: "received" | "student" | "school") {
    if (sort === column) {
      setDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSort(column);
      setDir(column === "received" ? "desc" : "asc");
    }
    setPage(1);
  }

  function sortHeader(column: "received" | "student" | "school", label: string) {
    const active = sort === column;
    const nextDir = active ? (dir === "asc" ? "descending" : "ascending") : column === "received" ? "descending" : "ascending";
    return (
      <th>
        <button
          type="button"
          className={active ? "th-sort is-active" : "th-sort"}
          onClick={() => toggleSort(column)}
          title={`Sort by ${label} (${nextDir})`}
          aria-label={`Sort by ${label}${active ? `, currently ${dir === "asc" ? "ascending" : "descending"}` : ""}`}
        >
          {label}
          <span className="th-sort__arrow" aria-hidden="true">
            {active ? (dir === "asc" ? "▲" : "▼") : "↕"}
          </span>
        </button>
      </th>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Submissions</h1>
          <div className="lede">
            {user?.role === "school_staff"
              ? `${user.schoolName ?? "Your school"} · requests for your school only`
              : "Every school · filter by school, calendar, and review status"}
          </div>
        </div>
        <div className="spacer" style={{ flex: 1 }} />
        <div className="wcpss-row">
          <select
            className="wcpss-select"
            value={effectiveYear}
            onChange={(e) => resetToFirstPage(setYear)(e.target.value)}
            aria-label="School year"
            style={{ minWidth: 140 }}
          >
            {yearOptions.length === 0 && <option value="">No year yet</option>}
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <select
            className="wcpss-select"
            value={calendar}
            onChange={(e) => resetToFirstPage(setCalendar)(e.target.value)}
            aria-label="Calendar type"
            style={{ minWidth: 140 }}
          >
            {CALENDAR_FILTERS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {notice && (
        <div style={{ marginBottom: 12 }}>
          <FormAlert tone="success">{notice}</FormAlert>
        </div>
      )}

      <section className="wcpss-tiles" style={{ marginBottom: 16 }}>
        <Tile
          value={summary.data?.total}
          label="Submissions"
          sub={effectiveYear || "All years"}
          sparkline={summary.data?.sparklines?.total}
          active={status === ""}
          onClick={() => resetToFirstPage(setStatus)("")}
        />
        <Tile
          value={summary.data?.qualified}
          label="Qualified"
          sub="Marked Yes"
          sparkline={summary.data?.sparklines?.qualified}
          active={status === "yes"}
          onClick={() => resetToFirstPage(setStatus)("yes")}
        />
        <Tile
          value={summary.data?.awaiting}
          label="In Progress"
          sub="Qualified not set"
          sparkline={summary.data?.sparklines?.awaiting}
          active={status === "pending"}
          onClick={() => resetToFirstPage(setStatus)("pending")}
        />
        <Tile
          value={summary.data?.flagged}
          label="Needs Review"
          sub={
            summary.data && summary.data.reviewed > 0
              ? `${summary.data.reviewed.toLocaleString()} reviewed`
              : "Outside window or school unmatched"
          }
          sparkline={summary.data?.sparklines?.flagged}
          accent
          active={status === "needs-review"}
          onClick={() => resetToFirstPage(setStatus)("needs-review")}
        />
      </section>

      <div className="toolbar">
        {isStaff && (
          <div className="wcpss-select-wrap">
            <select className="wcpss-select" style={{ minWidth: 200 }} value={schoolId} onChange={(e) => resetToFirstPage(setSchoolId)(e.target.value)}>
              <option value="">All schools</option>
              {(schools.data?.schools ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="wcpss-select-wrap">
          <select className="wcpss-select" style={{ minWidth: 140 }} value={area} onChange={(e) => resetToFirstPage(setArea)(e.target.value)}>
            <option value="">All areas</option>
            <option value="Math">Math</option>
            <option value="ELA">ELA</option>
          </select>
        </div>
        <div className="wcpss-select-wrap">
          <select className="wcpss-select" style={{ minWidth: 120 }} value={grade} onChange={(e) => resetToFirstPage(setGrade)(e.target.value)}>
            <option value="">All grades</option>
            {["Kindergarten", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th"].map((g) => (
              <option key={g} value={g}>
                {g}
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
        <div className="spacer" style={{ flex: 1 }} />
        {isAdmin && (
          <label className="wcpss-checkbox" title="Test records are only visible to SSA administrators">
            <input
              type="checkbox"
              checked={showTest}
              onChange={(e) => resetToFirstPage(setShowTest)(e.target.checked)}
            />
            Show test records
          </label>
        )}
        <button
          className="wcpss-btn wcpss-btn--ghost"
          onClick={async () => {
            try {
              await downloadCsv(filters);
            } catch (err) {
              setNotice(err instanceof Error ? err.message : "Export failed");
            }
          }}
        >
          <Download size={14} aria-hidden="true" /> CSV
        </button>
        <button
          className="wcpss-btn wcpss-btn--ghost"
          onClick={async () => {
            try {
              const params = new URLSearchParams();
              for (const [key, value] of Object.entries(filters)) {
                if (value === undefined || value === "" || value === false) continue;
                params.set(key, String(value));
              }
              const qs = params.toString();
              await downloadFile(
                `/api/submissions/export.pdf${qs ? `?${qs}` : ""}`,
                `ssa-submissions-${new Date().toISOString().slice(0, 10)}.pdf`
              );
            } catch (err) {
              setNotice(err instanceof Error ? err.message : "Export failed");
            }
          }}
        >
          <Download size={14} aria-hidden="true" /> PDF
        </button>
        <a className="wcpss-btn btn-add" href="/submissions/new">
          + Add Submission
        </a>
      </div>

      <div className="wcpss-table-wrap">
        <table className="wcpss-table wcpss-table--clickable wcpss-table--cards">
          <caption>
            {list.data
              ? `Showing ${list.data.submissions.length === 0 ? 0 : (list.data.page - 1) * list.data.limit + 1}–${
                  (list.data.page - 1) * list.data.limit + list.data.submissions.length
                } of ${list.data.total}`
              : "Loading…"}
            {effectiveYear ? ` · ${effectiveYear}` : ""}
            {sort === "received" && dir === "desc" ? " · Newest first" : ""}
          </caption>
          <thead>
            <tr>
              {sortHeader("student", "Student")}
              <th>Student ID</th>
              <th>Grade</th>
              <th>Calendar</th>
              <th>Area</th>
              {isStaff && sortHeader("school", "School")}
              <th>Parent</th>
              {sortHeader("received", "Received")}
              <th>Status</th>
              <th>Qualified</th>
              <th>Permission</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={isStaff ? 11 : 10} className="wcpss-table-empty">
                  Loading submissions…
                </td>
              </tr>
            )}
            {list.error && (
              <tr>
                <td colSpan={isStaff ? 11 : 10} className="wcpss-table-empty">
                  {isApiError(list.error) ? list.error.message : "Could not load submissions."}
                </td>
              </tr>
            )}
            {list.data?.submissions.length === 0 && (
              <tr>
                <td colSpan={isStaff ? 11 : 10} className="wcpss-table-empty">
                  No submissions match these filters.
                </td>
              </tr>
            )}
            {list.data?.submissions.map((s: Submission) => (
              <tr
                key={s.id}
                className={rowClass(s)}
                tabIndex={0}
                onClick={() => openSubmission(s.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openSubmission(s.id);
                  }
                }}
              >
                <td data-label="Student">
                  <span className="wcpss-cell-title">
                    {s.studentLastName}, {s.studentFirstName}
                  </span>
                  <span className="wcpss-cell-sub">{s.homeroomTeacher ?? "—"}</span>
                </td>
                <td className="wcpss-mono" data-label="Student ID">
                  {s.studentId}
                  <VerifiedMark submission={s} />
                </td>
                <td data-label="Grade">{s.studentGradeLevel ?? "—"}</td>
                <td data-label="Calendar">
                  <span className="wcpss-pill wcpss-pill--neutral">{s.calendarType}</span>
                </td>
                <td data-label="Area">{s.requestArea}</td>
                {isStaff && (
                  <td data-label="School" onClick={(e) => s.schoolId === null && e.stopPropagation()}>
                    {s.schoolId === null ? (
                      <InlineSchoolPicker submission={s} schools={schools.data?.schools ?? []} onDone={setNotice} />
                    ) : (
                      s.schoolName
                    )}
                  </td>
                )}
                <td data-label="Parent">{s.parentName}</td>
                <td className="wcpss-mono" data-label="Received">{formatDate(s.receivedAt)}</td>
                <td data-label="Status">
                  <StatusPill submission={s} />
                  <ReviewedPill submission={s} />
                  {isAdmin && <TestPill submission={s} />}
                </td>
                <td data-label="Qualified">
                  <QualifiedPill value={s.qualified} />
                </td>
                <td data-label="Permission">
                  <PermissionPill value={s.parentPermission} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="wcpss-table-foot">
          <span>
            Rows per page: {list.data?.limit ?? pageSize}
          </span>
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

function Tile({
  value,
  label,
  sub,
  accent,
  active,
  sparkline,
  onClick
}: {
  value?: number;
  label: string;
  sub: string;
  accent?: boolean;
  active?: boolean;
  /** Weekly counts for the sparkline (oldest → newest). */
  sparkline?: number[];
  onClick?: () => void;
}) {
  const cls = ["wcpss-tile", accent ? "wcpss-tile--accent" : "", active ? "is-active" : ""].filter(Boolean).join(" ");
  return (
    <div className={cls}>
      <button
        type="button"
        className="wcpss-tile__main"
        onClick={onClick}
        aria-pressed={active}
        title={onClick ? `Filter: ${label}` : undefined}
      >
        <span className="wcpss-tile__text">
          <span className="wcpss-tile__value">{value === undefined ? "—" : value.toLocaleString()}</span>
          <span className="wcpss-tile__label">{label}</span>
          <span className="wcpss-tile__sub">{sub}</span>
        </span>
        {sparkline && sparkline.length >= 2 && <Sparkline values={sparkline} accent={accent} />}
      </button>
    </div>
  );
}

/** Small inline trend line (no chart library): a line with a soft area fill. */
function Sparkline({ values, accent }: { values: number[]; accent?: boolean }) {
  const width = 120;
  const height = 40;
  const pad = 3;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const stepX = (width - pad * 2) / (values.length - 1);
  const points = values.map((v, i) => {
    const x = pad + i * stepX;
    const y = height - pad - ((v - min) / span) * (height - pad * 2);
    return { x, y };
  });
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const area = `${line} L${points[points.length - 1]!.x.toFixed(1)} ${height - pad} L${points[0]!.x.toFixed(1)} ${height - pad} Z`;
  const stroke = accent ? "var(--wcpss-accent)" : "var(--wcpss-primary)";
  const fill = accent ? "var(--wcpss-accent)" : "var(--wcpss-primary)";
  return (
    <svg
      className="wcpss-tile__spark"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`Weekly trend: ${values.join(", ")}`}
    >
      <path d={area} fill={fill} opacity={0.12} />
      <path d={line} fill="none" stroke={stroke} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Inline school picker for an unresolved row: choosing a school saves it
 * immediately (optimistic concurrency via rowVersion) and re-points the row.
 */
function InlineSchoolPicker({
  submission,
  schools,
  onDone
}: {
  submission: Submission;
  schools: School[];
  onDone: (message: string) => void;
}) {
  const update = useUpdateSubmission();
  const [error, setError] = useState<string | null>(null);

  async function choose(schoolId: string) {
    if (!schoolId) return;
    setError(null);
    try {
      await update.mutateAsync({
        id: submission.id,
        body: { rowVersion: submission.rowVersion, schoolId: Number(schoolId) }
      });
      onDone(`School set for ${submission.publicId}`);
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not set the school.");
    }
  }

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <select
        className="wcpss-select inline-school-picker"
        value=""
        disabled={update.isPending}
        onChange={(e) => void choose(e.target.value)}
        aria-label={`Choose a school for ${submission.studentLastName}, ${submission.studentFirstName}`}
        title={submission.schoolNameRaw}
      >
        <option value="">{submission.schoolNameRaw} — pick school…</option>
        {schools.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      {error && <div className="field-error">{error}</div>}
    </div>
  );
}