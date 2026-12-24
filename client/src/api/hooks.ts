import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiRequest } from "./client.js";
import { getAccessToken, type CurrentUser, type Role } from "../app/AuthContext.js";

export interface School {
  id: number;
  name: string;
  shortName: string | null;
  schoolCode: string | null;
  stateCode: string | null;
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

export interface WindowRangeInfo {
  id: number;
  name: string;
  calendarTypes: string[];
  opensAt: string;
  closesAt: string;
  isActive: boolean;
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
  ranges: WindowRangeInfo[];
}

/** Known calendar types offered in the window range picker. */
export const CALENDAR_TYPE_OPTIONS = [
  "Traditional",
  "Modified",
  "Early College",
  "Year Round",
  "Track 1",
  "Track 2",
  "Track 3",
  "Track 4",
  "Leadership"
] as const;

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

export interface UserQuery {
  status?: string;
  q?: string;
  page?: number;
  limit?: number;
}

export function usersQueryKey(query: UserQuery) {
  return ["users", query.status ?? "all", query.q ?? "", query.page ?? 1, query.limit ?? 25] as const;
}

export function useUsers(query: UserQuery = {}) {
  const params = new URLSearchParams();
  if (query.status) params.set("status", query.status);
  if (query.q) params.set("q", query.q);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const qs = params.toString();

  return useQuery({
    queryKey: usersQueryKey(query),
    queryFn: ({ signal }) =>
      apiRequest<{ users: UserRecord[]; total: number; page: number; limit: number }>(
        `/api/users${qs ? `?${qs}` : ""}`,
        { signal, token: getAccessToken() }
      ),
    placeholderData: (prev) => prev
  });
}

export interface UserUpdate {
  role?: Role;
  schoolId?: number | null;
  status?: "active" | "disabled";
  firstName?: string;
  lastName?: string;
}

export function useApproveUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, role, schoolId }: { id: number; role?: Role; schoolId?: number | null }) =>
      apiRequest(`/api/users/${id}/approve`, {
        method: "POST",
        body: { role, schoolId },
        token: getAccessToken()
      }),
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

export interface CreateUserInput {
  firstName: string;
  lastName: string;
  email: string;
  role: Role;
  schoolId: number | null;
  password: string;
}

export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateUserInput) =>
      apiRequest<{ user: UserRecord }>("/api/users", { method: "POST", body, token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] })
  });
}

export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: UserUpdate }) =>
      apiRequest(`/api/users/${id}`, { method: "PATCH", body, token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] })
  });
}

export function useResetUserPassword() {
  return useMutation({
    mutationFn: ({ id, password }: { id: number; password: string }) =>
      apiRequest<{ message: string }>(`/api/users/${id}/reset-password`, {
        method: "POST",
        body: { password },
        token: getAccessToken()
      })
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

export function useChangePassword() {
  return useMutation({
    mutationFn: (input: { currentPassword: string; newPassword: string }) =>
      apiRequest<{ message: string }>("/api/auth/change-password", {
        method: "POST",
        body: input,
        token: getAccessToken()
      })
  });
}

export interface SettingsInfo {
  studentIdWebhookUrl: string;
  studentIdTimeoutMs: number;
  studentIdSamplePayload: string;
  studentIdAuthHeader: string;
  studentIdAuthValueSet: boolean;
  validationEnabled: boolean;
  autoApproveRegistrations: boolean;
  autoApproveUntil: string | null;
  autoApproveActive: boolean;
  /** Optional sidebar menu items, toggled under Settings → Navigation. */
  showSchoolMatching: boolean;
  showBuildPlan: boolean;
  /** While on, new manual submissions are marked as test records. */
  testMode: boolean;
  updatedAt: string | null;
}

export interface NavigationSettings {
  showSchoolMatching: boolean;
  showBuildPlan: boolean;
}

/** Public: which optional sidebar menu items are switched on. */
export function useNavigationSettings() {
  return useQuery({
    queryKey: ["settings", "navigation"],
    queryFn: ({ signal }) => apiGet<{ navigation: NavigationSettings }>("/api/settings/navigation", signal),
    staleTime: 60_000
  });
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
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["settings"] });
    }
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

export type WebhookEventOrigin = "form" | "api" | "test" | "replay" | "unknown";

export interface WebhookEvent {
  id: number;
  source: string;
  origin: WebhookEventOrigin;
  receivedAt: string;
  remoteIp: string | null;
  userAgent: string | null;
  authResult: string;
  status: "succeeded" | "failed";
  httpStatus: number;
  errorCode: string | null;
  error: string | null;
  formId: number | null;
  submissionId: number | null;
  publicId: string | null;
  payloadBytes: number | null;
  payloadHash: string | null;
  replayOf: number | null;
  replayedBy: number | null;
  payloadRaw?: string | null;
}

export interface WebhookEventQuery {
  status?: "succeeded" | "failed" | "";
  formId?: number | "";
  limit?: number;
  offset?: number;
}

export function useWebhookEvents(query: WebhookEventQuery = {}) {
  return useQuery({
    queryKey: ["webhook-events", query],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams();
      if (query.status) params.set("status", query.status);
      if (query.formId) params.set("form_id", String(query.formId));
      if (query.limit) params.set("limit", String(query.limit));
      if (query.offset) params.set("offset", String(query.offset));
      const qs = params.toString();
      return apiRequest<{ events: WebhookEvent[]; total: number }>(`/api/webhook/events${qs ? `?${qs}` : ""}`, {
        signal,
        token: getAccessToken()
      });
    }
  });
}

