import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import { useAuth } from "../app/AuthContext.js";
import { useSchools, useWindows } from "../api/hooks.js";
import { useSubmissionYears } from "../api/submissions.js";
import { useReportByCalendar, useReportBySchool, useReportByWeek, useReportSummary } from "../api/hooks.js";
import { FormAlert } from "../components/AuthLayout.js";

const CALENDAR_FILTERS = [
  { value: "", label: "All calendars" },
  { value: "traditional", label: "Traditional" },
  { value: "track4", label: "Track 4" }
];

const OUTCOME_COLORS = {
  qualified: "#165788",
  notQualified: "#df6d1c",
  awaiting: "#7b8794"
};

const CALENDAR_PALETTE = ["#165788", "#df6d1c", "#7b8794", "#2e8b57", "#8e5ea2", "#c9a227", "#3b7ea1"];

function formatWeek(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function ReportsPage() {
  const { isStaff, user } = useAuth();
  const windows = useWindows();
  const years = useSubmissionYears();
  const schools = useSchools();

  const activeYear = windows.data?.active?.schoolYear ?? "";
  const [year, setYear] = useState<string>("");
  const [calendar, setCalendar] = useState<string>("");
  const [schoolId, setSchoolId] = useState<string>("");

  const effectiveYear = year || activeYear || (years.data?.years[0] ?? "");
  const yearOptions = Array.from(new Set([activeYear, ...(years.data?.years ?? [])].filter(Boolean)));

  // School staff are always pinned to their own school by the API; SSA staff
  // may narrow the report to one school with the picker.
  const schoolOptions = useMemo(
    () => [...(schools.data?.schools ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [schools.data]
  );

  const filters = useMemo(
    () => ({
      schoolYear: effectiveYear || undefined,
      calendarType: calendar || undefined,
      schoolId: isStaff && schoolId ? Number(schoolId) : undefined
    }),
    [effectiveYear, calendar, schoolId, isStaff]
  );

  const summary = useReportSummary(filters);
  const byWeek = useReportByWeek(filters);
  const byCalendar = useReportByCalendar(filters);
  const bySchool = useReportBySchool(filters, 10, isStaff && !schoolId);

  const weeks = useMemo(
    () =>
      (byWeek.data?.weeks ?? []).map((w) => ({
        week: formatWeek(w.weekStart),
        Math: w.math,
        ELA: w.ela
      })),
    [byWeek.data]
  );

  const outcomes = useMemo(() => {
    const s = summary.data;
    if (!s) return [];
    return [
      { name: "Qualified", value: s.qualified, color: OUTCOME_COLORS.qualified },
      { name: "Not qualified", value: s.notQualified, color: OUTCOME_COLORS.notQualified },
      { name: "Pending review", value: s.awaiting, color: OUTCOME_COLORS.awaiting }
    ].filter((o) => o.value > 0);
  }, [summary.data]);

  const calendars = useMemo(
    () =>
      (byCalendar.data?.calendars ?? [])
        .filter((c) => c.total > 0)
        .map((c, i) => ({
          name: c.calendarType,
          value: c.total,
          color: CALENDAR_PALETTE[i % CALENDAR_PALETTE.length]
        })),
    [byCalendar.data]
  );

  const maxSchool = Math.max(1, ...(bySchool.data?.schools ?? []).map((s) => s.total));
  const error = summary.error ?? byWeek.error ?? byCalendar.error ?? bySchool.error;

  const isSchoolView = !isStaff || Boolean(schoolId);
  const selectedSchoolName = isStaff
    ? (schoolOptions.find((s) => String(s.id) === schoolId)?.name ?? null)
    : (user?.schoolName ?? "Your school");

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{isSchoolView ? "School report" : "Reports"}</h1>
          <div className="lede">
            {isSchoolView
              ? `${selectedSchoolName ?? "Your school"} · requests, outcomes, and window activity for this school.`
              : "Requests, qualification outcomes, and school participation."}
          </div>
        </div>
        <div className="spacer" style={{ flex: 1 }} />
        <div className="wcpss-row">
          <select
            className="wcpss-select"
            value={effectiveYear}
            onChange={(e) => setYear(e.target.value)}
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
            onChange={(e) => setCalendar(e.target.value)}
            aria-label="Calendar type"
            style={{ minWidth: 140 }}
          >
            {CALENDAR_FILTERS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          {isStaff && (
            <select
              className="wcpss-select"
              value={schoolId}
              onChange={(e) => setSchoolId(e.target.value)}
              aria-label="School"
              style={{ minWidth: 200 }}
            >
              <option value="">All schools</option>
              {schoolOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {error && (
        <div style={{ marginBottom: 12 }}>
          <FormAlert tone="error">Could not load the report data.</FormAlert>
        </div>
      )}

      <section className="wcpss-tiles" style={{ marginBottom: 16 }}>
        <div className="wcpss-tile">
          <div className="wcpss-tile__main">
            <span className="wcpss-tile__value">{summary.data ? summary.data.total.toLocaleString() : "—"}</span>
            <span className="wcpss-tile__label">Requests</span>
            <span className="wcpss-tile__sub">{effectiveYear || "All years"}</span>
          </div>
        </div>
        <div className="wcpss-tile">
          <div className="wcpss-tile__main">
            <span className="wcpss-tile__value">{summary.data ? summary.data.qualified.toLocaleString() : "—"}</span>
            <span className="wcpss-tile__label">Qualified</span>
            <span className="wcpss-tile__sub">
              {summary.data && summary.data.total > 0
                ? `${Math.round((summary.data.qualified / summary.data.total) * 100)}% of requests`
                : "Marked Yes"}
            </span>
          </div>
        </div>
        {isSchoolView ? (
          <div className="wcpss-tile">
            <div className="wcpss-tile__main">
              <span className="wcpss-tile__value">{summary.data ? summary.data.duplicates.toLocaleString() : "—"}</span>
              <span className="wcpss-tile__label">Duplicates</span>
              <span className="wcpss-tile__sub">Same student, year, and subject</span>
            </div>
          </div>
        ) : (
          <div className="wcpss-tile">
            <div className="wcpss-tile__main">
              <span className="wcpss-tile__value">{summary.data ? summary.data.schools.toLocaleString() : "—"}</span>
              <span className="wcpss-tile__label">Schools participating</span>
              <span className="wcpss-tile__sub">With at least one request</span>
            </div>
          </div>
        )}
        <div className="wcpss-tile wcpss-tile--accent">
          <div className="wcpss-tile__main">
            <span className="wcpss-tile__value">{summary.data ? summary.data.flagged.toLocaleString() : "—"}</span>
            <span className="wcpss-tile__label">Outside window</span>
            <span className="wcpss-tile__sub">{summary.data && summary.data.reviewed > 0 ? `${summary.data.reviewed.toLocaleString()} reviewed` : "Outside window or school unmatched"}</span>
          </div>
        </div>
      </section>

      <div className="chart-grid">
        <div className="wcpss-card">
          <div className="wcpss-card__head">
            <div>
              <div className="wcpss-card__title">Requests received by week</div>
              <div className="wcpss-card__sub">Math vs ELA</div>
            </div>
          </div>
          <div className="chart-body">
            {weeks.length === 0 ? (
              <div className="wcpss-muted" style={{ padding: "40px 0", textAlign: "center" }}>
                No submissions to chart yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={weeks} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--wcpss-line-soft)" />
                  <XAxis dataKey="week" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="Math" stackId="a" fill="#165788" />
                  <Bar dataKey="ELA" stackId="a" fill="#df6d1c" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="wcpss-card">
          <div className="wcpss-card__head">
            <div>
              <div className="wcpss-card__title">Review outcomes</div>
              <div className="wcpss-card__sub">All submissions in the selected view</div>
            </div>
          </div>
          <div style={{ display: "grid", placeItems: "center", padding: "14px 0 0" }}>
            {outcomes.length === 0 ? (
              <div className="wcpss-muted" style={{ padding: "40px 0" }}>
                No outcomes yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={220}>
                <PieChart>
                  <Pie data={outcomes} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={2}>
                    {outcomes.map((o) => (
                      <Cell key={o.name} fill={o.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="donut-legend">
            <div>
              <i style={{ background: OUTCOME_COLORS.qualified }} /> Qualified{" "}
              <b>{summary.data?.qualified.toLocaleString() ?? "—"}</b>
            </div>
            <div>
              <i style={{ background: OUTCOME_COLORS.notQualified }} /> Not qualified{" "}
              <b>{summary.data?.notQualified.toLocaleString() ?? "—"}</b>
            </div>
            <div>
              <i style={{ background: OUTCOME_COLORS.awaiting }} /> Pending review{" "}
              <b>{summary.data?.awaiting.toLocaleString() ?? "—"}</b>
            </div>
          </div>
        </div>

        <div className="wcpss-card">
          <div className="wcpss-card__head">
            <div>
              <div className="wcpss-card__title">Calendar type</div>
              <div className="wcpss-card__sub">All submissions in the selected view</div>
            </div>
          </div>
          <div style={{ display: "grid", placeItems: "center", padding: "14px 0 0" }}>
            {calendars.length === 0 ? (
              <div className="wcpss-muted" style={{ padding: "40px 0" }}>
                No calendar data yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={220}>
                <PieChart>
                  <Pie data={calendars} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={2}>
                    {calendars.map((c) => (
                      <Cell key={c.name} fill={c.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="donut-legend">
            {calendars.length === 0 ? (
              <div className="wcpss-muted">No calendar data yet.</div>
            ) : (
              calendars.map((c) => (
                <div key={c.name}>
                  <i style={{ background: c.color }} /> {c.name} <b>{c.value.toLocaleString()}</b>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {isSchoolView ? (
        <div className="wcpss-card" style={{ marginTop: 14 }}>
          <div className="wcpss-card__head">
            <div>
              <div className="wcpss-card__title">Open this school's submissions</div>
              <div className="wcpss-card__sub">
                {selectedSchoolName ?? "Your school"} · filtered to the selected year
              </div>
            </div>
            <div className="spacer" style={{ flex: 1 }} />
            <Link
              className="wcpss-btn wcpss-btn--ghost"
              to={schoolId ? `/submissions?schoolId=${schoolId}` : "/submissions"}
            >
              View submissions →
            </Link>
          </div>
        </div>
      ) : (
        <div className="wcpss-card" style={{ marginTop: 14 }}>
          <div className="wcpss-card__head">
            <div>
              <div className="wcpss-card__title">Top schools by requests</div>
              <div className="wcpss-card__sub">Click a school to open its filtered submission list</div>
            </div>
          </div>
          <div className="wcpss-bars">
            {(bySchool.data?.schools ?? []).length === 0 && (
              <div className="wcpss-muted" style={{ padding: "20px 0" }}>
                No school data yet.
              </div>
            )}
            {(bySchool.data?.schools ?? []).map((s) => (
              <Link
                key={s.schoolId}
                className="wcpss-bar-row wcpss-bar-row--clickable"
                to={`/submissions?schoolId=${s.schoolId}`}
                style={{ textDecoration: "none" }}
              >
                <span className="wcpss-bar-name">
                  {s.schoolName} <span className="wcpss-go">→</span>
                </span>
                <span className="wcpss-bar-track">
                  <span className="wcpss-bar-fill" style={{ width: `${Math.round((s.total / maxSchool) * 100)}%` }} />
                </span>
                <span className="wcpss-bar-count">{s.total.toLocaleString()}</span>
              </Link>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
