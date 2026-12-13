import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { isApiError } from "../app/AuthContext.js";
import { useForgotPassword, useResetPassword, useVerifyEmail } from "../api/hooks.js";
import { AuthLayout, FieldError, FormAlert } from "../components/AuthLayout.js";

export function ForgotPasswordPage() {
  const forgot = useForgotPassword();
  const [email, setEmail] = useState("");

  return (
    <AuthLayout eyebrow="Account help" headline="Reset your password.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          forgot.mutate(email);
        }}
        noValidate
      >
        <div>
          <h1>Forgot password</h1>
          <div className="lede" style={{ marginTop: 4 }}>
            Enter your school email address.
          </div>
        </div>
        {forgot.isSuccess && (
          <div style={{ marginTop: 16 }}>
            <FormAlert tone="success">{forgot.data.message}</FormAlert>
            {forgot.data.resetUrl && (
              <p style={{ marginTop: 12, fontSize: 13 }}>
                No email is sent in this version. <a href={forgot.data.resetUrl}>Use this reset link</a>.
              </p>
            )}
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
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <button className="wcpss-btn auth-submit" type="submit" disabled={forgot.isPending}>
          {forgot.isPending ? "Sending…" : "Send reset link"}
        </button>
        <div className="lede" style={{ textAlign: "center", marginTop: 12 }}>
          <Link to="/sign-in" style={{ fontWeight: 700 }}>
            Back to sign in
          </Link>
        </div>
      </form>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const reset = useResetPassword();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [touched, setTouched] = useState(false);

  const ruleError = !/^(?=.*[A-Za-z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}$/.test(password)
    ? "12+ characters with a letter, number, and symbol"
    : undefined;
  const confirmError = confirm !== password ? "Passwords do not match" : undefined;

  return (
    <AuthLayout eyebrow="Account help" headline="Choose a new password.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (ruleError || confirmError || !token) return;
          reset.mutate({ token, password });
        }}
        noValidate
      >
        <div>
          <h1>New password</h1>
        </div>
        {!token && (
          <div style={{ marginTop: 16 }}>
            <FormAlert tone="error">This reset link is missing its token. Request a new one.</FormAlert>
          </div>
        )}
        {reset.isSuccess && (
          <div style={{ marginTop: 16 }}>
            <FormAlert tone="success">{reset.data.message}</FormAlert>
          </div>
        )}
        {reset.error && (
          <div style={{ marginTop: 16 }}>
            <FormAlert tone="error">
              {isApiError(reset.error) ? reset.error.message : "Could not reset the password."}
            </FormAlert>
          </div>
        )}
        <div className="wcpss-field" style={{ marginTop: 16 }}>
          <label className="wcpss-label" htmlFor="password">
            New password
          </label>
          <input
            id="password"
            className="wcpss-input"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <FieldError message={touched ? ruleError : undefined} />
        </div>
        <div className="wcpss-field" style={{ marginTop: 12 }}>
          <label className="wcpss-label" htmlFor="confirm">
            Confirm password
          </label>
          <input
            id="confirm"
            className="wcpss-input"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
          <FieldError message={touched ? confirmError : undefined} />
        </div>
        <button className="wcpss-btn auth-submit" type="submit" disabled={reset.isPending || !token}>
          {reset.isPending ? "Saving…" : "Set password"}
        </button>
        <div className="lede" style={{ textAlign: "center", marginTop: 12 }}>
          <Link to="/sign-in" style={{ fontWeight: 700 }}>
            Back to sign in
          </Link>
        </div>
      </form>
    </AuthLayout>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const verify = useVerifyEmail();

  return (
    <AuthLayout eyebrow="Email confirmation" headline="Confirm your email address.">
      <div>
        <h1>Email confirmation</h1>
      </div>
      {!token && (
        <div style={{ marginTop: 16 }}>
          <FormAlert tone="error">This link is missing its token.</FormAlert>
        </div>
      )}
      {token && !verify.isSuccess && !verify.error && (
        <div style={{ marginTop: 16 }}>
          <button className="wcpss-btn auth-submit" onClick={() => verify.mutate(token)} disabled={verify.isPending}>
            {verify.isPending ? "Confirming…" : "Confirm my email address"}
          </button>
        </div>
      )}
      {verify.isSuccess && (
        <div style={{ marginTop: 16 }}>
          <FormAlert tone="success">{verify.data.message}</FormAlert>
        </div>
      )}
      {verify.error && (
        <div style={{ marginTop: 16 }}>
          <FormAlert tone="error">
            {isApiError(verify.error) ? verify.error.message : "Could not confirm this address."}
          </FormAlert>
        </div>
      )}
      <div className="lede" style={{ textAlign: "center", marginTop: 16 }}>
        <Link to="/sign-in" style={{ fontWeight: 700 }}>
          Back to sign in
        </Link>
      </div>
    </AuthLayout>
  );
}