export function useWebhookEvent(id: number | null) {
  return useQuery({
    queryKey: ["webhook-event", id],
    enabled: id !== null,
    queryFn: ({ signal }) =>
      apiRequest<{ event: WebhookEvent }>(`/api/webhook/events/${id}`, { signal, token: getAccessToken() })
  });
}

export function useReplayWebhookEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      apiRequest<{ event: WebhookEvent }>(`/api/webhook/events/${id}/replay`, {
        method: "POST",
        body: {},
        token: getAccessToken()
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["webhook-events"] });
      qc.invalidateQueries({ queryKey: ["webhook-event"] });
    }
  });
}

export function useReplayFailedWebhooks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (eventIds: number[]) =>
      apiRequest<{ attempted: number; succeeded: number; failed: number }>("/api/webhook/events/replay", {
        method: "POST",
        body: { event_ids: eventIds },
        token: getAccessToken()
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["webhook-events"] });
      qc.invalidateQueries({ queryKey: ["webhook-event"] });
    }
  });
}

export interface AuditEntry {
  id: number;
  actorUserId: number | null;
  actorLabel: string;
  action: string;
  entityType: string;
  entityId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
}

export interface AuditQuery {
  action?: string;
  entityType?: string;
  q?: string;
  page?: number;
  limit?: number;
}

export function useAudit(query: AuditQuery = {}) {
  const params = new URLSearchParams();
  if (query.action) params.set("action", query.action);
  if (query.entityType) params.set("entityType", query.entityType);
  if (query.q) params.set("q", query.q);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const qs = params.toString();
  return useQuery({
    queryKey: ["audit", query],
    queryFn: ({ signal }) =>
      apiRequest<{ entries: AuditEntry[]; total: number; page: number; limit: number }>(
        `/api/audit${qs ? `?${qs}` : ""}`,
        { signal, token: getAccessToken() }
      ),
    placeholderData: (prev) => prev
  });
}

export interface NotificationItem {
  id: number;
  type: string;
  title: string;
  body: string | null;
  linkPath: string | null;
  submissionId: number | null;
  readAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  /** Only present on the "Sent" filter: who the share went to. */
  recipients?: string[];
  studentName?: string | null;
  publicId?: string | null;
  note?: string | null;
}

export type NotificationFilter = "all" | "unread" | "read" | "archived" | "sent";

export function useNotifications(enabled = true) {
  return useQuery({
    queryKey: ["notifications", "bell"],
    queryFn: ({ signal }) =>
      apiRequest<{ notifications: NotificationItem[]; unread: number; total: number }>(
        "/api/notifications?filter=all&limit=30",
        { signal, token: getAccessToken() }
      ),
    enabled,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true
  });
}

export function useNotificationList(filter: NotificationFilter, limit = 100) {
  return useQuery({
    queryKey: ["notifications", "list", filter, limit],
    queryFn: ({ signal }) =>
      apiRequest<{ notifications: NotificationItem[]; unread: number; total: number }>(
        `/api/notifications?filter=${filter}&limit=${limit}`,
        { signal, token: getAccessToken() }
      ),
    placeholderData: (prev) => prev
  });
}

export function useArchiveNotification() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, archived }: { id: number; archived: boolean }) =>
      apiRequest<{ ok: boolean }>(`/api/notifications/${id}/archive`, {
        method: "POST",
        body: { archived },
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] })
  });
}

export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      apiRequest<{ ok: boolean }>(`/api/notifications/${id}/read`, {
        method: "POST",
        body: {},
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] })
  });
}

export function useMarkNotificationUnread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      apiRequest<{ ok: boolean }>(`/api/notifications/${id}/unread`, {
        method: "POST",
        body: {},
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] })
  });
}

export function useMarkAllNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest<{ ok: boolean }>("/api/notifications/read-all", {
        method: "POST",
        body: {},
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] })
  });
}

