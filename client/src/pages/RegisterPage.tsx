import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { isApiError } from "../app/AuthContext.js";
import { useRegister, useSchools } from "../api/hooks.js";
import { AuthLayout, FieldError, FormAlert } from "../components/AuthLayout.js";

const PASSWORD_RULES = /^(?=.*[A-Za-z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}$/;

export function RegisterPage() {
  const schools = useSchools();
  const register = useRegister();
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    schoolId: "",
    password: "",
    confirm: ""
  });
  const [touched, setTouched] = useState(false);
  const [result, setResult] = useState<{ verificationUrl?: string } | null>(null);

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!form.firstName.trim()) e.firstName = "First name is required";
    if (!form.lastName.trim()) e.lastName = "Last name is required";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) e.email = "Enter a valid email address";
    if (!form.schoolId) e.schoolId = "Choose your school";
    if (!PASSWORD_RULES.test(form.password)) e.password = "12+ characters with a letter, number, and symbol";
    if (form.confirm !== form.password) e.confirm = "Passwords do not match";
    return e;
  }, [form]);

  const serverDetails = isApiError(register.error) ? register.error.details : undefined;
  const fieldError = (key: string) => (touched ? errors[key] ?? serverDetails?.[key] : serverDetails?.[key]);

  function update(key: keyof typeof form, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(errors).length > 0) return;
    try {
      const res = await register.mutateAsync({
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        email: form.email.trim(),
        schoolId: Number(form.schoolId),
        password: form.password
      });
      setResult({ verificationUrl: res.verificationUrl });
    } catch {
      // Errors surface through register.error below.
    }
  }

  if (result) {
    return (
      <AuthLayout
        eyebrow="School staff registration"
        headline="Almost there."
        facts={[
          { label: "1. Verify", value: "Confirm your email address" },
          { label: "2. Approval", value: "An SSA administrator approves your school access" }
        ]}
      >
        <div>
          <h1>Check your email</h1>
          <div className="lede" style={{ marginTop: 4 }}>
            We created your account. Confirm your email address to continue.
          </div>
        </div>
        <div style={{ marginTop: 16 }}>
          <FormAlert tone="success">
            No email is sent in this version. Use the verification link below to confirm your address.
          </FormAlert>
        </div>
        {result.verificationUrl && (
          <div className="wcpss-field" style={{ marginTop: 16 }}>
            <span className="wcpss-label">Verification link</span>
            <a className="wcpss-btn auth-submit" href={result.verificationUrl}>
              Confirm my email address
            </a>
          </div>
        )}
        <div className="lede" style={{ marginTop: 16, textAlign: "center" }}>
          After confirming, an SSA administrator will approve your access.{" "}
          <Link to="/sign-in" style={{ fontWeight: 700 }}>
            Back to sign in
          </Link>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      eyebrow="School staff registration"
      headline="Request access to your school’s SSA requests."
      facts={[
        { label: "1. Register", value: "Email, password, and your school" },
        { label: "2. Verify email", value: "Confirm the address you registered with" },
        { label: "3. Get approved", value: "An SSA administrator approves your school access" }
      ]}
    >
      <form onSubmit={onSubmit} noValidate>
        <div>
          <h1>Request access</h1>
          <div className="lede" style={{ marginTop: 4 }}>
            For school staff. SSA staff accounts are approved by an administrator.
          </div>
        </div>

        {register.error && (
          <div style={{ marginTop: 16 }}>
            <FormAlert tone="error">
              {isApiError(register.error) ? register.error.message : "Registration failed. Try again."}
            </FormAlert>
          </div>
        )}

        <div className="form-grid" style={{ marginTop: 16 }}>
          <div className="wcpss-field">
            <label className="wcpss-label" htmlFor="firstName">
              First name
            </label>
            <input
              id="firstName"
              className="wcpss-input"
              value={form.firstName}
              onChange={(e) => update("firstName", e.target.value)}
            />
            <FieldError message={fieldError("firstName")} />
          </div>
          <div className="wcpss-field">
            <label className="wcpss-label" htmlFor="lastName">
              Last name
            </label>
            <input
              id="lastName"
              className="wcpss-input"
              value={form.lastName}
              onChange={(e) => update("lastName", e.target.value)}
            />
            <FieldError message={fieldError("lastName")} />
          </div>
        </div>

        <div className="wcpss-field" style={{ marginTop: 12 }}>
          <label className="wcpss-label" htmlFor="email">
            School email
          </label>
          <input
            id="email"
            className="wcpss-input"
            type="email"
            autoComplete="email"
            placeholder="name@wcpss.net"
            value={form.email}
            onChange={(e) => update("email", e.target.value)}
          />
          <FieldError message={fieldError("email")} />
        </div>

        <div className="wcpss-field" style={{ marginTop: 12 }}>
          <label className="wcpss-label" htmlFor="schoolId">
            School <span style={{ color: "var(--wcpss-accent-text)" }}>*</span>
          </label>
          <div className="wcpss-select-wrap" style={{ display: "block" }}>
            <select
              id="schoolId"
              className="wcpss-select"
              style={{ width: "100%" }}
              value={form.schoolId}
              onChange={(e) => update("schoolId", e.target.value)}
            >
              <option value="">{schools.isLoading ? "Loading schools…" : "Select your school…"}</option>
              {(schools.data?.schools ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <FieldError message={fieldError("schoolId")} />
        </div>

        <div className="wcpss-field" style={{ marginTop: 12 }}>
          <label className="wcpss-label" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            className="wcpss-input"
            type="password"
            autoComplete="new-password"
            placeholder="At least 12 characters"
            value={form.password}
            onChange={(e) => update("password", e.target.value)}
          />
          <span className="wcpss-muted" style={{ fontSize: 12 }}>
            At least 12 characters, one letter, one number, one symbol.
          </span>
          <FieldError message={fieldError("password")} />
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
            placeholder="Re-enter password"
            value={form.confirm}
            onChange={(e) => update("confirm", e.target.value)}
          />
          <FieldError message={fieldError("confirm")} />
        </div>

        <button className="wcpss-btn auth-submit" type="submit" disabled={register.isPending}>
          {register.isPending ? "Creating account…" : "Create account"}
        </button>
        <div className="lede" style={{ textAlign: "center", marginTop: 12 }}>
          Already registered?{" "}
          <Link to="/sign-in" style={{ fontWeight: 700 }}>
            Sign in
          </Link>
        </div>
      </form>
    </AuthLayout>
  );
}
