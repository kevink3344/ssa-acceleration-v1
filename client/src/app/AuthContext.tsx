import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { apiRequest, ApiError } from "../api/client.js";

export type Role = "ssa_admin" | "ssa_staff" | "school_staff";
export type UserStatus = "pending_email" | "pending_approval" | "active" | "rejected" | "disabled";

export interface CurrentUser {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  schoolId: number | null;
  schoolName: string | null;
  status: UserStatus;
}

interface AuthState {
  user: CurrentUser | null;
  loading: boolean;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<CurrentUser>;
  logout: () => Promise<void>;
  isAdmin: boolean;
  isStaff: boolean;
  /** True while an admin is viewing the app as another user. */
  viewingAs: boolean;
  /** The admin's own account while viewing as someone else, else null. */
  originalUser: CurrentUser | null;
  viewAs: (userId: number) => Promise<CurrentUser>;
  stopViewingAs: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

const TOKEN_KEY = "ssa.accessToken";
const VIEW_AS_KEY = "ssa.viewAs";
const ORIGINAL_TOKEN_KEY = "ssa.originalAccessToken";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [originalUser, setOriginalUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);
  const tokenRef = useRef<string | null>(sessionStorage.getItem(TOKEN_KEY));

  const applySession = useCallback((token: string, nextUser: CurrentUser, keepOriginal?: CurrentUser) => {
    if (keepOriginal) {
      // Stash the admin's own token so "Stop viewing as" can restore it.
      const currentToken = tokenRef.current;
      if (currentToken) sessionStorage.setItem(ORIGINAL_TOKEN_KEY, currentToken);
      setOriginalUser(keepOriginal);
      sessionStorage.setItem(VIEW_AS_KEY, "1");
    } else {
      setOriginalUser(null);
      sessionStorage.removeItem(VIEW_AS_KEY);
      sessionStorage.removeItem(ORIGINAL_TOKEN_KEY);
    }
    tokenRef.current = token;
    sessionStorage.setItem(TOKEN_KEY, token);
    setUser(nextUser);
  }, []);

  const clearSession = useCallback(() => {
    tokenRef.current = null;
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(VIEW_AS_KEY);
    sessionStorage.removeItem(ORIGINAL_TOKEN_KEY);
    setUser(null);
    setOriginalUser(null);
  }, []);

  // On first load, try the refresh cookie before falling back to signed-out.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiRequest<{ accessToken: string; user: CurrentUser }>("/api/auth/refresh", {
          method: "POST"
        });
        if (!cancelled) applySession(res.accessToken, res.user);
      } catch {
        if (!cancelled) clearSession();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applySession, clearSession]);

  const login = useCallback(
    async (email: string, password: string, rememberMe?: boolean) => {
      const res = await apiRequest<{ accessToken: string; user: CurrentUser }>("/api/auth/login", {
        method: "POST",
        body: { email, password, rememberMe: Boolean(rememberMe) }
      });
      applySession(res.accessToken, res.user);
      return res.user;
    },
    [applySession]
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest("/api/auth/logout", { method: "POST", token: tokenRef.current });
    } catch {
      // Clearing the client session matters more than the server call.
    }
    clearSession();
  }, [clearSession]);

  const viewAs = useCallback(
    async (userId: number) => {
      const res = await apiRequest<{ accessToken: string; user: CurrentUser }>("/api/auth/view-as", {
        method: "POST",
        body: { userId },
        token: tokenRef.current
      });
      applySession(res.accessToken, res.user, user ?? undefined);
      return res.user;
    },
    [applySession, user]
  );

  const stopViewingAs = useCallback(() => {
    if (!originalUser) return;
    // Mint a fresh admin token by signing in again is not possible without the
    // password; the original token is kept in sessionStorage so we can restore it.
    const originalToken = sessionStorage.getItem(ORIGINAL_TOKEN_KEY);
    if (originalToken) {
      tokenRef.current = originalToken;
      sessionStorage.setItem(TOKEN_KEY, originalToken);
      sessionStorage.removeItem(ORIGINAL_TOKEN_KEY);
      sessionStorage.removeItem(VIEW_AS_KEY);
      setUser(originalUser);
      setOriginalUser(null);
    }
  }, [originalUser]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      login,
      logout,
      isAdmin: user?.role === "ssa_admin",
      isStaff: user?.role === "ssa_admin" || user?.role === "ssa_staff",
      viewingAs: originalUser !== null,
      originalUser,
      viewAs,
      stopViewingAs
    }),
    [user, loading, login, logout, originalUser, viewAs, stopViewingAs]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

export function getAccessToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}
