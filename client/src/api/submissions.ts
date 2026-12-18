import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "./client.js";
import { getAccessToken } from "../app/AuthContext.js";
import type { School } from "./hooks.js";

export interface Submission {
  id: number;
  publicId: string;
  schoolId: number | null;
  schoolName: string | null;
  schoolNameRaw: string;
  schoolMatchMethod: string;
  schoolMatchConfidence: number | null;
  schoolYear: string;
  calendarType: string;
  calendarGroup: "standard" | "track4";
  schoolLevel: string | null;
  studentFirstName: string;
  studentLastName: string;
  studentGradeLevel: string | null;
  studentId: string;
  studentCanvasId: string | null;
  studentIdVerified: "verified" | "invalid" | "unverified" | "error" | "assumed";
  studentIdCheckedAt: string | null;
  studentIdCheckError: string | null;
  parentName: string;
  email: string;
  requestArea: "Math" | "ELA";
  homeroomTeacher: string | null;
  isDuplicate: boolean;
  duplicateOfId: number | null;
  windowStatus: "within" | "outside";
  receivedAt: string;
  source: "google_form" | "manual";
  score: number | null;
  scoreNote: string | null;
  qualified: "yes" | "no" | null;
  qualifiedAt: string | null;
  parentPermission: "yes" | "no" | null;
  ssaFolder: "yes" | "no" | null;
  currentPlacement: string | null;
  additionalInformation: string | null;
  reviewedAt: string | null;
  reviewedByUserId: number | null;
  reviewedByName: string | null;
  rowVersion: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShareRecipient {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  role: "ssa_admin" | "ssa_staff" | "school_staff";
  schoolId: number | null;
  schoolName: string | null;
}

/** Staff the caller is allowed to share a submission with. */
export function useShareRecipients(enabled = true) {
  return useQuery({
    queryKey: ["submissions", "share-recipients"],
    queryFn: ({ signal }) =>
      apiRequest<{ users: ShareRecipient[] }>("/api/submissions/share-recipients", {
        signal,
        token: getAccessToken()
      }),
    enabled
  });
}

export function useShareSubmission() {
  return useMutation({
    mutationFn: ({ id, recipientIds, note }: { id: number; recipientIds: number[]; note?: string }) =>
      apiRequest<{ shared: number }>(`/api/submissions/${id}/share`, {
        method: "POST",
        body: { recipientIds, note: note?.trim() || undefined },
        token: getAccessToken()
      })
  });
}

export interface SubmissionComment {
  id: number;
  userId: number | null;
  author: string;
  body: string;
  eventType: "comment" | "record_added" | "student_id_checked" | "record_edited";
  createdAt: string;
}

export interface SubmissionFilters {
  schoolYear?: string;
  schoolId?: string;
  requestArea?: string;
  calendarType?: string;
  grade?: string;
  q?: string;
  qualified?: string;
  /** true = any flagged row; "needs-review" = flagged and not yet reviewed. */
  flagged?: boolean | "needs-review";
  reviewed?: boolean;
  duplicates?: boolean;
  sort?: "received" | "student" | "school";
  dir?: "asc" | "desc";
  page?: number;
  limit?: number;
}

function toQuery(filters: SubmissionFilters): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === "" || value === false) continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function useSubmissions(filters: SubmissionFilters) {
  return useQuery({
    queryKey: ["submissions", filters],
    queryFn: ({ signal }) =>
      apiRequest<{ submissions: Submission[]; total: number; page: number; limit: number }>(
        `/api/submissions${toQuery(filters)}`,
        { signal, token: getAccessToken() }
      ),
    placeholderData: (prev) => prev
  });
}

export function useSubmissionSummary(schoolYear?: string) {
  return useQuery({
    queryKey: ["submissions", "summary", schoolYear ?? "all"],
    queryFn: ({ signal }) =>
      apiRequest<{
        total: number;
        qualified: number;
        awaiting: number;
        flagged: number;
        reviewed: number;
        duplicates: number;
      }>(
        `/api/submissions/summary${schoolYear ? `?schoolYear=${encodeURIComponent(schoolYear)}` : ""}`,
        { signal, token: getAccessToken() }
      )
  });
}

export function useSubmissionYears() {
  return useQuery({
    queryKey: ["submissions", "years"],
    queryFn: ({ signal }) =>
      apiRequest<{ years: string[] }>("/api/submissions/years", { signal, token: getAccessToken() })
  });
}

