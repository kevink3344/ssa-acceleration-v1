import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { isApiError, useAuth, type Role } from "../app/AuthContext.js";
import {
  useApproveUser,
  useCreateUser,
  useRejectUser,
  useResetUserPassword,
  useSchools,
  useUpdateUser,
  useUsers,
  type UserRecord,
  type UserUpdate
} from "../api/hooks.js";
import { FormAlert } from "./AuthLayout.js";
import { CollapsibleCard } from "./CollapsibleCard.js";

type StatusFilter = "" | "pending_approval" | "active" | "rejected" | "disabled" | "pending_email";

const STATUS_FILTERS: Array<{ value: StatusFilter; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "pending_approval", label: "Pending approval" },
  { value: "pending_email", label: "Email not confirmed" },
  { value: "active", label: "Active" },
  { value: "disabled", label: "Disabled" },
  { value: "rejected", label: "Rejected" }
];

const ROLE_LABELS: Record<Role, string> = {
  ssa_admin: "SSA Admin",
  ssa_staff: "SSA Staff",
  school_staff: "School Staff"
};

const STATUS_LABELS: Record<UserRecord["status"], string> = {
  pending_email: "Email not confirmed",
  pending_approval: "Pending approval",
  active: "Active",
  rejected: "Rejected",
  disabled: "Disabled"
};

const PAGE_SIZE = 25;

function statusPill(status: UserRecord["status"]) {
  const cls =
    status === "active"
      ? "wcpss-pill wcpss-pill--filled"
      : status === "pending_approval" || status === "pending_email"
        ? "wcpss-pill wcpss-pill--accent"
        : "wcpss-pill wcpss-pill--neutral";
  return <span className={cls}>{STATUS_LABELS[status]}</span>;
}

function formatDate(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString() : "—";
}

/**
 * Slide-out panel for one account: who they are, what they requested, and the
 * role / school / status controls. Reject and disable are the only destructive
 * actions, and both live behind a confirm step.
 */
