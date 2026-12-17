import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell } from "lucide-react";
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useMarkNotificationUnread,
  useNotifications,
  type NotificationItem
} from "../api/hooks.js";
import { useSharedSubmissionPanel } from "./SharedSubmissionPanel.js";

function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diff = Math.max(0, Date.now() - then);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const notifications = useNotifications();
  const markRead = useMarkNotificationRead();
  const markUnread = useMarkNotificationUnread();
  const markAll = useMarkAllNotificationsRead();
  const sharedPanel = useSharedSubmissionPanel();

  const unread = notifications.data?.unread ?? 0;
  const items = notifications.data?.notifications ?? [];

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function openItem(item: NotificationItem) {
    if (!item.readAt) markRead.mutate(item.id);
    setOpen(false);
    // A shared submission opens the right-side detail panel; the panel has a
    // link to open the full submission. Everything else navigates as before.
    if (item.type === "submission_shared" && item.submissionId !== null && sharedPanel) {
      sharedPanel.open(item.submissionId);
      return;
    }
    if (item.linkPath) navigate(item.linkPath);
  }

  return (
    <div className="notif" ref={rootRef}>
      <button
        className="icon-btn notif__btn"
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={unread > 0 ? `${unread} unread notification${unread === 1 ? "" : "s"}` : "Notifications"}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
        aria-haspopup="true"
      >
        <Bell size={17} aria-hidden="true" />
        {unread > 0 && <span className="notif__badge">{unread > 99 ? "99+" : unread}</span>}
      </button>

      {open && (
        <div className="notif__panel" role="dialog" aria-label="Notifications">
          <div className="notif__head">
            <span className="notif__title">Notifications</span>
            {unread > 0 && (
              <button
                className="notif__markall"
                type="button"
                onClick={() => markAll.mutate()}
                disabled={markAll.isPending}
              >
                Mark all read
              </button>
            )}
          </div>
          <div className="notif__list">
            {notifications.isLoading && <div className="notif__empty">Loading…</div>}
            {!notifications.isLoading && items.length === 0 && (
              <div className="notif__empty">You're all caught up.</div>
            )}
            {items.map((item) => (
              <div key={item.id} className={item.readAt ? "notif__row" : "notif__row is-unread"}>
                <button
                  type="button"
                  className={item.readAt ? "notif__item" : "notif__item is-unread"}
                  onClick={() => openItem(item)}
                >
                  <span className="notif__dot" aria-hidden="true" />
                  <span className="notif__body">
                    <span className="notif__item-title">{item.title}</span>
                    {item.body && <span className="notif__item-text">{item.body}</span>}
                    <span className="notif__time">{relativeTime(item.createdAt)}</span>
                  </span>
                </button>
                {item.readAt && (
                  <button
                    type="button"
                    className="notif__unread"
                    onClick={() => markUnread.mutate(item.id)}
                    disabled={markUnread.isPending}
                    title="Mark as unread"
                    aria-label="Mark as unread"
                  >
                    Mark unread
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="notif__foot">
            <Link to="/notifications" className="notif__viewall" onClick={() => setOpen(false)}>
              View all notifications
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
