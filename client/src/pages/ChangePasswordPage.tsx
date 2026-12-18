import { useState } from "react";
import { Link } from "react-router-dom";
import { isApiError, useAuth } from "../app/AuthContext.js";
import { useChangePassword } from "../api/hooks.js";
import { FieldError, FormAlert } from "../components/AuthLayout.js";

const RULE = /^(?=.*[A-Za-z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;
const RULE_MESSAGE = "8+ characters with a letter, number, and symbol";

/**
 * Signed-in users change their own password here. The current password is
 * required; on success every other session is signed out and this one stays.
 */
export function ChangePasswordPage() {
  const { user, viewingAs } = useAuth();
  const change = useChangePassword();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [touched, setTouched] = useState(false);
  const [done, setDone] = useState(false);

  const ruleError = RULE.test(newPassword) ? undefined : RULE_MESSAGE;
  const confirmError = confirm !== newPassword ? "Passwords do not match" : undefined;
  const sameError = newPassword && newPassword === currentPassword ? "Choose a password that is different from your current one." : undefined;
  const currentError = currentPassword.length === 0 ? "Enter your current password" : undefined;

  function reset() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirm("");
    setTouched(false);
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Change password</h1>
          <div className="lede">
            Update the password you use to sign in{user ? ` as ${user.email}` : ""}.
          </div>
        </div>
      </div>

      <div className="wcpss-card change-password-card">
        <div className="wcpss-card__head">
          <div>
            <div className="wcpss-card__title">Your password</div>
            <div className="wcpss-card__sub">
              Changing your password signs out every other session. You stay signed in here.
            </div>
          </div>
        </div>
        <div className="wcpss-card__body">
          {viewingAs && (
            <div style={{ marginBottom: 14 }}>
              <FormAlert tone="info">
                You are viewing the app as another user. Stop viewing as them before changing a password.
              </FormAlert>
            </div>
          )}
          {done && (
            <div style={{ marginBottom: 14 }}>
              <FormAlert tone="success">{change.data?.message ?? "Password updated."}</FormAlert>
            </div>
          )}
          {change.error && (
            <div style={{ marginBottom: 14 }}>
              <FormAlert tone="error">
                {isApiError(change.error) ? change.error.message : "Could not change the password."}
              </FormAlert>
            </div>
          )}

          <form
            className="change-password-form"
            onSubmit={(e) => {
              e.preventDefault();
              setTouched(true);
              if (currentError || ruleError || confirmError || sameError) return;
              setDone(false);
              change.mutate(
                { currentPassword, newPassword },
                {
                  onSuccess: () => {
                    reset();
                    setDone(true);
                  }
                }
              );
            }}
            noValidate
          >
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="current-password">
                Current password
              </label>
              <input
                id="current-password"
                className="wcpss-input"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                disabled={viewingAs}
              />
              <FieldError message={touched ? currentError : undefined} />
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="new-password">
                New password
              </label>
              <input
                id="new-password"
                className="wcpss-input"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                disabled={viewingAs}
              />
              <FieldError message={touched ? (ruleError ?? sameError) : undefined} />
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="confirm-password">
                Confirm new password
              </label>
              <input
                id="confirm-password"
                className="wcpss-input"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                disabled={viewingAs}
              />
              <FieldError message={touched ? confirmError : undefined} />
            </div>
            <div className="wcpss-row change-password-actions">
              <button className="wcpss-btn" type="submit" disabled={change.isPending || viewingAs}>
                {change.isPending ? "Saving…" : "Change password"}
              </button>
              <Link className="wcpss-btn wcpss-btn--ghost" to="/submissions">
                Back to submissions
              </Link>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
