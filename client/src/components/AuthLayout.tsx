import type { ReactNode } from "react";
import { usePublicStats } from "../api/useHealth.js";
import { PlatformBadge } from "./PlatformBadge.js";

/** Split auth layout: WCPSS brand panel on the left, form on the right. */
export function AuthLayout({
  eyebrow,
  headline,
  children,
  facts,
  showStats
}: {
  eyebrow: string;
  headline: string;
  children: ReactNode;
  facts?: Array<{ label: string; value: string }>;
  showStats?: boolean;
}) {
  const stats = usePublicStats();
  const format = (n: number) => n.toLocaleString("en-US");
  return (
    <div className="auth">
      <aside className="auth__aside">
        <div>
          <div className="wcpss-eyebrow auth__eyebrow" style={{ color: "#f0934a" }}>
            <span>{eyebrow}</span>
            <PlatformBadge />
          </div>
          <h2>{headline}</h2>
          <p>
            School staff review requests for their own school. SSA staff see every request, manage
            windows, and track outcomes.
          </p>
          {facts && (
            <div className="auth__facts" style={{ marginTop: 24 }}>
              {facts.map((fact) => (
                <div className="auth__fact" key={fact.label}>
                  <b>{fact.label}</b>
                  <span>{fact.value}</span>
                </div>
              ))}
            </div>
          )}
          {showStats && (
            <div className="auth__stats" aria-label="SSA Acceleration statistics">
              <div className="auth__stat">
                <span className="auth__stat-value">{stats.data ? format(stats.data.schools) : "—"}</span>
                <span className="auth__stat-label">Schools</span>
              </div>
              <div className="auth__stat">
                <span className="auth__stat-value">{stats.data ? format(stats.data.submissions) : "—"}</span>
                <span className="auth__stat-label">Submissions</span>
              </div>
            </div>
          )}
        </div>
        <div style={{ fontSize: 11.5, color: "#a9c6dd", textAlign: "center" }}>
          Wake County Public School System · Office of Advanced Learning
        </div>
      </aside>
      <div className="auth__form">
        <img className="auth__logo" src="/wcpss_logo.svg" alt="Wake County Public School System" />
        {children}
      </div>
    </div>
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <span className="field-error" role="alert">
      {message}
    </span>
  );
}

export function FormAlert({ tone, children }: { tone: "error" | "success" | "info"; children: ReactNode }) {
  const cls =
    tone === "error"
      ? "wcpss-notice wcpss-notice--accent"
      : tone === "success"
        ? "wcpss-notice"
        : "wcpss-notice";
  return (
    <div className={cls} role={tone === "error" ? "alert" : "status"}>
      <div>{children}</div>
    </div>
  );
}