export async function downloadFile(path: string, filename: string): Promise<void> {
  const response = await fetch(path, { headers: { Authorization: `Bearer ${getAccessToken() ?? ""}` } });
  if (!response.ok) throw new Error(`Download failed (${response.status})`);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export interface ReportSummary {
  total: number;
  qualified: number;
  notQualified: number;
  awaiting: number;
  flagged: number;
  reviewed: number;
  duplicates: number;
  schools: number;
  /** True when the report is limited to the caller's own school (school staff). */
  mine?: boolean;
}

export interface ReportWeek {
  weekStart: string;
  math: number;
  ela: number;
}

export interface ReportSchool {
  schoolId: number;
  schoolName: string;
  total: number;
}

export interface ReportFilters {
  schoolYear?: string;
  calendarType?: string;
  /** SSA staff only: narrow the report to one school. Ignored for school staff. */
  schoolId?: number;
}

function reportQuery(filters: ReportFilters): string {
  const params = new URLSearchParams();
  if (filters.schoolYear) params.set("schoolYear", filters.schoolYear);
  if (filters.calendarType) params.set("calendarType", filters.calendarType);
  if (filters.schoolId) params.set("schoolId", String(filters.schoolId));
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function useReportSummary(filters: ReportFilters = {}) {
  return useQuery({
    queryKey: ["reports", "summary", filters],
    queryFn: ({ signal }) =>
      apiRequest<ReportSummary>(`/api/reports/summary${reportQuery(filters)}`, { signal, token: getAccessToken() })
  });
}

export interface ReportCalendar {
  calendarType: string;
  total: number;
}

export function useReportByCalendar(filters: ReportFilters = {}) {
  return useQuery({
    queryKey: ["reports", "by-calendar", filters],
    queryFn: ({ signal }) =>
      apiRequest<{ calendars: ReportCalendar[] }>(`/api/reports/by-calendar${reportQuery(filters)}`, {
        signal,
        token: getAccessToken()
      })
  });
}

export function useReportByWeek(filters: ReportFilters = {}) {
  return useQuery({
    queryKey: ["reports", "by-week", filters],
    queryFn: ({ signal }) =>
      apiRequest<{ weeks: ReportWeek[] }>(`/api/reports/by-week${reportQuery(filters)}`, {
        signal,
        token: getAccessToken()
      })
  });
}

export function useReportBySchool(filters: ReportFilters = {}, limit = 10, enabled = true) {
  return useQuery({
    queryKey: ["reports", "by-school", filters, limit],
    queryFn: ({ signal }) => {
      const base = reportQuery(filters);
      const sep = base ? "&" : "?";
      return apiRequest<{ schools: ReportSchool[] }>(`/api/reports/by-school${base}${sep}limit=${limit}`, {
        signal,
        token: getAccessToken()
      });
    },
    enabled
  });
}

export interface TestGoogleWebhookResult {
  event_id: number | null;
  name: string;
  form_key: string;
  public_id: string | null;
  submission_id: number | null;
  message: string;
}

export function useTestGoogleWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; form_key?: string; student_id?: string; school_id?: number }) =>
      apiRequest<TestGoogleWebhookResult>("/api/webhook/google/test", {
        method: "POST",
        body,
        token: getAccessToken()
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["webhook-events"] });
      qc.invalidateQueries({ queryKey: ["submissions"] });
    }
  });
}

export interface GoogleFormWebhook {
  id: number;
  name: string;
  baseUrl: string | null;
  formKey: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GoogleFormWebhookInput {
  name: string;
  baseUrl: string | null;
  formKey: string;
  isActive?: boolean;
}

export function useGoogleFormWebhooks() {
  return useQuery({
    queryKey: ["google-form-webhooks"],
    queryFn: ({ signal }) =>
      apiRequest<{ webhooks: GoogleFormWebhook[] }>("/api/google-form-webhooks", {
        signal,
        token: getAccessToken()
      })
  });
}

export function useCreateGoogleFormWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: GoogleFormWebhookInput) =>
      apiRequest<{ webhook: GoogleFormWebhook }>("/api/google-form-webhooks", {
        method: "POST",
        body,
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["google-form-webhooks"] })
  });
}

export function useUpdateGoogleFormWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      body
    }: {
      id: number;
      body: { name?: string; baseUrl?: string | null; isActive?: boolean };
    }) =>
      apiRequest<{ webhook: GoogleFormWebhook }>(`/api/google-form-webhooks/${id}`, {
        method: "PATCH",
        body,
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["google-form-webhooks"] })
  });
}

