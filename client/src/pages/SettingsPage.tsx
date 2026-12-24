import { useEffect, useState } from "react";
import { isApiError } from "../app/AuthContext.js";
import {
  CALENDAR_TYPE_OPTIONS,
  useActivateWindow,
  useAddWindowRange,
  useCreateExceptionWindow,
  useCreateWindow,
  useDeleteWindowRange,
  useExceptionWindows,
  useUpdateExceptionWindow,
  useUpdateWindow,
  useUpdateWindowRange,
  useWindows,
  type ExceptionWindowInfo,
  type WindowInfo,
  type WindowRangeInput
} from "../api/hooks.js";
import { FormAlert } from "../components/AuthLayout.js";
import { StudentIdWebhookSection } from "../components/StudentIdWebhookSection.js";
import { GoogleFormWebhookSection } from "../components/GoogleFormWebhookSection.js";
import { UsersSection } from "../components/UsersSection.js";
import { CollapsibleCard } from "../components/CollapsibleCard.js";
import { AppearanceSection } from "../components/AppearanceSection.js";
import { AutoApproveSection } from "../components/AutoApproveSection.js";
import { PlatformBadgeSection } from "../components/PlatformBadgeSection.js";
import { NavigationSection } from "../components/NavigationSection.js";
import { TestModeSection } from "../components/TestModeSection.js";

/** ISO timestamp -> value for <input type="datetime-local"> in local time. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** datetime-local value (local time) -> ISO string. */
function fromLocalInput(value: string): string {
  return new Date(value).toISOString();
}

function formatRange(opens: string, closes: string): string {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return `${fmt(opens)} → ${fmt(closes)}`;
}

function statusPill(w: WindowInfo) {
  if (w.isActive) return <span className="wcpss-pill wcpss-pill--filled">{w.status === "open" ? "Open now" : "Active"}</span>;
  if (w.status === "open") return <span className="wcpss-pill wcpss-pill--filled">Open</span>;
  if (w.status === "upcoming") return <span className="wcpss-pill wcpss-pill--neutral">Upcoming</span>;
  return <span className="wcpss-pill wcpss-pill--neutral">Closed</span>;
}


/** One editable window range row in the Add/Edit school year drawer. */
interface RangeDraft {
  key: string;
  id?: number;
  name: string;
  calendarTypes: string[];
  opensAt: string;
  closesAt: string;
  isActive: boolean;
}

function newRangeDraft(partial: Partial<RangeDraft> = {}): RangeDraft {
  return {
    key: `r-${Math.random().toString(36).slice(2, 9)}`,
    name: "",
    calendarTypes: [],
    opensAt: "",
    closesAt: "",
    isActive: true,
    ...partial
  };
}

function rangeDraftFromInfo(r: WindowInfo["ranges"][number]): RangeDraft {
  return {
    key: `r-${r.id}`,
    id: r.id,
    name: r.name,
    calendarTypes: r.calendarTypes,
    opensAt: toLocalInput(r.opensAt),
    closesAt: toLocalInput(r.closesAt),
    isActive: r.isActive
  };
}

function rangeDraftValid(r: RangeDraft): boolean {
  return Boolean(
    r.name.trim() &&
      r.calendarTypes.length > 0 &&
      r.opensAt &&
      r.closesAt &&
      new Date(r.closesAt) > new Date(r.opensAt)
  );
}

function RangeFields({
  range,
  onChange,
  onRemove,
  removable
}: {
  range: RangeDraft;
  onChange: (next: RangeDraft) => void;
  onRemove: () => void;
  removable: boolean;
}) {
  function toggleType(type: string) {
    const has = range.calendarTypes.includes(type);
    onChange({
      ...range,
      calendarTypes: has ? range.calendarTypes.filter((t) => t !== type) : [...range.calendarTypes, type]
    });
  }

  return (
    <fieldset className="fieldset">
      <legend className="wcpss-row wcpss-row--between" style={{ width: "100%" }}>
        <span>Window</span>
        {removable && (
          <button
            type="button"
            className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
            onClick={onRemove}
            title="Remove this window"
          >
            Remove
          </button>
        )}
      </legend>
      <div className="wcpss-field">
        <span className="wcpss-label">Name</span>
        <input
          className="wcpss-input"
          placeholder="e.g. Standard, Track 4"
          value={range.name}
          onChange={(e) => onChange({ ...range, name: e.target.value })}
        />
      </div>
      <div className="wcpss-field">
        <span className="wcpss-label">Calendar types</span>
        <div className="wcpss-calendar-types">
          {CALENDAR_TYPE_OPTIONS.map((type) => (
            <label key={type} className="wcpss-checkbox">
              <input
                type="checkbox"
                checked={range.calendarTypes.includes(type)}
                onChange={() => toggleType(type)}
              />
              {type}
            </label>
          ))}
        </div>
      </div>
      <div className="form-grid">
        <div className="wcpss-field">
          <span className="wcpss-label">Opens</span>
          <input
            className="wcpss-input"
            type="datetime-local"
            value={range.opensAt}
            onChange={(e) => onChange({ ...range, opensAt: e.target.value })}
          />
        </div>
        <div className="wcpss-field">
          <span className="wcpss-label">Closes</span>
          <input
            className="wcpss-input"
            type="datetime-local"
            value={range.closesAt}
            onChange={(e) => onChange({ ...range, closesAt: e.target.value })}
          />
        </div>
      </div>
      {range.id !== undefined && (
        <label className="wcpss-checkbox">
          <input
            type="checkbox"
            checked={range.isActive}
            onChange={(e) => onChange({ ...range, isActive: e.target.checked })}
          />
          Active
        </label>
      )}
    </fieldset>
  );
}

