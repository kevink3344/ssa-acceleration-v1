import { useState } from "react";
import { isApiError } from "../app/AuthContext.js";
import { useApproveUser, useRejectUser, useUsers } from "../api/hooks.js";
import { FormAlert } from "../components/AuthLayout.js";

type Tab = "pending_approval" | "active" | "rejected";

const TABS: Array<{ key: Tab; label: string }> = [
  { key: "pending_approval", label: "Pending" },
  { key: "active", label: "Approved" },
  { key: "rejected", label: "Rejected" }
];

export function ApprovalsPage() {
  const [tab, setTab] = useState<Tab>("pending_approval");
  const users = useUsers({ status: tab });
  const pendingCount = useUsers({ status: "pending_approval", limit: 1 });
  const approvedCount = useUsers({ status: "active", limit: 1 });
  const rejectedCount = useUsers({ status: "rejected", limit: 1 });
  const counts: Record<Tab, number | undefined> = {
    pending_approval: pendingCount.data?.total,
    active: approvedCount.data?.total,
    rejected: rejectedCount.data?.total
  };
  const approve = useApproveUser();
  const reject = useRejectUser();
  const [actionError, setActionError] = useState<string | null>(null);

  async function onApprove(id: number) {
    setActionError(null);
    try {
      await approve.mutateAsync({ id });
    } catch (err) {
      setActionError(isApiError(err) ? err.message : "Could not approve this account.");
    }
  }

  async function onReject(id: number) {
    setActionError(null);
    try {
      await reject.mutateAsync({ id });
    } catch (err) {
      setActionError(isApiError(err) ? err.message : "Could not reject this account.");
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Approvals</h1>
          <div className="lede">School staff accounts waiting for access to their school’s submissions.</div>
        </div>
      </div>

      {actionError && (
        <div style={{ marginBottom: 12 }}>
          <FormAlert tone="error">{actionError}</FormAlert>
        </div>
      )}

      <div className="toolbar">
        <div className="pill-tabs" role="tablist" aria-label="Account status">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              className={tab === t.key ? "pill-tab is-active" : "pill-tab"}
              onClick={() => setTab(t.key)}
            >
              <span>{t.label}</span>
              <span className="pill-tab__count">{counts[t.key] ?? "—"}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="wcpss-table-wrap">
        <table className="wcpss-table">
          <caption>
            {users.data ? `${users.data.total} account${users.data.total === 1 ? "" : "s"}` : "Loading…"}
          </caption>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>School</th>
              <th>Email verified</th>
              <th>Requested</th>
              <th style={{ textAlign: "right" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.isLoading && (
              <tr>
                <td colSpan={6} className="wcpss-table-empty">
                  Loading accounts…
                </td>
              </tr>
            )}
            {users.data?.users.length === 0 && (
              <tr>
                <td colSpan={6} className="wcpss-table-empty">
                  {tab === "pending_approval" ? "No accounts are waiting for approval." : "Nothing here yet."}
                </td>
              </tr>
            )}
            {users.data?.users.map((u) => (
              <tr key={u.id} className={u.emailVerifiedAt ? undefined : "row-flagged"}>
                <td>
                  <span className="wcpss-cell-title">
                    {u.firstName} {u.lastName}
                  </span>
                  <span className="wcpss-cell-sub">{u.role.replace("_", " ")}</span>
                </td>
                <td>{u.email}</td>
                <td>{u.schoolName ?? "—"}</td>
                <td>
                  {u.emailVerifiedAt ? (
                    <span className="wcpss-pill wcpss-pill--filled">Verified</span>
                  ) : (
                    <span className="wcpss-pill wcpss-pill--vacant">Not verified</span>
                  )}
                </td>
                <td className="wcpss-mono">{new Date(u.createdAt).toLocaleDateString()}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  {tab === "pending_approval" && (
                    <>
                      <button
                        className="wcpss-btn wcpss-btn--sm"
                        disabled={!u.emailVerifiedAt || approve.isPending}
                        onClick={() => onApprove(u.id)}
                      >
                        Approve
                      </button>{" "}
                      <button
                        className="wcpss-btn wcpss-btn--sm wcpss-btn--ghost"
                        disabled={reject.isPending}
                        onClick={() => onReject(u.id)}
                      >
                        Reject
                      </button>
                    </>
                  )}
                  {tab !== "pending_approval" && <span className="wcpss-muted">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="wcpss-table-foot">
          <span>Approving grants read/write access to that school’s submissions only.</span>
        </div>
      </div>
    </>
  );
}