export function useDeleteGoogleFormWebhook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      apiRequest<void>(`/api/google-form-webhooks/${id}`, { method: "DELETE", token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["google-form-webhooks"] })
  });
}

export interface SchoolMatchReview {
  id: number;
  rawValue: string;
  normalized: string;
  suggestedSchoolId: number | null;
  suggestedSchoolName: string | null;
  confidence: number;
  submissionId: number | null;
  status: "pending" | "resolved" | "ignored";
  createdAt: string;
}

export interface SchoolAlias {
  id: number;
  alias: string;
  source: string;
  schoolId: number;
  schoolName: string;
  createdAt: string;
}

export function useSchoolMatchReviews(status: "pending" | "resolved" | "ignored" = "pending") {
  return useQuery({
    queryKey: ["school-match-reviews", status],
    queryFn: ({ signal }) =>
      apiRequest<{ reviews: SchoolMatchReview[] }>(`/api/school-match/reviews?status=${status}`, {
        signal,
        token: getAccessToken()
      })
  });
}

export function useResolveSchoolMatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, schoolId, saveAlias }: { id: number; schoolId: number; saveAlias?: boolean }) =>
      apiRequest<{ message: string; school: string; repointed: number }>(`/api/school-match/reviews/${id}/resolve`, {
        method: "POST",
        body: { schoolId, saveAlias: saveAlias !== false, repoint: true },
        token: getAccessToken()
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["school-match-reviews"] });
      qc.invalidateQueries({ queryKey: ["school-aliases"] });
      qc.invalidateQueries({ queryKey: ["submissions"] });
    }
  });
}

export function useIgnoreSchoolMatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      apiRequest<{ message: string }>(`/api/school-match/reviews/${id}/ignore`, {
        method: "POST",
        body: {},
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["school-match-reviews"] })
  });
}

export function useSchoolAliases() {
  return useQuery({
    queryKey: ["school-aliases"],
    queryFn: ({ signal }) =>
      apiRequest<{ aliases: SchoolAlias[] }>("/api/school-match/aliases", { signal, token: getAccessToken() })
  });
}

export function usePreviewSchoolMatch() {
  return useMutation({
    mutationFn: (name: string) =>
      apiRequest<{
        schoolId: number | null;
        schoolName: string | null;
        method: string;
        confidence: number;
        accepted: boolean;
        needsReview: boolean;
      }>("/api/school-match/preview", { method: "POST", body: { name }, token: getAccessToken() })
  });
}

export function useRequeueUnresolved() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest<{ queued: number }>("/api/school-match/requeue-unresolved", {
        method: "POST",
        body: {},
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["school-match-reviews"] })
  });
}

export interface WindowRangeInput {
  name: string;
  calendarTypes: string[];
  opensAt: string;
  closesAt: string;
}

export function useCreateWindow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { schoolYear: string; notes?: string; ranges: WindowRangeInput[] }) =>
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

export function useAddWindowRange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ windowId, body }: { windowId: number; body: WindowRangeInput }) =>
      apiRequest(`/api/windows/${windowId}/ranges`, { method: "POST", body, token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["windows"] })
  });
}

export function useUpdateWindowRange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      rangeId,
      body
    }: {
      rangeId: number;
      body: Partial<WindowRangeInput> & { isActive?: boolean };
    }) =>
      apiRequest(`/api/windows/ranges/${rangeId}`, { method: "PATCH", body, token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["windows"] })
  });
}

export function useDeleteWindowRange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rangeId: number) =>
      apiRequest(`/api/windows/ranges/${rangeId}`, { method: "DELETE", token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["windows"] })
  });
}

export interface ExceptionWindowInfo {
  id: number;
  name: string;
  schoolYear: string;
  opensAt: string;
  closesAt: string;
  isActive: boolean;
  status: "open" | "upcoming" | "closed";
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export function useExceptionWindows(schoolYear?: string) {
  return useQuery({
    queryKey: ["exception-windows", schoolYear ?? "all"],
    queryFn: ({ signal }) =>
      apiRequest<{ exceptions: ExceptionWindowInfo[] }>(
        `/api/windows/exceptions${schoolYear ? `?schoolYear=${encodeURIComponent(schoolYear)}` : ""}`,
        { signal, token: getAccessToken() }
      )
  });
}

export function useCreateExceptionWindow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; schoolYear: string; opensAt: string; closesAt: string; notes?: string }) =>
      apiRequest("/api/windows/exceptions", { method: "POST", body, token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["exception-windows"] })
  });
}

export function useUpdateExceptionWindow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: Record<string, string | boolean | null> }) =>
      apiRequest(`/api/windows/exceptions/${id}`, { method: "PATCH", body, token: getAccessToken() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["exception-windows"] })
  });
}

export type { CurrentUser };
