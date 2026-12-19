import {
  evaluateWindowRange,
  findExceptionWindow,
  type ExceptionWindowRow,
  type WindowRangeRow
} from "./windows.js";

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
  /** The window range that made the new time "within", if any. */
  windowRangeId: number | null;
  /** The exception window that made the new time "within", if any. */
  exceptionWindowId: number | null;
}

/**
 * Works out which derived fields an edit invalidates. The window is
 * re-evaluated only when Date Received changes; the duplicate flag follows
 * Student ID and Request Area. When the yearly window says "outside", the
 * provided exception windows are checked too.
 */
export function deriveEditEffects(
  before: EditSnapshot,
  body: EditBody,
  ranges: WindowRangeRow[],
  exceptions: ExceptionWindowRow[] = []
): EditEffects {
  const studentIdChanged = body.studentId !== undefined && String(body.studentId) !== before.studentId;
  const receivedAtChanged =
    body.receivedAt !== undefined && new Date(body.receivedAt).getTime() !== before.receivedAt.getTime();
  const nextReceivedAt = body.receivedAt !== undefined ? new Date(body.receivedAt) : before.receivedAt;
  const requestAreaChanged = body.requestArea !== undefined && String(body.requestArea) !== before.requestArea;
  let windowStatus: "within" | "outside" | null = null;
  let windowRangeId: number | null = null;
  let exceptionWindowId: number | null = null;
  if (receivedAtChanged) {
    const { status, range } = evaluateWindowRange(ranges, before.calendarType, nextReceivedAt);
    if (status === "within") {
      windowStatus = "within";
      windowRangeId = range?.id ?? null;
    } else {
      const exception = findExceptionWindow(exceptions, nextReceivedAt);
      windowStatus = exception ? "within" : "outside";
      exceptionWindowId = exception?.id ?? null;
    }
  }
  return {
    studentIdChanged,
    receivedAtChanged,
    duplicateInputsChanged: studentIdChanged || requestAreaChanged,
    nextReceivedAt,
    windowStatus,
    windowRangeId,
    exceptionWindowId
  };
}