export function useSubmission(id: number | null) {
  return useQuery({
    queryKey: ["submission", id],
    queryFn: ({ signal }) =>
      apiRequest<{ submission: Submission; comments: SubmissionComment[] }>(`/api/submissions/${id}`, {
        signal,
        token: getAccessToken()
      }),
    enabled: id !== null
  });
}

export interface SubmissionUpdate {
  rowVersion: string;
  score?: number | null;
  scoreNote?: string | null;
  qualified?: "yes" | "no" | null;
  parentPermission?: "yes" | "no" | null;
  ssaFolder?: "yes" | "no" | null;
  currentPlacement?: string | null;
  additionalInformation?: string | null;
  reviewed?: boolean;
  studentFirstName?: string;
  studentLastName?: string;
  studentGradeLevel?: string | null;
  studentId?: string;
  parentName?: string;
  email?: string;
  requestArea?: "Math" | "ELA";
  homeroomTeacher?: string | null;
  calendarType?: string;
  schoolId?: number | null;
  receivedAt?: string;
}

export function useUpdateSubmission() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: SubmissionUpdate }) =>
      apiRequest<{ submission: Submission }>(`/api/submissions/${id}`, {
        method: "PATCH",
        body,
        token: getAccessToken()
      }),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: ["submissions"] });
      qc.invalidateQueries({ queryKey: ["submission", variables.id] });
      qc.invalidateQueries({ queryKey: ["reports"] });
    }
  });
}

export function useSubmissionChecks(id: number | null) {
  return useQuery({
    queryKey: ["submission-checks", id],
    queryFn: ({ signal }) =>
      apiRequest<{
        checks: Array<{
          id: number;
          webhookId: number | null;
          webhookName: string;
          status: "verified" | "invalid" | "error";
          canvasId: string | null;
          latencyMs: number | null;
          error: string | null;
          checkedAt: string;
        }>;
      }>(`/api/submissions/${id}/checks`, { signal, token: getAccessToken() }),
    enabled: id !== null
  });
}

export interface PinnedSubmission {
  submissionId: number;
  publicId: string | null;
  studentName: string;
  schoolName: string;
  pinnedAt: string;
}

export function usePinnedSubmissions() {
  return useQuery({
    queryKey: ["pinned-submissions"],
    queryFn: ({ signal }) =>
      apiRequest<{ pinned: PinnedSubmission[] }>("/api/pinned-submissions", {
        signal,
        token: getAccessToken()
      })
  });
}

export function usePinSubmission() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (submissionId: number) =>
      apiRequest<{ pinned: PinnedSubmission }>(`/api/pinned-submissions/${submissionId}`, {
        method: "POST",
        body: {},
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pinned-submissions"] })
  });
}

export function useUnpinSubmission() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (submissionId: number) =>
      apiRequest<void>(`/api/pinned-submissions/${submissionId}`, {
        method: "DELETE",
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pinned-submissions"] })
  });
}

export function useAddComment(submissionId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) =>
      apiRequest<{ comment: SubmissionComment }>(`/api/submissions/${submissionId}/comments`, {
        method: "POST",
        body: { body },
        token: getAccessToken()
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["submission", submissionId] })
  });
}

export function useVerifyStudentId(submissionId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest<{ status: string; canvasId: string | null; latencyMs: number; error: string | null }>(
        `/api/submissions/${submissionId}/verify-student-id`,
        { method: "POST", body: {}, token: getAccessToken() }
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["submission", submissionId] });
      qc.invalidateQueries({ queryKey: ["submissions"] });
    }
  });
}

export interface ManualSubmissionInput {
  schoolId: number;
  schoolYear: string;
  calendarType: string;
  schoolLevel?: string;
  studentFirstName: string;
  studentLastName: string;
  studentGradeLevel?: string;
  studentId: string;
  parentName: string;
  email: string;
  requestArea: "Math" | "ELA";
  homeroomTeacher?: string;
}

export function useCreateSubmission() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ManualSubmissionInput) =>
      apiRequest<{ submission: Submission }>("/api/submissions", {
        method: "POST",
        body,
        token: getAccessToken()
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["submissions"] });
    }
  });
}

/** Downloads the current filter as CSV (Excel-compatible, UTF-8 BOM). */
export async function downloadCsv(filters: SubmissionFilters): Promise<void> {
  // Same-origin: the dev server proxies /api to the API.
  const response = await fetch(`/api/submissions/export.csv${toQuery(filters)}`, {
    headers: { Authorization: `Bearer ${getAccessToken() ?? ""}` }
  });
  if (!response.ok) throw new Error(`Export failed (${response.status})`);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `ssa-submissions-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export type { School };
