import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { useHealth } from "../api/useHealth.js";
import { useWindows } from "../api/hooks.js";
import { useAuth } from "./AuthContext.js";

interface NavItem {
  to: string;
  label: string;
  icon: string;
  enabled: boolean;
  adminOnly?: boolean;
}

const NAV: NavItem[] = [
  { to: "/dashboard", label: "Dashboard", icon: "▤", enabled: true },
  { to: "/submissions", label: "Submissions", icon: "▦", enabled: false },
  { to: "/reports", label: "Reports", icon: "◔", enabled: false },
  { to: "/webhook-log", label: "Webhook Log", icon: "⌗", enabled: false },
  { to: "/approvals", label: "Approvals", icon: "✓", enabled: true, adminOnly: true },
  { to: "/school-matching", label: "School Matching", icon: "⇄", enabled: false },
  { to: "/settings", label: "Settings", icon: "⚙", enabled: true, adminOnly: true },
  { to: "/audit", label: "Audit Trail", icon: "☰", enabled: false }
];

const STORAGE_KEY = "ssa.sidebar.collapsed";

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function AppShell() {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const health = useHealth();
  const { user, logout, isAdmin } = useAuth();
  const windows = useWindows(Boolean(user));
  const activeWindow = windows.data?.active ?? null;
  const windowLabel = activeWindow
    ? `${activeWindow.label} · ${activeWindow.status === "open" ? "window open" : activeWindow.status}`
    : null;
  const nav = NAV.filter((item) => !item.adminOnly || isAdmin);

  function toggle() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore storage failures (private mode)
      }
      return next;
    });
  }

  const dbLabel =
    health.data?.database === "up"
      ? "Database connected"
      : health.data?.database === "not_configured"
        ? "Database not configured"
        : health.isError
          ? "API unreachable"
          : "Checking…";
  const dbTone =
    health.data?.database === "up" ? "is-ok" : health.data?.database === "not_configured" ? "is-warn" : "";

  return (
    <div className={collapsed ? "app is-collapsed" : "app"}>
      <aside className="side" id="app-side">
        <div className="side__brand">
          <img src="/wcpss_logo.svg" alt="Wake County Public Schools" />
        </div>
        <div className="side__brand-sub">SSA Acceleration</div>
        <nav className="side__nav">
          {nav.map((item) =>
            item.enabled ? (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => (isActive ? "side__link is-active" : "side__link")}
                data-tip={item.label}
                aria-label={item.label}
              >
                <span className="ico" aria-hidden="true">
                  {item.icon}
                </span>
                <span className="label">{item.label}</span>
              </NavLink>
            ) : (
              <span
                key={item.to}
                className="side__link is-disabled"
                data-tip={`${item.label} (coming in a later phase)`}
                aria-label={`${item.label} (coming in a later phase)`}
                aria-disabled="true"
              >
                <span className="ico" aria-hidden="true">
                  {item.icon}
                </span>
                <span className="label">{item.label}</span>
              </span>
            )
          )}
        </nav>
        <div className="side__foot">
          {windowLabel ?? "Spring window dates are managed in Settings."}
          <br />
          <span className={`status-dot ${dbTone}`} aria-hidden="true" /> {dbLabel}
        </div>
      </aside>

      <div className="main">
        <div className="topbar-orange" />
        <header className="appbar">
          <button
            className="side-toggle"
            type="button"
            onClick={toggle}
            aria-controls="app-side"
            aria-expanded={!collapsed}
            title={collapsed ? "Expand menu" : "Collapse menu"}
            aria-label={collapsed ? "Expand menu" : "Collapse menu"}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M9 4v16" />
            </svg>
          </button>
          <div>
            <div className="appbar__crumb">SSA Acceleration</div>
            <div className="appbar__title">Dashboard</div>
          </div>
          <div className="appbar__user">
            {user && (
              <>
                <span className={`wcpss-pill ${isAdmin ? "wcpss-pill--accent" : "wcpss-pill--filled"}`}>
                  {user.role === "ssa_admin" ? "SSA Admin" : user.role === "ssa_staff" ? "SSA Staff" : "School Staff"}
                </span>
                <span>
                  {user.firstName} {user.lastName}
                  {user.schoolName ? ` · ${user.schoolName}` : ""}
                </span>
                <div className="avatar" aria-hidden="true">
                  {user.firstName.charAt(0)}
                  {user.lastName.charAt(0)}
                </div>
                <button className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm" onClick={() => void logout()}>
                  Sign out
                </button>
              </>
            )}
          </div>
        </header>
        <main className="page">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
