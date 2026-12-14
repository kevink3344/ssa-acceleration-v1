import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "./client.js";
import { getAccessToken, type CurrentUser, type Role } from "../app/AuthContext.js";

export interface School {
  id: number;
  name: string;
  shortName: string | null;
  gradeSpan: string | null;
  calendar: string | null;
  isTrack4: boolean;
}

export function useSchools() {
  return useQuery({
    queryKey: ["schools"],
    queryFn: ({ signal }) => apiRequest<{ schools: School[] }>("/api/schools", { signal }),
    staleTime: 10 * 60 * 1000
  });
}

export interface WindowInfo {
  id: number;
  schoolYear: string;
  label: string;
  standardOpens: string;
  standardCloses: string;
  track4Opens: string;
  track4Closes: string;
  isActive: boolean;
  status: "open" | "upcoming" | "closed";
  notes: string | null;
  updatedAt: string;
}

export function useWindows(enabled = true) {
  return useQuery({
    queryKey: ["windows"],
    queryFn: ({ signal }) =>
      apiRequest<{ windows: WindowInfo[]; active: WindowInfo | null; current: WindowInfo | null }>("/api/windows", {
        signal,
        token: getAccessToken()
      }),
    enabled
  });
}

export interface UserRecord {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  schoolId: number | null;
  schoolName: string | null;
  status: "pending_email" | "pending_approval" | "active" | "rejected" | "disabled";
  emailVerifiedAt: string | null;
  approvedAt: string | null;
  createdAt: string;
}

export function useUsers(status?: string) {
  return useQuery({
    queryKey: ["users", status ?? "all"],
    queryFn: ({ signal }) =>
      apiRequest<{ users: UserRecord[]; total: number }>(
        `/api/users${status ? `?status=${encodeURIComponent(status)}` : ""}`,
        { signal, token: getAccessToken() }
      )
  });
}

export function useApproveUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      apiRequest(`/api/users/${id}/approve`, { method: "POST", body: {}, token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] })
  });
}

export function useRejectUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: number; reason?: string }) =>
      apiRequest(`/api/users/${id}/reject`, { method: "POST", body: { reason }, token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] })
  });
}

export function useRegister() {
  return useMutation({
    mutationFn: (input: {
      firstName: string;
      lastName: string;
      email: string;
      schoolId: number;
      password: string;
    }) =>
      apiRequest<{ message: string; verificationUrl?: string }>("/api/auth/register", {
        method: "POST",
        body: input
      })
  });
}

export function useVerifyEmail() {
  return useMutation({
    mutationFn: (token: string) =>
      apiRequest<{ message: string }>("/api/auth/verify-email", { method: "POST", body: { token } })
  });
}

export function useForgotPassword() {
  return useMutation({
    mutationFn: (email: string) =>
      apiRequest<{ message: string; resetUrl?: string }>("/api/auth/forgot-password", {
        method: "POST",
        body: { email }
      })
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: (input: { token: string; password: string }) =>
      apiRequest<{ message: string }>("/api/auth/reset-password", { method: "POST", body: input })
  });
}

export interface SettingsInfo {
  studentIdWebhookUrl: string;
  studentIdTimeoutMs: number;
  studentIdSamplePayload: string;
  studentIdAuthHeader: string;
  studentIdAuthValueSet: boolean;
  validationEnabled: boolean;
  updatedAt: string | null;
}

export function useSettings() {
  return useQuery({
    queryKey: ["settings"],
    queryFn: ({ signal }) =>
      apiRequest<{ settings: SettingsInfo }>("/api/settings", { signal, token: getAccessToken() })
  });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<SettingsInfo> & { studentIdAuthValue?: string }) =>
      apiRequest<{ settings: SettingsInfo }>("/api/settings", {
        method: "PUT",
        body,
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["settings"] })
  });
}

export function useTestStudentId() {
  return useMutation({
    mutationFn: () =>
      apiRequest<{ ok: boolean; status: number; latencyMs: number; request?: unknown; response?: unknown; error?: string }>(
        "/api/settings/student-id/test",
        { method: "POST", body: {}, token: getAccessToken() }
      )
  });
}

// ---------------------------------------------------------------------------
// Student ID webhooks (test + production endpoints, each with an active toggle)
// ---------------------------------------------------------------------------

export interface StudentIdWebhook {
  id: number;
  name: string;
  url: string;
  timeoutMs: number;
  authHeader: string;
  authValueSet: boolean;
  isActive: boolean;
  sortOrder: number;
  lastCheckedAt: string | null;
  lastCheckOk: boolean | null;
  lastCheckStatus: number | null;
  lastCheckMs: number | null;
  updatedAt: string;
}

export interface WebhookInput {
  name: string;
  url: string;
  timeoutMs: number;
  authHeader?: string;
  authValue?: string;
  isActive?: boolean;
}

export function useStudentIdWebhooks() {
  return useQuery({
    queryKey: ["student-id-webhooks"],
    queryFn: ({ signal }) =>
      apiRequest<{ webhooks: StudentIdWebhook[]; activeCount: number }>("/api/settings/student-id-webhooks", {
        signal,
        token: getAccessToken()
      })
  });
}

export function useCreateWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: WebhookInput) =>
      apiRequest<{ webhook: StudentIdWebhook }>("/api/settings/student-id-webhooks", {
        method: "POST",
        body,
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["student-id-webhooks"] })
  });
}

export function useUpdateWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: Partial<WebhookInput> }) =>
      apiRequest<{ webhook: StudentIdWebhook }>(`/api/settings/student-id-webhooks/${id}`, {
        method: "PATCH",
        body,
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["student-id-webhooks"] })
  });
}

export function useDeleteWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      apiRequest(`/api/settings/student-id-webhooks/${id}`, { method: "DELETE", token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["student-id-webhooks"] })
  });
}

export interface WebhookCheckResult {
  webhookId: number;
  webhookName: string;
  status: "verified" | "invalid" | "error";
  canvasId: string | null;
  latencyMs: number;
  error: string | null;
}

export function useTestWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      apiRequest<{ webhook: StudentIdWebhook; result: WebhookCheckResult; request: unknown }>(
        `/api/settings/student-id-webhooks/${id}/test`,
        { method: "POST", body: {}, token: getAccessToken() }
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["student-id-webhooks"] })
  });
}

export function useTestAllWebhooks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest<{ results: Array<WebhookCheckResult & { name: string }>; activeCount: number }>(
        "/api/settings/student-id-webhooks/test-all",
        { method: "POST", body: {}, token: getAccessToken() }
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["student-id-webhooks"] })
  });
}

export function useCreateWindow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      schoolYear: string;
      standardOpens: string;
      standardCloses: string;
      track4Opens: string;
      track4Closes: string;
      notes?: string;
    }) =>
      apiRequest("/api/windows", { method: "POST", body, token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["windows"] })
  });
}

export function useUpdateWindow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: Record<string, string | null> }) =>
      apiRequest(`/api/windows/${id}`, { method: "PATCH", body, token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["windows"] })
  });
}

export function useActivateWindow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      apiRequest(`/api/windows/${id}/activate`, { method: "POST", body: {}, token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["windows"] })
  });
}

export type { CurrentUser };
