import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth, isApiError } from "../app/AuthContext.js";
import { AuthLayout, FieldError, FormAlert } from "../components/AuthLayout.js";

const REMEMBER_KEY = "ssa.rememberMe";

function readRemembered(): { email: string; rememberMe: boolean } {
  try {
    const rememberMe = localStorage.getItem(REMEMBER_KEY) === "1";
    const email = rememberMe ? (localStorage.getItem("ssa.rememberedEmail") ?? "") : "";
    return { email, rememberMe };
  } catch {
    return { email: "", rememberMe: false };
  }
}

function saveRemembered(rememberMe: boolean, email: string): void {
  try {
    if (rememberMe) {
      localStorage.setItem(REMEMBER_KEY, "1");
      localStorage.setItem("ssa.rememberedEmail", email);
    } else {
      localStorage.removeItem(REMEMBER_KEY);
      localStorage.removeItem("ssa.rememberedEmail");
    }
  } catch {
    // ignore storage failures (private mode)
  }
}

export function SignInPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const remembered = readRemembered();
  const [email, setEmail] = useState(remembered.email);
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(remembered.rememberMe);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password, rememberMe);
      saveRemembered(rememberMe, email.trim());
      const from = (location.state as { from?: string } | null)?.from ?? "/submissions";
      navigate(from, { replace: true });
    } catch (err) {
      setError(isApiError(err) ? err.message : "Something went wrong. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      eyebrow="Single Subject Acceleration"
      headline="One place for every SSA test request."
      showStats
      facts={[
        { label: "What you can do", value: "View submissions, mark qualified, record parent permission, leave comments" },
        { label: "School staff", value: "You only see requests for your own school" }
      ]}
    >
      <form onSubmit={onSubmit} noValidate>
        <div>
          <h1>Sign in</h1>
          <div className="lede" style={{ marginTop: 4 }}>
            Use your school email address.
          </div>
        </div>

        {error && (
          <div style={{ marginTop: 16 }}>
            <FormAlert tone="error">{error}</FormAlert>
          </div>
        )}

        <div className="wcpss-field" style={{ marginTop: 16 }}>
          <label className="wcpss-label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            className="wcpss-input"
            type="email"
            autoComplete="username"
            placeholder="name@wcpss.net"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div className="wcpss-field" style={{ marginTop: 12 }}>
          <label className="wcpss-label" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            className="wcpss-input"
            type="password"
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <FieldError />
        </div>
        <div className="wcpss-row wcpss-row--between" style={{ marginTop: 12 }}>
          <label className="wcpss-checkbox" htmlFor="rememberMe">
            <input
              id="rememberMe"
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
            />
            Remember me
          </label>
          <Link to="/forgot-password" style={{ fontSize: 12.5, fontWeight: 600 }}>
            Forgot password?
          </Link>
        </div>
        <button className="wcpss-btn auth-submit" type="submit" disabled={submitting}>
          {submitting ? "Signing in…" : "Sign in"}
        </button>
        <div className="wcpss-notice" style={{ marginTop: 16, fontSize: 12 }}>
          <div>
            New school staff?{" "}
            <Link to="/register" style={{ fontWeight: 700 }}>
              Request access
            </Link>{" "}
            — an SSA administrator must approve your account before you can view submissions.
          </div>
        </div>
      </form>
    </AuthLayout>
  );
}
