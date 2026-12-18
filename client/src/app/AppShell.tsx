import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
  ArrowLeftRight,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeft,
  PieChart,
  Pin,
  ScrollText,
  Settings,
  Sun,
  Table2,
  Trash2,
  Webhook,
  type LucideIcon
} from "lucide-react";
import { useHealth } from "../api/useHealth.js";
import { useNavigationSettings, useWindows } from "../api/hooks.js";
import { usePinnedSubmissions, useRecycleBinCount } from "../api/submissions.js";
import { useAuth } from "./AuthContext.js";
import { NotificationBell } from "../components/NotificationBell.js";
import { SharedSubmissionPanelProvider } from "../components/SharedSubmissionPanel.js";
import { PlatformBadge } from "../components/PlatformBadge.js";
import { applyTheme, readTheme, saveTheme, type Theme } from "./theme.js";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  enabled: boolean;
  /** Roles that may see this item. Omitted means every signed-in role. */
  roles?: Array<"ssa_admin" | "ssa_staff" | "school_staff">;
  /** Only shown to a real administrator, not while viewing as someone else. */
  adminOnly?: boolean;
  /** Optional item: hidden unless the matching Settings → Navigation toggle is on. */
  navToggle?: "showSchoolMatching" | "showBuildPlan";
}

const SSA_ROLES: Array<"ssa_admin" | "ssa_staff"> = ["ssa_admin", "ssa_staff"];

const NAV: NavItem[] = [
  { to: "/submissions", label: "Submissions", icon: Table2, enabled: true },
  { to: "/pinned", label: "Pinned", icon: Pin, enabled: true },
  { to: "/reports", label: "Reports", icon: PieChart, enabled: true },
  { to: "/webhook-log", label: "Webhook Log", icon: Webhook, enabled: true, roles: SSA_ROLES },
  {
    to: "/school-matching",
    label: "School Matching",
    icon: ArrowLeftRight,
    enabled: true,
    roles: SSA_ROLES,
    navToggle: "showSchoolMatching"
  },
  { to: "/settings", label: "Settings", icon: Settings, enabled: true, roles: SSA_ROLES },
  { to: "/audit", label: "Audit Trail", icon: ScrollText, enabled: true, roles: SSA_ROLES },
  {
    to: "/dashboard",
    label: "Build Plan",
    icon: LayoutDashboard,
    enabled: true,
    adminOnly: true,
    navToggle: "showBuildPlan"
  },
  { to: "/recycle-bin", label: "Recycle Bin", icon: Trash2, enabled: true, roles: SSA_ROLES }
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
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>(readTheme);
  const health = useHealth();
  const { user, logout, isAdmin, viewingAs, originalUser, stopViewingAs } = useAuth();
  const windows = useWindows(Boolean(user));
  const pinned = usePinnedSubmissions();
  const pinnedCount = pinned.data?.pinned.length ?? 0;
  const recycleBin = useRecycleBinCount(user !== null && (user.role === "ssa_admin" || user.role === "ssa_staff"));
  const recycleCount = recycleBin.data ?? 0;
  const activeWindow = windows.data?.active ?? null;
  const windowLabel = activeWindow
    ? `${activeWindow.label} · ${activeWindow.status === "open" ? "window open" : activeWindow.status}`
    : null;
  const navSettings = useNavigationSettings();
  const nav = NAV.filter(
    (item) =>
      (!item.roles || (user !== null && item.roles.includes(user.role))) &&
      (!item.adminOnly || (isAdmin && !viewingAs)) &&
      (!item.navToggle || Boolean(navSettings.data?.navigation[item.navToggle]))
  );

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  function toggleTheme() {
    setTheme((prev) => {
      const next: Theme = prev === "dark" ? "light" : "dark";
      saveTheme(next);
      return next;
    });
  }

  // Close the mobile drawer when the viewport grows past the breakpoint.
  useEffect(() => {
    function onResize() {
      if (window.innerWidth > 900) setMobileOpen(false);
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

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
    <SharedSubmissionPanelProvider>
      <div
        className={
          (collapsed ? "app is-collapsed" : "app") + (mobileOpen ? " is-mobile-open" : "")
        }
      >
        {mobileOpen && <div className="scrim side-scrim" onClick={() => setMobileOpen(false)} />}
      <aside className="side" id="app-side">
        <div className="side__brand">
          <img src="/wcpss_logo.svg" alt="Wake County Public Schools" />
        </div>
        <nav className="side__nav">
          {nav.map((item) =>
            item.enabled ? (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => (isActive ? "side__link is-active" : "side__link")}
                data-tip={item.label}
                aria-label={item.label}
                onClick={() => setMobileOpen(false)}
              >
                <span className="ico" aria-hidden="true">
                  <item.icon size={16} strokeWidth={2} />
                </span>
                <span className="label">{item.label}</span>
                {item.to === "/pinned" && pinnedCount > 0 && (
                  <span className="side__count" aria-label={`${pinnedCount} pinned`}>
                    {pinnedCount}
                  </span>
                )}
                {item.to === "/recycle-bin" && recycleCount > 0 && (
                  <span className="side__count" aria-label={`${recycleCount} in Recycle Bin`}>
                    {recycleCount}
                  </span>
                )}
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
                  <item.icon size={16} strokeWidth={2} />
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
        <header className="appbar">
          <button
            className="side-toggle side-toggle--mobile"
            type="button"
            onClick={() => setMobileOpen((open) => !open)}
            aria-controls="app-side"
            aria-expanded={mobileOpen}
            title={mobileOpen ? "Close menu" : "Open menu"}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
          >
            <Menu size={19} aria-hidden="true" />
          </button>
          <button
            className="side-toggle side-toggle--desktop"
            type="button"
            onClick={toggle}
            aria-controls="app-side"
            aria-expanded={!collapsed}
            title={collapsed ? "Expand menu" : "Collapse menu"}
            aria-label={collapsed ? "Expand menu" : "Collapse menu"}
          >
            <PanelLeft size={17} aria-hidden="true" />
          </button>
          <div>
            <div className="appbar__crumb">
              <span className="appbar__crumb-full">SSA Acceleration</span>
              <span className="appbar__crumb-short">SSA</span>
            </div>
            <div className="appbar__title">
              Dashboard
              <PlatformBadge />
            </div>
          </div>
          <div className="appbar__user">
            {viewingAs && originalUser && (
              <span className="wcpss-pill wcpss-pill--accent" title={`Viewing as ${user?.email}`}>
                Viewing as {user?.firstName} {user?.lastName}
                <button
                  type="button"
                  className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm view-as-stop"
                  style={{ marginLeft: 8 }}
                  onClick={stopViewingAs}
                >
                  Stop
                </button>
              </span>
            )}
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
                <button
                  className="icon-btn"
                  type="button"
                  onClick={toggleTheme}
                  title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                  aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                >
                  {theme === "dark" ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
                </button>
                <NotificationBell />
                <button
                  className="icon-btn"
                  type="button"
                  onClick={() => void logout()}
                  title="Sign out"
                  aria-label="Sign out"
                >
                  <LogOut size={17} aria-hidden="true" />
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
    </SharedSubmissionPanelProvider>
  );
}
