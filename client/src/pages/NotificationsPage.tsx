import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Archive, ArchiveRestore, CheckCheck, Mail, MailOpen } from "lucide-react";
import {
  useArchiveNotification,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useMarkNotificationUnread,
  useNotificationList,
  type NotificationFilter,
  type NotificationItem
} from "../api/hooks.js";
import { useSharedSubmissionPanel } from "../components/SharedSubmissionPanel.js";

const TABS: Array<{ value: NotificationFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "unread", label: "Unread" },
  { value: "read", label: "Read" },
  { value: "archived", label: "Archived" },
  { value: "sent", label: "Sent" }
];

function formatWhen(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function NotificationsPage() {
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const navigate = useNavigate();
  const list = useNotificationList(filter);
  const markRead = useMarkNotificationRead();
  const markUnread = useMarkNotificationUnread();
  const markAll = useMarkAllNotificationsRead();
  const archive = useArchiveNotification();
  const sharedPanel = useSharedSubmissionPanel();

  const items = list.data?.notifications ?? [];
  const unread = list.data?.unread ?? 0;

  function openItem(item: NotificationItem) {
    if (!item.readAt) markRead.mutate(item.id);
    // A shared submission opens the right-side detail panel; the panel has a
    // link to open the full submission. Everything else navigates as before.
    if (item.type === "submission_shared" && item.submissionId !== null && sharedPanel) {
      sharedPanel.open(item.submissionId);
      return;
    }
    if (item.linkPath) navigate(item.linkPath);
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Notifications</h1>
          <div className="lede">
            Updates about submissions, Student ID checks, reviews, and approvals.
            {unread > 0 ? ` ${unread} unread.` : ""}
          </div>
        </div>
        <div className="spacer" style={{ flex: 1 }} />
        {filter !== "sent" && (
          <button
            className="wcpss-btn wcpss-btn--ghost"
            type="button"
            onClick={() => markAll.mutate()}
            disabled={unread === 0 || markAll.isPending}
          >
            <CheckCheck size={14} aria-hidden="true" /> Mark all read
          </button>
        )}
      </div>

      <div className="drawer-tabs" role="tablist" aria-label="Notification filters" style={{ marginBottom: 12 }}>
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={filter === t.value}
            className={filter === t.value ? "drawer-tab is-active" : "drawer-tab"}
            onClick={() => setFilter(t.value)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="wcpss-table-wrap">
        <table className="wcpss-table">
          <caption>
            {filter === "sent"
              ? `Sent · ${items.length} shared submission${items.length === 1 ? "" : "s"}`
              : `${TABS.find((t) => t.value === filter)?.label} · ${items.length} notification${items.length === 1 ? "" : "s"}`}
          </caption>
          <thead>
            <tr>
              <th>When</th>
              <th>{filter === "sent" ? "Shared submission" : "Notification"}</th>
              {filter !== "sent" && <th>Status</th>}
              {filter !== "sent" && <th style={{ textAlign: "right" }}>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={filter === "sent" ? 2 : 4} className="wcpss-table-empty">
                  {filter === "sent" ? "Loading sent shares…" : "Loading notifications…"}
                </td>
              </tr>
            )}
            {!list.isLoading && items.length === 0 && (
              <tr>
                <td colSpan={filter === "sent" ? 2 : 4} className="wcpss-table-empty">
                  {filter === "sent" ? "You haven't shared any submissions yet." : "No notifications here."}
                </td>
              </tr>
            )}
            {filter === "sent"
              ? items.map((item) => (
                  <tr key={item.id}>
                    <td className="wcpss-mono" style={{ whiteSpace: "nowrap" }}>
                      {formatWhen(item.createdAt)}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="notif-link"
                        onClick={() => openItem(item)}
                        disabled={!item.linkPath}
                        title={item.linkPath ? "Open" : undefined}
                      >
                        <span className="wcpss-cell-title">{item.title}</span>
                        <span className="wcpss-cell-sub">
                          {item.studentName ? `${item.studentName} · ` : ""}
                          To: {(item.recipients ?? []).join(", ")}
                        </span>
                        {item.note && <span className="wcpss-cell-sub">Note: {item.note}</span>}
                      </button>
                    </td>
                  </tr>
                ))
              : items.map((item) => (
              <tr key={item.id} className={item.readAt ? undefined : "row-unread"}>
                <td className="wcpss-mono" style={{ whiteSpace: "nowrap" }}>
                  {formatWhen(item.createdAt)}
                </td>
                <td>
                  <button
                    type="button"
                    className="notif-link"
                    onClick={() => openItem(item)}
                    disabled={!item.linkPath}
                    title={item.linkPath ? "Open" : undefined}
                  >
                    <span className="wcpss-cell-title">{item.title}</span>
                    {item.body && <span className="wcpss-cell-sub">{item.body}</span>}
                  </button>
                </td>
                <td>
                  {item.archivedAt ? (
                    <span className="wcpss-pill wcpss-pill--neutral">Archived</span>
                  ) : item.readAt ? (
                    <span className="wcpss-pill wcpss-pill--neutral">Read</span>
                  ) : (
                    <span className="wcpss-pill wcpss-pill--accent">Unread</span>
                  )}
                </td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <div className="notif-actions">
                  {!item.readAt && !item.archivedAt && (
                    <button
                      type="button"
                      className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                      onClick={() => markRead.mutate(item.id)}
                      disabled={markRead.isPending}
                      title="Mark as read"
                    >
                      <MailOpen size={13} aria-hidden="true" /> Mark read
                    </button>
                  )}
                  {item.readAt && !item.archivedAt && (
                    <button
                      type="button"
                      className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                      onClick={() => markUnread.mutate(item.id)}
                      disabled={markUnread.isPending}
                      title="Mark as unread"
                    >
                      <Mail size={13} aria-hidden="true" /> Mark unread
                    </button>
                  )}
                  {item.archivedAt ? (
                    <button
                      type="button"
                      className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                      onClick={() => archive.mutate({ id: item.id, archived: false })}
                      disabled={archive.isPending}
                      title="Restore from archive"
                    >
                      <ArchiveRestore size={13} aria-hidden="true" /> Restore
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                      onClick={() => archive.mutate({ id: item.id, archived: true })}
                      disabled={archive.isPending}
                      title="Archive"
                    >
                      <Archive size={13} aria-hidden="true" /> Archive
                    </button>
                  )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