function UserDrawer({ userId, onClose }: { userId: number; onClose: () => void }) {
  const { user: me, viewAs } = useAuth();
  const schools = useSchools();
  // Read from the same cache the list uses, so an action here updates the row.
  const users = useUsers({ limit: 100 });
  const approve = useApproveUser();
  const reject = useRejectUser();
  const update = useUpdateUser();
  const resetPassword = useResetUserPassword();

  const record = users.data?.users.find((u) => u.id === userId) ?? null;

  const [form, setForm] = useState<{ role: Role; schoolId: string; firstName: string; lastName: string }>({
    role: "school_staff",
    schoolId: "",
    firstName: "",
    lastName: ""
  });
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"reject" | "disable" | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [viewingAs, setViewingAs] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [resetDone, setResetDone] = useState(false);

  // Re-seed the form only when the account itself changes, not on every refetch.
  const recordKey = record
    ? `${record.id}|${record.role}|${record.schoolId}|${record.firstName}|${record.lastName}`
    : null;

  useEffect(() => {
    if (!record) return;
    setForm({
      role: record.role,
      schoolId: record.schoolId ? String(record.schoolId) : "",
      firstName: record.firstName,
      lastName: record.lastName
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordKey]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const isSelf = record?.id === me?.id;
  const busy = approve.isPending || reject.isPending || update.isPending || resetPassword.isPending;
  const newPasswordValid = /^(?=.*[A-Za-z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/.test(newPassword);
  const schoolId = form.schoolId ? Number(form.schoolId) : null;
  const schoolValid = form.role === "school_staff" ? schoolId !== null : schoolId === null;
  const dirty =
    record !== null &&
    (form.role !== record.role ||
      schoolId !== record.schoolId ||
      form.firstName.trim() !== record.firstName ||
      form.lastName.trim() !== record.lastName);

  async function run(action: () => Promise<unknown>, fallback: string) {
    setError(null);
    try {
      await action();
      return true;
    } catch (err) {
      setError(isApiError(err) ? err.message : fallback);
      return false;
    }
  }

  async function onApprove() {
    if (!record) return;
    const ok = await run(
      () => approve.mutateAsync({ id: record.id, role: form.role, schoolId }),
      "Could not approve this account."
    );
    if (ok) onClose();
  }

  async function onSave() {
    if (!record) return;
    const body: UserUpdate = {};
    if (form.role !== record.role) body.role = form.role;
    if (schoolId !== record.schoolId) body.schoolId = schoolId;
    if (form.firstName.trim() !== record.firstName) body.firstName = form.firstName.trim();
    if (form.lastName.trim() !== record.lastName) body.lastName = form.lastName.trim();
    const ok = await run(() => update.mutateAsync({ id: record.id, body }), "Could not save these changes.");
    if (ok) onClose();
  }

  async function onReject() {
    if (!record) return;
    const ok = await run(
      () => reject.mutateAsync({ id: record.id, reason: rejectReason.trim() || undefined }),
      "Could not reject this account."
    );
    if (ok) onClose();
  }

  async function onToggleDisabled() {
    if (!record) return;
    const next = record.status === "disabled" ? "active" : "disabled";
    const ok = await run(
      () => update.mutateAsync({ id: record.id, body: { status: next } }),
      next === "disabled" ? "Could not disable this account." : "Could not re-enable this account."
    );
    if (ok) onClose();
  }

  async function onViewAs() {
    if (!record) return;
    setError(null);
    setViewingAs(true);
    try {
      await viewAs(record.id);
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not view as this user.");
    } finally {
      setViewingAs(false);
    }
  }

  async function onResetPassword() {
    if (!record) return;
    setError(null);
    setResetDone(false);
    const ok = await run(
      () => resetPassword.mutateAsync({ id: record.id, password: newPassword }),
      "Could not reset this password."
    );
    if (ok) {
      setNewPassword("");
      setResetting(false);
      setResetDone(true);
    }
  }

  return (
    <>
      <div className="scrim is-open" onClick={onClose} aria-hidden="true" />
      <aside className="drawer" style={{ "--drawer-width": "480px" } as React.CSSProperties} aria-label="User account">
        <div className="drawer__head">
          <div className="wcpss-row">
            {record && statusPill(record.status)}
            <button className="drawer__close" onClick={onClose} aria-label="Close panel" title="Close (Esc)">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <h2 style={{ marginTop: 8 }}>
            {record ? `${record.firstName} ${record.lastName}` : "Account"}
          </h2>
          <div className="wcpss-muted" style={{ fontSize: 12.5 }}>
            {record ? record.email : "Loading account…"}
          </div>
        </div>

        <div className="drawer__body">
          {!record && <div className="wcpss-muted">Loading…</div>}

          {record && (
            <>
              <dl className="kv">
                <dt>Requested</dt>
                <dd>{formatDate(record.createdAt)}</dd>
                <dt>Email</dt>
                <dd>
                  {record.emailVerifiedAt ? (
                    <span className="wcpss-pill wcpss-pill--filled">Confirmed {formatDate(record.emailVerifiedAt)}</span>
                  ) : (
                    <span className="wcpss-pill wcpss-pill--vacant">Not confirmed</span>
                  )}
                </dd>
                <dt>Approved</dt>
                <dd>{formatDate(record.approvedAt)}</dd>
                <dt>School</dt>
                <dd>{record.schoolName ?? "—"}</dd>
              </dl>

              {record.status === "pending_email" && (
                <FormAlert tone="info">
                  This person has not confirmed their email address yet, so the account cannot be approved until
                  they do.
                </FormAlert>
              )}

              <fieldset className="fieldset">
                <legend>{record.status === "pending_approval" ? "Approve as" : "Account"}</legend>
                <div className="form-grid">
                  <div className="wcpss-field">
                    <label className="wcpss-label" htmlFor="user-first">
                      First name
                    </label>
                    <input
                      id="user-first"
                      className="wcpss-input"
                      value={form.firstName}
                      onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                    />
                  </div>
                  <div className="wcpss-field">
                    <label className="wcpss-label" htmlFor="user-last">
                      Last name
                    </label>
                    <input
                      id="user-last"
                      className="wcpss-input"
                      value={form.lastName}
                      onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                    />
                  </div>
                </div>
                <div className="wcpss-field">
                  <label className="wcpss-label" htmlFor="user-role">
                    Role
                  </label>
                  <div className="wcpss-select-wrap">
                    <select
                      id="user-role"
                      className="wcpss-select"
                      value={form.role}
                      disabled={isSelf}
                      onChange={(e) => {
                        const role = e.target.value as Role;
                        setForm({ ...form, role, schoolId: role === "school_staff" ? form.schoolId : "" });
                      }}
                    >
                      <option value="school_staff">{ROLE_LABELS.school_staff}</option>
                      <option value="ssa_staff">{ROLE_LABELS.ssa_staff}</option>
                      <option value="ssa_admin">{ROLE_LABELS.ssa_admin}</option>
                    </select>
                  </div>
                </div>
                <div className="wcpss-field">
                  <label className="wcpss-label" htmlFor="user-school">
                    School
                  </label>
                  <div className="wcpss-select-wrap">
                    <select
                      id="user-school"
                      className="wcpss-select"
                      value={form.schoolId}
                      disabled={form.role !== "school_staff"}
                      onChange={(e) => setForm({ ...form, schoolId: e.target.value })}
                    >
                      <option value="">{form.role === "school_staff" ? "Choose a school" : "Not linked to a school"}</option>
                      {schools.data?.schools.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <span className="wcpss-muted" style={{ fontSize: 12 }}>
                    {form.role === "school_staff"
                      ? "School staff see only their own school’s submissions."
                      : "SSA staff see every school’s submissions."}
                  </span>
                </div>
              </fieldset>

              {isSelf && (
                <div className="wcpss-muted" style={{ fontSize: 12 }}>
                  You cannot change your own role or disable your own account.
                </div>
              )}

              {confirming === "reject" && (
                <fieldset className="fieldset">
                  <legend>Reject this request?</legend>
                  <div className="wcpss-field">
                    <label className="wcpss-label" htmlFor="user-reject-reason">
                      Reason (optional, kept in the audit trail)
                    </label>
                    <input
                      id="user-reject-reason"
                      className="wcpss-input"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="e.g. Not a WCPSS staff member"
                    />
                  </div>
                  <div className="wcpss-row">
                    <button className="wcpss-btn wcpss-btn--ghost" onClick={() => setConfirming(null)}>
                      Cancel
                    </button>
                    <button className="wcpss-btn wcpss-btn--accent" disabled={busy} onClick={() => void onReject()}>
                      {reject.isPending ? "Rejecting…" : "Reject account"}
                    </button>
                  </div>
                </fieldset>
              )}

              {confirming === "disable" && (
                <fieldset className="fieldset">
                  <legend>Disable this account?</legend>
                  <div className="wcpss-muted" style={{ fontSize: 12.5 }}>
                    They are signed out immediately and cannot sign in until you re-enable the account.
                  </div>
                  <div className="wcpss-row">
                    <button className="wcpss-btn wcpss-btn--ghost" onClick={() => setConfirming(null)}>
                      Cancel
                    </button>
                    <button className="wcpss-btn wcpss-btn--accent" disabled={busy} onClick={() => void onToggleDisabled()}>
                      {update.isPending ? "Saving…" : "Disable account"}
                    </button>
                  </div>
                </fieldset>
              )}

              {resetting && (
                <fieldset className="fieldset">
                  <legend>Reset password</legend>
                  <div className="wcpss-muted" style={{ fontSize: 12.5 }}>
                    Set a new password for {record.firstName} {record.lastName}. They are signed out everywhere and
                    must use the new password. Share it with them directly.
                  </div>
                  <div className="wcpss-field">
                    <label className="wcpss-label" htmlFor="user-reset-password">
                      New password
                    </label>
                    <input
                      id="user-reset-password"
                      className="wcpss-input"
                      type="password"
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                    <span className="wcpss-muted" style={{ fontSize: 12 }}>
                      At least 8 characters with a letter, a number, and a symbol.
                    </span>
                  </div>
                  <div className="wcpss-row">
                    <button
                      className="wcpss-btn wcpss-btn--ghost"
                      onClick={() => {
                        setResetting(false);
                        setNewPassword("");
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      className="wcpss-btn wcpss-btn--accent"
                      disabled={busy || !newPasswordValid}
                      onClick={() => void onResetPassword()}
                    >
                      {resetPassword.isPending ? "Resetting…" : "Reset password"}
                    </button>
                  </div>
                </fieldset>
              )}

              {resetDone && (
                <FormAlert tone="success">Password reset. The user has been signed out and must use the new password.</FormAlert>
              )}

              {error && <FormAlert tone="error">{error}</FormAlert>}
            </>
          )}
        </div>

        {record && (
          <div className="drawer__foot">
            {record.status === "pending_approval" && confirming === null && (
              <button className="wcpss-btn wcpss-btn--ghost" disabled={busy} onClick={() => setConfirming("reject")}>
                Reject
              </button>
            )}
            {record.status === "active" && !isSelf && confirming === null && (
              <button className="wcpss-btn wcpss-btn--ghost" disabled={busy} onClick={() => setConfirming("disable")}>
                Disable
              </button>
            )}
            {!isSelf && !resetting && confirming === null && (
              <button
                className="wcpss-btn wcpss-btn--ghost"
                disabled={busy}
                onClick={() => {
                  setResetting(true);
                  setResetDone(false);
                }}
              >
                Reset password
              </button>
            )}
            {record.status === "disabled" && !isSelf && (
              <button className="wcpss-btn wcpss-btn--ghost" disabled={busy} onClick={() => void onToggleDisabled()}>
                {update.isPending ? "Saving…" : "Re-enable"}
              </button>
            )}
            <button className="wcpss-btn wcpss-btn--ghost" onClick={onClose}>
              Close
            </button>
            {record.status === "active" && !isSelf && (
              <button
                className="wcpss-btn wcpss-btn--ghost"
                disabled={busy || viewingAs}
                onClick={() => void onViewAs()}
                title="View the app as this user"
              >
                {viewingAs ? "Opening…" : "View As"}
              </button>
            )}
            {record.status === "pending_approval" && (
              <button
                className="wcpss-btn"
                disabled={busy || !record.emailVerifiedAt || !schoolValid}
                onClick={() => void onApprove()}
              >
                {approve.isPending ? "Approving…" : "Approve"}
              </button>
            )}
            {record.status !== "pending_approval" && (
              <button
                className="wcpss-btn"
                disabled={busy || !dirty || !schoolValid || !form.firstName.trim() || !form.lastName.trim()}
                onClick={() => void onSave()}
              >
                {update.isPending ? "Saving…" : "Save changes"}
              </button>
            )}
          </div>
        )}
      </aside>
    </>
  );
}

/**
 * Slide-out panel for creating an account directly. The account is active as
 * soon as it is saved (email treated as confirmed, no verification link).
 */
function AddUserDrawer({ onClose }: { onClose: () => void }) {
  const schools = useSchools();
  const create = useCreateUser();

  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    role: "school_staff" as Role,
    schoolId: "",
    password: ""
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const schoolId = form.schoolId ? Number(form.schoolId) : null;
  const schoolValid = form.role === "school_staff" ? schoolId !== null : schoolId === null;
  const passwordValid = form.password.length >= 8;
  const canSave =
    form.firstName.trim() &&
    form.lastName.trim() &&
    form.email.trim() &&
    passwordValid &&
    schoolValid &&
    !create.isPending;

  async function onSave() {
    setError(null);
    try {
      await create.mutateAsync({
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        email: form.email.trim(),
        role: form.role,
        schoolId: form.role === "school_staff" ? schoolId : null,
        password: form.password
      });
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not create this account.");
    }
  }

  return (
    <>
      <div className="scrim is-open" onClick={onClose} aria-hidden="true" />
      <aside className="drawer" style={{ "--drawer-width": "480px" } as React.CSSProperties} aria-label="Add user">
        <div className="drawer__head">
          <div className="wcpss-row">
            <button className="drawer__close" onClick={onClose} aria-label="Close panel" title="Close (Esc)">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <h2 style={{ marginTop: 8 }}>Add user</h2>
          <div className="wcpss-muted" style={{ fontSize: 12.5 }}>
            Creates an active account — the person can sign in immediately with the password you set.
          </div>
        </div>

        <div className="drawer__body">
          <fieldset className="fieldset">
            <legend>Account</legend>
            <div className="form-grid">
              <div className="wcpss-field">
                <label className="wcpss-label" htmlFor="new-user-first">
                  First name
                </label>
                <input
                  id="new-user-first"
                  className="wcpss-input"
                  value={form.firstName}
                  onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                />
              </div>
              <div className="wcpss-field">
                <label className="wcpss-label" htmlFor="new-user-last">
                  Last name
                </label>
                <input
                  id="new-user-last"
                  className="wcpss-input"
                  value={form.lastName}
                  onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                />
              </div>
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="new-user-email">
                Email
              </label>
              <input
                id="new-user-email"
                className="wcpss-input"
                type="email"
                placeholder="name@wcpss.net"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="new-user-role">
                Role
              </label>
              <div className="wcpss-select-wrap">
                <select
                  id="new-user-role"
                  className="wcpss-select"
                  value={form.role}
                  onChange={(e) => {
                    const role = e.target.value as Role;
                    setForm({ ...form, role, schoolId: role === "school_staff" ? form.schoolId : "" });
                  }}
                >
                  <option value="school_staff">{ROLE_LABELS.school_staff}</option>
                  <option value="ssa_staff">{ROLE_LABELS.ssa_staff}</option>
                  <option value="ssa_admin">{ROLE_LABELS.ssa_admin}</option>
                </select>
              </div>
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="new-user-school">
                School
              </label>
              <div className="wcpss-select-wrap">
                <select
                  id="new-user-school"
                  className="wcpss-select"
                  value={form.schoolId}
                  disabled={form.role !== "school_staff"}
                  onChange={(e) => setForm({ ...form, schoolId: e.target.value })}
                >
                  <option value="">{form.role === "school_staff" ? "Choose a school" : "Not linked to a school"}</option>
                  {schools.data?.schools.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <span className="wcpss-muted" style={{ fontSize: 12 }}>
                {form.role === "school_staff"
                  ? "School staff see only their own school’s submissions."
                  : "SSA staff see every school’s submissions."}
              </span>
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="new-user-password">
                Password
              </label>
              <input
                id="new-user-password"
                className="wcpss-input"
                type="password"
                autoComplete="new-password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
              <span className="wcpss-muted" style={{ fontSize: 12 }}>
                At least 8 characters with a letter, a number, and a symbol. Share it with the person directly.
              </span>
            </div>
          </fieldset>

          {error && <FormAlert tone="error">{error}</FormAlert>}
        </div>

        <div className="drawer__foot">
          <button className="wcpss-btn wcpss-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="wcpss-btn" disabled={!canSave} onClick={() => void onSave()}>
            {create.isPending ? "Creating…" : "Create user"}
          </button>
        </div>
      </aside>
    </>
  );
}

/**
 * Users: the approvals queue and staff directory. Pending accounts are listed
 * first so a new registration is visible as soon as the page opens, and each
 * row opens the account panel where the role and school are set on approval.
 */
export function UsersSection() {
  const [status, setStatus] = useState<StatusFilter>("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);

  // Debounce the search box so typing does not fire a request per keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const users = useUsers({ status: status || undefined, q: q || undefined, page, limit: PAGE_SIZE });
  const pending = useUsers({ status: "pending_approval", limit: 1 });

  const total = users.data?.total ?? 0;
  const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);
  const pendingCount = pending.data?.total ?? 0;
  const rows = users.data?.users ?? [];

  function openUser(id: number) {
    setSelectedId(id);
  }

  return (
    <>
    <CollapsibleCard
      id="users"
      title="Users"
      subtitle="Approve new school staff and manage roles · approving grants access to that school’s submissions only"
      actions={
        <>
          <span
            className={pendingCount > 0 ? "wcpss-pill wcpss-pill--accent" : "wcpss-pill wcpss-pill--filled"}
          >
            {pendingCount} pending
          </span>
          <button className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm" onClick={() => setAdding(true)}>
            <Plus size={14} aria-hidden="true" /> Add user
          </button>
        </>
      }
      footer={<span>Approvals, rejections, and role changes are recorded in the Audit Trail</span>}
    >
        {pendingCount > 0 && status !== "pending_approval" && (
          <div className="wcpss-notice">
            <div>
              <b>
                {pendingCount} account{pendingCount === 1 ? "" : "s"} waiting for approval.
              </b>{" "}
              <button
                className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                onClick={() => {
                  setStatus("pending_approval");
                  setPage(1);
                }}
              >
                Review pending
              </button>
            </div>
          </div>
        )}

        <div className="toolbar" style={{ marginBottom: 0 }}>
          <div className="wcpss-select-wrap">
            <select
              className="wcpss-select"
              aria-label="Filter by status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as StatusFilter);
                setPage(1);
              }}
            >
              {STATUS_FILTERS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <input
            className="wcpss-input"
            type="search"
            placeholder="Search name or email"
            aria-label="Search users"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 260 }}
          />
        </div>

        <div className="wcpss-table-wrap">
          <table className="wcpss-table wcpss-table--clickable">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>School</th>
                <th>Status</th>
                <th>Requested</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.isLoading && (
                <tr>
                  <td colSpan={7} className="wcpss-table-empty">
                    Loading accounts…
                  </td>
                </tr>
              )}
              {!users.isLoading && rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="wcpss-table-empty">
                    {q ? `No accounts match “${q}”.` : "No accounts in this view."}
                  </td>
                </tr>
              )}
              {rows.map((u) => (
                <tr
                  key={u.id}
                  className={u.status === "pending_approval" ? "row-flagged" : undefined}
                  tabIndex={0}
                  onClick={() => openUser(u.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openUser(u.id);
                    }
                  }}
                >
                  <td>
                    <span className="wcpss-cell-title">
                      {u.firstName} {u.lastName}
                    </span>
                    <span className="wcpss-cell-sub">
                      {u.emailVerifiedAt ? "Email confirmed" : "Email not confirmed"}
                    </span>
                  </td>
                  <td>{u.email}</td>
                  <td>{ROLE_LABELS[u.role]}</td>
                  <td>{u.schoolName ?? "—"}</td>
                  <td>{statusPill(u.status)}</td>
                  <td className="wcpss-mono">{formatDate(u.createdAt)}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
                    <button className="wcpss-btn wcpss-btn--sm wcpss-btn--ghost" onClick={() => openUser(u.id)}>
                      {u.status === "pending_approval" ? "Review" : "Manage"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="wcpss-row wcpss-row--between">
          <span className="wcpss-muted" style={{ fontSize: 12 }}>
            {total} account{total === 1 ? "" : "s"}
            {pages > 1 ? ` · page ${page} of ${pages}` : ""}
          </span>
          {pages > 1 && (
            <div className="wcpss-row">
              <button
                className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(p - 1, 1))}
              >
                Previous
              </button>
              <button
                className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                disabled={page >= pages}
                onClick={() => setPage((p) => Math.min(p + 1, pages))}
              >
                Next
              </button>
            </div>
          )}
        </div>
    </CollapsibleCard>
    {selectedId !== null && <UserDrawer userId={selectedId} onClose={() => setSelectedId(null)} />}
    {adding && <AddUserDrawer onClose={() => setAdding(false)} />}
    </>
  );
}
