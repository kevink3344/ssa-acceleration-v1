import { evaluateWindow, type WindowRow } from "./windows.js";

export interface EditSnapshot {
  studentId: string;
  requestArea: string;
  calendarType: string;
  receivedAt: Date;
  isDuplicate: boolean;
}

export interface EditBody {
  studentId?: string;
  requestArea?: string;
  calendarType?: string;
  receivedAt?: string;
}

export interface EditEffects {
  studentIdChanged: boolean;
  receivedAtChanged: boolean;
  duplicateInputsChanged: boolean;
  nextReceivedAt: Date;
  /** Only set when Date Received changed — the sole window re-check trigger. */
  windowStatus: "within" | "outside" | null;
}

/**
 * Works out which derived fields an edit invalidates. The window is
 * re-evaluated only when Date Received changes; the duplicate flag follows
 * Student ID and Request Area.
 */
export function deriveEditEffects(
  before: EditSnapshot,
  body: EditBody,
  window: WindowRow | null
): EditEffects {
  const studentIdChanged = body.studentId !== undefined && String(body.studentId) !== before.studentId;
  const receivedAtChanged =
    body.receivedAt !== undefined && new Date(body.receivedAt).getTime() !== before.receivedAt.getTime();
  const nextReceivedAt = body.receivedAt !== undefined ? new Date(body.receivedAt) : before.receivedAt;
  const requestAreaChanged = body.requestArea !== undefined && String(body.requestArea) !== before.requestArea;
  const windowStatus = receivedAtChanged
    ? window
      ? evaluateWindow(window, before.calendarType, nextReceivedAt)
      : "outside"
    : null;
  return {
    studentIdChanged,
    receivedAtChanged,
    duplicateInputsChanged: studentIdChanged || requestAreaChanged,
    nextReceivedAt,
    windowStatus
  };
}