function WindowEditor({ window: w, onClose }: { window: WindowInfo; onClose: () => void }) {
  const update = useUpdateWindow();
  const addRange = useAddWindowRange();
  const updateRange = useUpdateWindowRange();
  const deleteRange = useDeleteWindowRange();
  const [notes, setNotes] = useState(w.notes ?? "");
  const [ranges, setRanges] = useState<RangeDraft[]>(() =>
    w.ranges.length > 0 ? w.ranges.map(rangeDraftFromInfo) : [newRangeDraft({ name: "Standard" })]
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pending =
    update.isPending || addRange.isPending || updateRange.isPending || deleteRange.isPending;

  function patchRange(key: string, next: RangeDraft) {
    setRanges((prev) => prev.map((r) => (r.key === key ? next : r)));
  }

  async function onSave() {
    setError(null);
    try {
      if (notes !== (w.notes ?? "")) {
        await update.mutateAsync({ id: w.id, body: { notes: notes || null } });
      }
      // Existing ranges: update. New ranges: add.
      for (const r of ranges) {
        if (!rangeDraftValid(r)) continue;
        const body: WindowRangeInput & { isActive?: boolean } = {
          name: r.name.trim(),
          calendarTypes: r.calendarTypes,
          opensAt: fromLocalInput(r.opensAt),
          closesAt: fromLocalInput(r.closesAt)
        };
        if (r.id !== undefined) {
          await updateRange.mutateAsync({ rangeId: r.id, body: { ...body, isActive: r.isActive } });
        } else {
          await addRange.mutateAsync({ windowId: w.id, body });
        }
      }
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not save these windows.");
    }
  }

  return (
    <>
      <div className="scrim is-open" onClick={onClose} aria-hidden="true" />
      <aside className="drawer" aria-label={`Edit ${w.label}`} role="dialog">
        <div className="drawer__head">
          <div className="wcpss-row">
            <h2>Edit {w.label}</h2>
            <button className="drawer__close" onClick={onClose} aria-label="Close" title="Close (Esc)">
              ×
            </button>
          </div>
          <div className="wcpss-muted" style={{ fontSize: 12.5, marginTop: 4 }}>
            Editing a past year’s dates never re-evaluates submissions already received.
          </div>
        </div>
        <div className="drawer__body drawer__body--top">
          <div className="wcpss-field">
            <span className="wcpss-label">Notes</span>
            <input
              className="wcpss-input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Extended one week due to weather"
            />
          </div>
          {ranges.map((r) => (
            <RangeFields
              key={r.key}
              range={r}
              removable={ranges.length > 1}
              onChange={(next) => patchRange(r.key, next)}
              onRemove={() => setRanges((prev) => prev.filter((x) => x.key !== r.key))}
            />
          ))}
          <button
            type="button"
            className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
            onClick={() => setRanges((prev) => [...prev, newRangeDraft()])}
          >
            + Add window
          </button>
          {error && <FormAlert tone="error">{error}</FormAlert>}
        </div>
        <div className="drawer__foot">
          <span className="wcpss-muted" style={{ fontSize: 12, marginRight: "auto", alignSelf: "center" }}>
            Changes are recorded in the Audit Trail.
          </span>
          <button className="wcpss-btn wcpss-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="wcpss-btn"
            disabled={pending || ranges.some((r) => !rangeDraftValid(r))}
            onClick={() => void onSave()}
          >
            {pending ? "Saving…" : "Save changes"}
          </button>
        </div>
      </aside>
    </>
  );
}

function ExceptionWindowDrawer({
  schoolYear,
  existing,
  onClose
}: {
  schoolYear: string;
  existing: ExceptionWindowInfo | null;
  onClose: () => void;
}) {
  const create = useCreateExceptionWindow();
  const update = useUpdateExceptionWindow();
  const [form, setForm] = useState({
    name: existing?.name ?? "",
    opensAt: existing ? toLocalInput(existing.opensAt) : "",
    closesAt: existing ? toLocalInput(existing.closesAt) : "",
    notes: existing?.notes ?? "",
    isActive: existing?.isActive ?? true
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const valid = form.name.trim() && form.opensAt && form.closesAt && new Date(form.closesAt) > new Date(form.opensAt);
  const pending = create.isPending || update.isPending;

  async function onSave() {
    setError(null);
    try {
      if (existing) {
        await update.mutateAsync({
          id: existing.id,
          body: {
            name: form.name.trim(),
            opensAt: fromLocalInput(form.opensAt),
            closesAt: fromLocalInput(form.closesAt),
            notes: form.notes.trim() || null,
            isActive: form.isActive
          }
        });
      } else {
        await create.mutateAsync({
          name: form.name.trim(),
          schoolYear,
          opensAt: fromLocalInput(form.opensAt),
          closesAt: fromLocalInput(form.closesAt),
          notes: form.notes.trim() || undefined
        });
      }
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not save this exception window.");
    }
  }

  return (
    <>
      <div className="scrim is-open" onClick={onClose} aria-hidden="true" />
      <aside className="drawer" aria-label={existing ? `Edit ${existing.name}` : "Add exception window"} role="dialog">
        <div className="drawer__head">
          <div className="wcpss-row">
            <h2>{existing ? `Edit ${existing.name}` : "Add exception window"}</h2>
            <button className="drawer__close" onClick={onClose} aria-label="Close" title="Close (Esc)">
              ×
            </button>
          </div>
          <div className="wcpss-muted" style={{ fontSize: 12.5, marginTop: 4 }}>
            Requests received during an exception window count as in-window for every school (e.g. student transfers).
          </div>
        </div>
        <div className="drawer__body drawer__body--top">
          <div className="form-grid" style={{ alignContent: "start" }}>
            <div className="wcpss-field" style={{ gridColumn: "1 / -1" }}>
              <span className="wcpss-label">Name</span>
              <input
                className="wcpss-input"
                placeholder="e.g. Transfer exception"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="wcpss-field">
              <span className="wcpss-label">Opens</span>
              <input
                className="wcpss-input"
                type="datetime-local"
                value={form.opensAt}
                onChange={(e) => setForm({ ...form, opensAt: e.target.value })}
              />
            </div>
            <div className="wcpss-field">
              <span className="wcpss-label">Closes</span>
              <input
                className="wcpss-input"
                type="datetime-local"
                value={form.closesAt}
                onChange={(e) => setForm({ ...form, closesAt: e.target.value })}
              />
            </div>
            <div className="wcpss-field" style={{ gridColumn: "1 / -1" }}>
              <span className="wcpss-label">Notes</span>
              <input
                className="wcpss-input"
                placeholder="Optional explanation"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
              />
            </div>
            {existing && (
              <label className="wcpss-checkbox" style={{ gridColumn: "1 / -1" }}>
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                />
                Active
              </label>
            )}
            {error && (
              <div style={{ gridColumn: "1 / -1" }}>
                <FormAlert tone="error">{error}</FormAlert>
              </div>
            )}
          </div>
        </div>
        <div className="drawer__foot">
          <span className="wcpss-muted" style={{ fontSize: 12, marginRight: "auto", alignSelf: "center" }}>
            Changes are recorded in the Audit Trail.
          </span>
          <button className="wcpss-btn wcpss-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="wcpss-btn" disabled={pending || !valid} onClick={() => void onSave()}>
            {pending ? "Saving…" : existing ? "Save changes" : "Add exception window"}
          </button>
        </div>
      </aside>
    </>
  );
}

function AddYearForm({ onDone }: { onDone: () => void }) {
  const create = useCreateWindow();

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onDone();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onDone]);

  const [schoolYear, setSchoolYear] = useState("");
  const [notes, setNotes] = useState("");
  const [ranges, setRanges] = useState<RangeDraft[]>([newRangeDraft({ name: "Standard" })]);
  const [error, setError] = useState<string | null>(null);

  const valid =
    /^\d{4}-\d{4}$/.test(schoolYear.trim()) && ranges.length > 0 && ranges.every(rangeDraftValid);

  async function onSave() {
    setError(null);
    try {
      await create.mutateAsync({
        schoolYear: schoolYear.trim(),
        notes: notes || undefined,
        ranges: ranges.map((r) => ({
          name: r.name.trim(),
          calendarTypes: r.calendarTypes,
          opensAt: fromLocalInput(r.opensAt),
          closesAt: fromLocalInput(r.closesAt)
        }))
      });
      onDone();
    } catch (err) {
      setError(isApiError(err) ? err.message : "Could not add this year.");
    }
  }

  return (
    <>
      <div className="scrim is-open" onClick={onDone} aria-hidden="true" />
      <aside className="drawer" aria-label="Add a school year" role="dialog">
        <div className="drawer__head">
          <div className="wcpss-row">
            <h2>Add a school year</h2>
            <button className="drawer__close" onClick={onDone} aria-label="Close" title="Close (Esc)">
              ×
            </button>
          </div>
          <div className="wcpss-muted" style={{ fontSize: 12.5, marginTop: 4 }}>
            Add one or more windows (e.g. Standard, Track 4). Each window covers the calendar types you pick.
          </div>
        </div>
        <div className="drawer__body drawer__body--top">
          <div className="form-grid" style={{ alignContent: "start" }}>
            <div className="wcpss-field">
              <span className="wcpss-label">School year</span>
              <input
                className="wcpss-input"
                placeholder="2028-2029"
                value={schoolYear}
                onChange={(e) => setSchoolYear(e.target.value)}
              />
            </div>
            <div className="wcpss-field">
              <span className="wcpss-label">Notes</span>
              <input className="wcpss-input" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
          {ranges.map((r) => (
            <RangeFields
              key={r.key}
              range={r}
              removable={ranges.length > 1}
              onChange={(next) => setRanges((prev) => prev.map((x) => (x.key === r.key ? next : x)))}
              onRemove={() => setRanges((prev) => prev.filter((x) => x.key !== r.key))}
            />
          ))}
          <button
            type="button"
            className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
            onClick={() => setRanges((prev) => [...prev, newRangeDraft()])}
          >
            + Add window
          </button>
          {error && <FormAlert tone="error">{error}</FormAlert>}
        </div>
        <div className="drawer__foot">
          <button className="wcpss-btn wcpss-btn--ghost" onClick={onDone}>
            Cancel
          </button>
          <button className="wcpss-btn" disabled={create.isPending || !valid} onClick={() => void onSave()}>
            {create.isPending ? "Adding…" : "Add year"}
          </button>
        </div>
      </aside>
    </>
  );
}

export function SettingsPage() {
  const windows = useWindows();
  const activate = useActivateWindow();
  const active = windows.data?.active ?? null;
  const exceptions = useExceptionWindows(active?.schoolYear);

  const [editing, setEditing] = useState<WindowInfo | null>(null);
  const [adding, setAdding] = useState(false);
  const [exceptionEditing, setExceptionEditing] = useState<ExceptionWindowInfo | null>(null);
  const [exceptionAdding, setExceptionAdding] = useState(false);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <div className="lede">Administrator settings: submission windows, users, and integrations.</div>
        </div>
      </div>

      <div className="wcpss-stack" style={{ gap: 16 }}>
        <CollapsibleCard
          title="Submission windows"
          subtitle="One row per school year · dates are kept for every year, never overwritten"
          actions={
            <button className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm" onClick={() => setAdding(true)}>
              + Add school year
            </button>
          }
          footer={<span>Changes are recorded in the Audit Trail</span>}
        >
            {active && (
              <div className="wcpss-notice">
                <div>
                  <b>Active year: {active.schoolYear}.</b> New submissions are assigned to this year.
                </div>
              </div>
            )}
            <div className="wcpss-table-wrap">
              <table className="wcpss-table">
                <thead>
                  <tr>
                    <th>School year</th>
                    <th>Windows</th>
                    <th>Status</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {windows.isLoading && (
                    <tr>
                      <td colSpan={4} className="wcpss-table-empty">
                        Loading school years…
                      </td>
                    </tr>
                  )}
                  {windows.data?.windows.map((w) => (
                    <tr key={w.id} className={w.isActive ? "is-selected" : undefined}>
                      <td>
                        <span className="wcpss-cell-title">{w.schoolYear}</span>
                        <span className="wcpss-cell-sub">
                          {w.label}
                          {w.isActive ? " · Active" : ""}
                        </span>
                      </td>
                      <td>
                        {w.ranges.length === 0 ? (
                          <span className="wcpss-muted">—</span>
                        ) : (
                          <div style={{ display: "grid", gap: 2 }}>
                            {w.ranges.map((r) => (
                              <div key={r.id} style={{ fontSize: 12 }}>
                                <span className="wcpss-cell-title" style={{ fontSize: 12 }}>
                                  {r.name}
                                </span>
                                <span className="wcpss-mono wcpss-muted" style={{ marginLeft: 6 }}>
                                  {formatRange(r.opensAt, r.closesAt)}
                                </span>
                                {!r.isActive && (
                                  <span className="wcpss-pill wcpss-pill--neutral" style={{ marginLeft: 6 }}>
                                    Inactive
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td>{statusPill(w)}</td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        <button className="wcpss-btn wcpss-btn--sm wcpss-btn--ghost" onClick={() => setEditing(w)}>
                          Edit
                        </button>{" "}
                        {!w.isActive && (
                          <button
                            className="wcpss-btn wcpss-btn--sm"
                            disabled={activate.isPending}
                            onClick={() => activate.mutate(w.id)}
                          >
                            Set active
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="wcpss-muted" style={{ fontSize: 12 }}>
              Editing a past year’s dates does not re-evaluate existing submissions — each submission keeps the
              window status it had when it was received.
            </div>

            <div className="wcpss-row wcpss-row--between" style={{ marginTop: 4 }}>
              <div>
                <div className="wcpss-card__title">Exception windows</div>
                <div className="wcpss-card__sub">
                  Requests received during an exception window count as in-window for every school (e.g. student
                  transfers){active ? ` · ${active.schoolYear}` : ""}.
                </div>
              </div>
              <button
                className="wcpss-btn wcpss-btn--ghost wcpss-btn--sm"
                disabled={!active}
                onClick={() => setExceptionAdding(true)}
              >
                + Add exception window
              </button>
            </div>
            <div className="wcpss-table-wrap">
              <table className="wcpss-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Dates</th>
                    <th>Status</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {exceptions.isLoading && (
                    <tr>
                      <td colSpan={4} className="wcpss-table-empty">
                        Loading exception windows…
                      </td>
                    </tr>
                  )}
                  {!exceptions.isLoading && (exceptions.data?.exceptions.length ?? 0) === 0 && (
                    <tr>
                      <td colSpan={4} className="wcpss-table-empty">
                        No exception windows for this year.
                      </td>
                    </tr>
                  )}
                  {exceptions.data?.exceptions.map((ex) => (
                    <tr key={ex.id}>
                      <td>
                        <span className="wcpss-cell-title">{ex.name}</span>
                        {ex.notes && <span className="wcpss-cell-sub">{ex.notes}</span>}
                      </td>
                      <td className="wcpss-mono" style={{ fontSize: 12 }}>
                        {formatRange(ex.opensAt, ex.closesAt)}
                      </td>
                      <td>
                        {!ex.isActive ? (
                          <span className="wcpss-pill wcpss-pill--neutral">Inactive</span>
                        ) : ex.status === "open" ? (
                          <span className="wcpss-pill wcpss-pill--filled">Open</span>
                        ) : ex.status === "upcoming" ? (
                          <span className="wcpss-pill wcpss-pill--neutral">Upcoming</span>
                        ) : (
                          <span className="wcpss-pill wcpss-pill--neutral">Closed</span>
                        )}
                      </td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        <button
                          className="wcpss-btn wcpss-btn--sm wcpss-btn--ghost"
                          onClick={() => setExceptionEditing(ex)}
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
        </CollapsibleCard>

        {editing && <WindowEditor window={editing} onClose={() => setEditing(null)} />}
        {adding && <AddYearForm onDone={() => setAdding(false)} />}
        {active && exceptionAdding && (
          <ExceptionWindowDrawer schoolYear={active.schoolYear} existing={null} onClose={() => setExceptionAdding(false)} />
        )}
        {exceptionEditing && (
          <ExceptionWindowDrawer
            schoolYear={active?.schoolYear ?? exceptionEditing.schoolYear}
            existing={exceptionEditing}
            onClose={() => setExceptionEditing(null)}
          />
        )}

        <UsersSection />

        <AutoApproveSection />

        <TestModeSection />

        <StudentIdWebhookSection />
        <GoogleFormWebhookSection />
        <PlatformBadgeSection />
        <AppearanceSection />
        <NavigationSection />
      </div>
    </>
  );
}



