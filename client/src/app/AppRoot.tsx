import { Navigate, Outlet } from "react-router-dom";
import { AppShell } from "./AppShell.js";
import { AuthProvider } from "./AuthContext.js";
import { RequireAuth } from "./RequireAuth.js";
import { AuthLayout, FormAlert } from "../components/AuthLayout.js";
import { useAuth } from "./AuthContext.js";

function ForbiddenPage() {
  const { logout } = useAuth();
  return (
    <AuthLayout eyebrow="Access denied" headline="This area is for SSA staff.">
      <div>
        <h1>SSA staff only</h1>
        <div className="lede" style={{ marginTop: 4 }}>
          Your account does not have access to this screen.
        </div>
        <div style={{ marginTop: 16 }}>
          <FormAlert tone="error">Ask an SSA administrator if you need access.</FormAlert>
        </div>
        <div className="wcpss-row" style={{ marginTop: 16 }}>
          <a className="wcpss-btn wcpss-btn--ghost" href="/dashboard">
            Back to dashboard
          </a>
          <button className="wcpss-btn" onClick={() => void logout()}>
            Sign out
          </button>
        </div>
      </div>
    </AuthLayout>
  );
}

/** Renders children only for administrators; otherwise shows the denial screen. */
export function RequireAdmin() {
  const { isAdmin } = useAuth();
  if (!isAdmin) return <ForbiddenPage />;
  return <Outlet />;
}

/** Renders children only for SSA staff (admin or staff); school staff are denied. */
export function RequireSsa() {
  const { isStaff } = useAuth();
  if (!isStaff) return <ForbiddenPage />;
  return <Outlet />;
}

/**
 * Landing route: a real administrator lands on the Dashboard; everyone else
 * (school staff, SSA staff, and an admin viewing as someone) lands on
 * Submissions, since the Dashboard is admin-only.
 */
export function HomeRedirect() {
  const { isAdmin, viewingAs } = useAuth();
  return <Navigate to={isAdmin && !viewingAs ? "/dashboard" : "/submissions"} replace />;
}

export function AppRoot() {
  return (
    <AuthProvider>
      <Outlet />
    </AuthProvider>
  );
}

export { AppShell, RequireAuth };
