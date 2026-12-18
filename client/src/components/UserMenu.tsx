import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, KeyRound, LogOut } from "lucide-react";
import { useAuth } from "../app/AuthContext.js";

/**
 * The signed-in user's name and avatar in the app bar. Clicking it opens a
 * dropdown with Change password and Log out.
 */
export function UserMenu() {
  const { user, logout, viewingAs } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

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

  if (!user) return null;

  const initials = `${user.firstName.charAt(0)}${user.lastName.charAt(0)}`;

  return (
    <div className="user-menu" ref={rootRef}>
      <button
        type="button"
        className="user-menu__trigger"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${user.firstName} ${user.lastName}`}
      >
        <span className="user-menu__name">
          {user.firstName} {user.lastName}
          {user.schoolName ? ` · ${user.schoolName}` : ""}
        </span>
        <span className="avatar" aria-hidden="true">
          {initials}
        </span>
        <ChevronDown size={14} className="user-menu__chevron" aria-hidden="true" />
      </button>

      {open && (
        <div className="user-menu__panel" role="menu" aria-label="Account">
          <div className="user-menu__head">
            <div className="user-menu__head-name">
              {user.firstName} {user.lastName}
            </div>
            <div className="user-menu__head-email">{user.email}</div>
          </div>
          <button
            type="button"
            role="menuitem"
            className="user-menu__item"
            onClick={() => {
              setOpen(false);
              navigate("/change-password");
            }}
          >
            <KeyRound size={15} aria-hidden="true" />
            Change password
            {viewingAs && <span className="user-menu__hint">Stop viewing as first</span>}
          </button>
          <button
            type="button"
            role="menuitem"
            className="user-menu__item user-menu__item--danger"
            onClick={() => {
              setOpen(false);
              void logout();
            }}
          >
            <LogOut size={15} aria-hidden="true" />
            Log out
          </button>
        </div>
      )}
    </div>
  );
}
