import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth, isApiError } from "../app/AuthContext.js";
import { useSchools, useWindows } from "../api/hooks.js";
import { useCreateSubmission, type ManualSubmissionInput } from "../api/submissions.js";
import { FieldError, FormAlert } from "../components/AuthLayout.js";

const CALENDARS = ["Traditional", "Modified", "Leadership Academies", "Track 1", "Track 2", "Track 3", "Track 4"];
const GRADES = ["Kindergarten", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th"];

export function AddSubmissionPage() {
  const navigate = useNavigate();
  const { user, isStaff, isAdmin } = useAuth();
  const schools = useSchools();
  const windows = useWindows();
  const create = useCreateSubmission();

  const [form, setForm] = useState<ManualSubmissionInput>({
    schoolId: user?.schoolId ?? 0,
    schoolYear: "",
    calendarType: "Traditional",
    studentFirstName: "",
    studentLastName: "",
    studentGradeLevel: "",
    studentId: "",
    parentName: "",
    email: "",
    requestArea: "Math",
    homeroomTeacher: "",
    testRecord: false
  });
  const [touched, setTouched] = useState(false);

  const activeYear = windows.data?.active?.schoolYear ?? "";
  const yearOptions = Array.from(
    new Set([activeYear, ...(windows.data?.windows ?? []).map((w) => w.schoolYear)].filter(Boolean))
  );
  const effectiveYear = form.schoolYear || activeYear;

  const errors: Record<string, string> = {};
  if (!form.schoolId) errors["schoolId"] = "Choose a school";
  if (!form.studentFirstName.trim()) errors["studentFirstName"] = "First name is required";
  if (!form.studentLastName.trim()) errors["studentLastName"] = "Last name is required";
  if (!form.studentId.trim()) errors["studentId"] = "Student ID is required";
  if (!form.parentName.trim()) errors["parentName"] = "Parent name is required";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errors["email"] = "Enter a valid email address";

  const serverDetails = isApiError(create.error) ? create.error.details : undefined;
  const show = (key: string) => (touched ? errors[key] : undefined) ?? serverDetails?.[key];

  function update<K extends keyof ManualSubmissionInput>(key: K, value: ManualSubmissionInput[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(errors).length > 0) return;
    try {
      const result = await create.mutateAsync({
        ...form,
        schoolYear: effectiveYear,
        studentGradeLevel: form.studentGradeLevel || undefined,
        homeroomTeacher: form.homeroomTeacher || undefined
      });
      navigate("/submissions", { state: { created: result.submission.publicId } });
    } catch {
      // surfaced through create.error
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Add submission</h1>
          <div className="lede">
            For phone requests or paper forms. The same duplicate and window checks run as for Google Forms.
          </div>
        </div>
      </div>

      <form className="wcpss-card" onSubmit={submit} noValidate>
        <div className="wcpss-card__head">
          <div className="wcpss-card__title">Student &amp; request</div>
          <span className="wcpss-pill wcpss-pill--neutral">{effectiveYear || "No active year"}</span>
        </div>
        <div className="wcpss-card__body wcpss-stack" style={{ gap: 14 }}>
          {create.error && (
            <FormAlert tone="error">
              {isApiError(create.error) ? create.error.message : "Could not create the submission."}
            </FormAlert>
          )}

          <div className="form-grid" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="schoolId">
                School *
              </label>
              <div className="wcpss-select-wrap" style={{ display: "block" }}>
                <select
                  id="schoolId"
                  className="wcpss-select"
                  style={{ width: "100%" }}
                  value={form.schoolId || ""}
                  disabled={!isStaff && Boolean(user?.schoolId)}
                  onChange={(e) => update("schoolId", Number(e.target.value))}
                >
                  <option value="">Select a school…</option>
                  {(schools.data?.schools ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <FieldError message={show("schoolId")} />
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="calendarType">
                Calendar type
              </label>
              <div className="wcpss-select-wrap" style={{ display: "block" }}>
                <select
                  id="calendarType"
                  className="wcpss-select"
                  style={{ width: "100%" }}
                  value={form.calendarType}
                  onChange={(e) => update("calendarType", e.target.value)}
                >
                  {CALENDARS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="schoolYear">
                School year
              </label>
              <div className="wcpss-select-wrap" style={{ display: "block" }}>
                <select
                  id="schoolYear"
                  className="wcpss-select"
                  style={{ width: "100%" }}
                  value={effectiveYear}
                  onChange={(e) => update("schoolYear", e.target.value)}
                >
                  {yearOptions.length === 0 && <option value="">No year yet</option>}
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                      {y === activeYear ? " (active)" : ""}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="form-grid" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="studentFirstName">
                Student first name *
              </label>
              <input id="studentFirstName" className="wcpss-input" value={form.studentFirstName} onChange={(e) => update("studentFirstName", e.target.value)} />
              <FieldError message={show("studentFirstName")} />
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="studentLastName">
                Student last name *
              </label>
              <input id="studentLastName" className="wcpss-input" value={form.studentLastName} onChange={(e) => update("studentLastName", e.target.value)} />
              <FieldError message={show("studentLastName")} />
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="studentGradeLevel">
                Grade level
              </label>
              <div className="wcpss-select-wrap" style={{ display: "block" }}>
                <select
                  id="studentGradeLevel"
                  className="wcpss-select"
                  style={{ width: "100%" }}
                  value={form.studentGradeLevel ?? ""}
                  onChange={(e) => update("studentGradeLevel", e.target.value)}
                >
                  <option value="">—</option>
                  {GRADES.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="form-grid" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="studentId">
                Student ID *
              </label>
              <input id="studentId" className="wcpss-input" value={form.studentId} onChange={(e) => update("studentId", e.target.value)} placeholder="Infinite Campus ID" />
              <span className="wcpss-muted" style={{ fontSize: 12 }}>
                Validated automatically after saving
              </span>
              <FieldError message={show("studentId")} />
            </div>
            <div className="wcpss-field">
              <span className="wcpss-label">Request area *</span>
              <div className="wcpss-segmented" style={{ alignSelf: "flex-start" }}>
                <button type="button" className={form.requestArea === "Math" ? "is-active" : undefined} onClick={() => update("requestArea", "Math")}>
                  Math
                </button>
                <button type="button" className={form.requestArea === "ELA" ? "is-active" : undefined} onClick={() => update("requestArea", "ELA")}>
                  ELA
                </button>
              </div>
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="homeroomTeacher">
                Homeroom teacher
              </label>
              <input id="homeroomTeacher" className="wcpss-input" value={form.homeroomTeacher ?? ""} onChange={(e) => update("homeroomTeacher", e.target.value)} placeholder="Ms. Patterson" />
            </div>
          </div>

          <div className="form-grid">
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="parentName">
                Parent name *
              </label>
              <input id="parentName" className="wcpss-input" value={form.parentName} onChange={(e) => update("parentName", e.target.value)} />
              <FieldError message={show("parentName")} />
            </div>
            <div className="wcpss-field">
              <label className="wcpss-label" htmlFor="email">
                Email address *
              </label>
              <input id="email" type="email" className="wcpss-input" value={form.email} onChange={(e) => update("email", e.target.value)} />
              <FieldError message={show("email")} />
            </div>
          </div>

          <div className="wcpss-notice">
            <div>
              Duplicate check: the system flags a submission when the same <b>Student ID + School Year + Request Area</b>{" "}
              already exists.
            </div>
          </div>

          {isAdmin && (
            <label className="wcpss-checkbox">
              <input
                type="checkbox"
                checked={Boolean(form.testRecord)}
                onChange={(e) => update("testRecord", e.target.checked)}
              />
              Mark as test record (hidden from staff; visible to SSA administrators)
            </label>
          )}
        </div>
        <div className="wcpss-card__foot">
          <span>
            Source: <b>{isStaff ? "SSA Staff (manual)" : "School Staff (manual)"}</b> · recorded in the audit trail
          </span>
          <div className="wcpss-row">
            <button type="button" className="wcpss-btn wcpss-btn--ghost" onClick={() => navigate("/submissions")}>
              Cancel
            </button>
            <button type="submit" className="wcpss-btn" disabled={create.isPending}>
              {create.isPending ? "Creating…" : "Create submission"}
            </button>
          </div>
        </div>
      </form>
    </>
  );
}
