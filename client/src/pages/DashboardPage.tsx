import { useHealth } from "../api/useHealth.js";

function statusPill(tone: "ok" | "warn" | "bad", label: string) {
  const cls = tone === "ok" ? "wcpss-pill--filled" : tone === "warn" ? "wcpss-pill--vacant" : "wcpss-pill--vacant";
  return <span className={`wcpss-pill ${cls}`}>{label}</span>;
}

export function DashboardPage() {
  const health = useHealth();

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Dashboard</h1>
          <div className="lede">
            Phase 0 foundations are running. Submissions, reports, and administration arrive in later
            phases.
          </div>
        </div>
        <div className="spacer" style={{ flex: 1 }} />
        <a className="wcpss-btn wcpss-btn--ghost" href="/api/docs" target="_blank" rel="noreferrer">
          Open Swagger UI
        </a>
      </div>

      <section className="wcpss-tiles" style={{ marginBottom: 18 }}>
        <div className="wcpss-tile">
          <div className="wcpss-tile__main">
            <span className="wcpss-tile__value">{health.data?.version ?? "—"}</span>
            <span className="wcpss-tile__label">API version</span>
            <span className="wcpss-tile__sub">{health.isError ? "API unreachable" : "Live from /api/health"}</span>
          </div>
        </div>
        <div className="wcpss-tile">
          <div className="wcpss-tile__main">
            <span className="wcpss-tile__value">{health.data?.uptimeSeconds ?? "—"}</span>
            <span className="wcpss-tile__label">Uptime (seconds)</span>
            <span className="wcpss-tile__sub">Since last restart</span>
          </div>
        </div>
        <div className="wcpss-tile">
          <div className="wcpss-tile__main">
            <span className="wcpss-tile__value" style={{ fontSize: 22, lineHeight: 1.5 }}>
              {health.data ? statusPill(health.data.status === "ok" ? "ok" : "warn", health.data.status) : "—"}
            </span>
            <span className="wcpss-tile__label">Service status</span>
            <span className="wcpss-tile__sub">Health endpoint</span>
          </div>
        </div>
        <div className="wcpss-tile wcpss-tile--accent">
          <div className="wcpss-tile__main">
            <span className="wcpss-tile__value" style={{ fontSize: 22, lineHeight: 1.5 }}>
              {health.data
                ? statusPill(health.data.database === "up" ? "ok" : "warn", health.data.database.replace("_", " "))
                : "—"}
            </span>
            <span className="wcpss-tile__label">Database</span>
            <span className="wcpss-tile__sub">Azure SQL · school-ssa-data</span>
          </div>
        </div>
      </section>

      <div className="wcpss-card">
        <div className="wcpss-card__head">
          <div>
            <div className="wcpss-card__title">What's next</div>
            <div className="wcpss-card__sub">Phased delivery from the implementation plan</div>
          </div>
        </div>
        <div className="wcpss-card__body">
          <ol className="phase-list">
            <li className="is-done">
              <b>Phase 0 — Foundations</b>
              <span>API, SPA shell, migrations, school seed, CI</span>
            </li>
            <li>
              <b>Phase 1 — Schema &amp; auth</b>
              <span>Windows, JWT sign-in, registration, approvals</span>
            </li>
            <li>
              <b>Phase 2 — Intake</b>
              <span>Google Forms webhook, school matching, duplicate and window flags</span>
            </li>
            <li>
              <b>Phase 3 — Submissions UI</b>
              <span>Grid, detail drawer, review fields, comments</span>
            </li>
            <li>
              <b>Phase 4 — Webhook Log &amp; Replay</b>
              <span>Attempt history and replay of failures</span>
            </li>
            <li>
              <b>Phase 5 — Reports</b>
              <span>Recharts dashboards</span>
            </li>
            <li>
              <b>Phase 6 — Export &amp; Audit</b>
              <span>CSV, PDF, audit trail</span>
            </li>
          </ol>
        </div>
        <div className="wcpss-card__foot">
          <span>
            API: <code>{import.meta.env.DEV ? "http://localhost:4000" : window.location.origin}</code>
          </span>
          <span>Design system: wcpss.css</span>
        </div>
      </div>
    </>
  );
}
