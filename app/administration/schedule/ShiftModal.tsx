"use client";

import { useEffect, useMemo, useState } from "react";
import {
  upsertScheduledShiftAction,
  deleteScheduledShiftAction,
  duplicateShiftAction,
  multiDuplicateShiftAction,
  moveScheduledShiftAction,
} from "@/app/actions/schedule";
import { addDaysToDateOnly, weekdayOfDateOnly } from "@/lib/dateOnly";
import { useToast } from "@/components/ui/Toast";
import { TrashIcon, ClipboardIcon, UsersIcon, ArrowRightIcon } from "@/components/ui/icons";

type Employee = { id: string; name: string };
type BranchLite = { id: string; name: string; color: string | null };
type Template = { branchId: string; dayOfWeek: number; startTime: string; endTime: string };
type Availability = { type: "AVAILABLE_ALL_DAY" | "AVAILABLE_PARTIAL" | "UNAVAILABLE" | "PREFER_OFF"; startTime: string | null; endTime: string | null; source: "EXCEPTION" | "RECURRING" };

export type ShiftModalInitial = {
  id?: string;
  userId: string;
  date: string;
  type: "TURNO" | "DESCANSO";
  branchId: string;
  startTime: string;
  endTime: string;
  position: string;
  notes: string;
};

const DAY_LABELS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

/** JS getUTCDay() es domingo=0…sábado=6; las plantillas usan lunes=0…domingo=6. */
function mondayIndexedWeekday(dateStr: string) {
  const jsDay = weekdayOfDateOnly(dateStr);
  return (jsDay + 6) % 7;
}

function calculatedDuration(startTime: string, endTime: string) {
  const [startHour, startMinute] = startTime.split(":").map(Number);
  const [endHour, endMinute] = endTime.split(":").map(Number);
  if (![startHour, startMinute, endHour, endMinute].every(Number.isFinite)) return "—";

  const start = startHour * 60 + startMinute;
  let end = endHour * 60 + endMinute;
  if (end <= start) end += 24 * 60;
  const minutes = end - start;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder === 0 ? `${hours} h` : `${hours} h ${remainder} min`;
}

export default function ShiftModal({
  employees,
  branches,
  templates,
  weekDates,
  initial,
  onClose,
  onSaved,
  availability,
}: {
  employees: Employee[];
  branches: BranchLite[];
  templates: Template[];
  weekDates: string[];
  initial: ShiftModalInitial;
  onClose: () => void;
  onSaved: () => void;
  availability: Record<string, Availability>;
}) {
  const { showToast } = useToast();
  const isEditing = Boolean(initial.id);

  const [userId, setUserId] = useState(initial.userId);
  const [date, setDate] = useState(initial.date);
  const [type, setType] = useState<"TURNO" | "DESCANSO">(initial.type);
  const [branchId, setBranchId] = useState(initial.branchId || branches[0]?.id || "");
  const [startTime, setStartTime] = useState(initial.startTime || "09:00");
  const [endTime, setEndTime] = useState(initial.endTime || "17:00");
  const [position, setPosition] = useState(initial.position);
  const [notes, setNotes] = useState(initial.notes);
  const [timeTouched, setTimeTouched] = useState(Boolean(initial.id));

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [availabilityWarning, setAvailabilityWarning] = useState<string | null>(null);
  const [showOnlyAvailable, setShowOnlyAvailable] = useState(false);

  const [showDuplicate, setShowDuplicate] = useState(false);
  const [duplicateDates, setDuplicateDates] = useState<Set<string>>(new Set());
  const [duplicateNextWeek, setDuplicateNextWeek] = useState(false);
  const [duplicating, setDuplicating] = useState(false);

  const [showMulti, setShowMulti] = useState(false);
  const [multiEmployeeIds, setMultiEmployeeIds] = useState<Set<string>>(new Set());
  const [multiDates, setMultiDates] = useState<Set<string>>(new Set());
  const [multiNextWeek, setMultiNextWeek] = useState(false);
  const [multiDuplicating, setMultiDuplicating] = useState(false);

  const [showMove, setShowMove] = useState(false);
  const [moveUserId, setMoveUserId] = useState(initial.userId);
  const [moveDate, setMoveDate] = useState(initial.date);
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  function toggleDuplicatePanel() {
    setShowDuplicate((v) => !v);
    setShowMulti(false);
    setShowMove(false);
  }

  function toggleMultiPanel() {
    setShowMulti((v) => !v);
    setShowDuplicate(false);
    setShowMove(false);
  }

  function toggleMovePanel() {
    setShowMove((v) => !v);
    setShowDuplicate(false);
    setShowMulti(false);
  }

  // Autocompleta horas desde la plantilla de la sucursal para ese día,
  // mientras el usuario no las haya tocado a mano.
  useEffect(() => {
    if (timeTouched || type !== "TURNO" || !branchId || !date) return;

    const dayIndex = mondayIndexedWeekday(date);
    const template = templates.find((t) => t.branchId === branchId && t.dayOfWeek === dayIndex);

    if (template) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStartTime(template.startTime);
      setEndTime(template.endTime);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId, date, type, templates]);

  const activeTemplate = useMemo(() => {
    if (!date || !branchId) return null;
    const dayIndex = mondayIndexedWeekday(date);
    return templates.find((t) => t.branchId === branchId && t.dayOfWeek === dayIndex) ?? null;
  }, [templates, branchId, date]);

  function availabilityFits(employeeId: string) {
    const item = availability[`${employeeId}|${date}`];
    if (!item || item.type === "AVAILABLE_ALL_DAY") return true;
    if (item.type === "UNAVAILABLE" || item.type === "PREFER_OFF") return false;
    if (!item.startTime || !item.endTime || !startTime || !endTime) return false;
    const minutes = (value: string) => { const [h, m] = value.split(":").map(Number); return h * 60 + m; };
    const shiftStart = minutes(startTime); let shiftEnd = minutes(endTime); if (shiftEnd <= shiftStart) shiftEnd += 1440;
    const availableStart = minutes(item.startTime); let availableEnd = minutes(item.endTime); if (availableEnd <= availableStart) availableEnd += 1440;
    return shiftStart >= availableStart && shiftEnd <= availableEnd;
  }
  const visibleEmployees = showOnlyAvailable && type === "TURNO" ? employees.filter((employee) => availabilityFits(employee.id)) : employees;
  const selectedAvailability = availability[`${userId}|${date}`];

  async function handleSave(overrideAvailability = false) {
    if (!userId || !date) {
      setError("Selecciona empleado y fecha.");
      return;
    }

    if (type === "TURNO" && (!branchId || !startTime || !endTime)) {
      setError("Un turno necesita sucursal, hora de entrada y hora de salida.");
      return;
    }

    setSaving(true);
    setError(null);
    setAvailabilityWarning(null);

    const result = await upsertScheduledShiftAction({
      id: initial.id,
      userId,
      date,
      type,
      branchId: type === "TURNO" ? branchId : undefined,
      startTime: type === "TURNO" ? startTime : undefined,
      endTime: type === "TURNO" ? endTime : undefined,
      position,
      notes,
      overrideAvailability,
    });

    setSaving(false);

    if ("requiresAvailabilityOverride" in result && result.requiresAvailabilityOverride) {
      setAvailabilityWarning(result.warning ?? "El turno entra en conflicto con la disponibilidad.");
      return;
    }
    if (result.error) {
      setError(result.error);
      return;
    }

    showToast(isEditing ? "Turno actualizado." : "Turno agregado.");
    onSaved();
  }

  async function handleDelete() {
    if (!initial.id) return;

    setDeleting(true);
    const result = await deleteScheduledShiftAction(initial.id);
    setDeleting(false);

    if (result.error) {
      setError(result.error);
      setConfirmingDelete(false);
      return;
    }

    showToast("Turno eliminado.");
    onSaved();
  }

  function toggleDuplicateDate(d: string) {
    setDuplicateDates((prev) => {
      const next = new Set(prev);
      if (next.has(d)) next.delete(d);
      else next.add(d);
      return next;
    });
  }

  async function handleDuplicate() {
    if (!initial.id) return;

    const targets = new Set(duplicateDates);
    if (duplicateNextWeek) targets.add(addDaysToDateOnly(date, 7));

    if (targets.size === 0) {
      setError("Selecciona al menos un día destino para duplicar.");
      return;
    }

    setDuplicating(true);
    setError(null);

    const result = await duplicateShiftAction(initial.id, Array.from(targets));

    setDuplicating(false);

    if (result.error) {
      setError(result.error);
      return;
    }

    showToast(`Turno duplicado a ${result.count ?? targets.size} día(s).`);
    onSaved();
  }

  function toggleMultiEmployee(id: string) {
    setMultiEmployeeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleMultiDate(d: string) {
    setMultiDates((prev) => {
      const next = new Set(prev);
      if (next.has(d)) next.delete(d);
      else next.add(d);
      return next;
    });
  }

  async function handleMultiDuplicate() {
    if (!initial.id) return;

    if (multiEmployeeIds.size === 0 || multiDates.size === 0) {
      setError("Selecciona al menos un empleado y un día destino.");
      return;
    }

    const dates = new Set(multiDates);
    if (multiNextWeek) {
      for (const d of multiDates) dates.add(addDaysToDateOnly(d, 7));
    }

    const targets: { userId: string; date: string }[] = [];
    for (const employeeId of multiEmployeeIds) {
      for (const d of dates) {
        targets.push({ userId: employeeId, date: d });
      }
    }

    setMultiDuplicating(true);
    setError(null);

    const result = await multiDuplicateShiftAction(initial.id, targets);

    setMultiDuplicating(false);

    if (result.error) {
      setError(result.error);
      return;
    }

    showToast(
      result.skipped
        ? `${result.created} turno(s) creados, ${result.skipped} ya existían y se saltaron.`
        : `${result.created} turno(s) creados.`,
    );
    onSaved();
  }

  async function handleMove() {
    if (!initial.id) return;

    if (moveUserId === initial.userId && moveDate === initial.date) {
      setError("Cambia el empleado y/o la fecha para mover el turno.");
      return;
    }

    setMoving(true);
    setError(null);

    const result = await moveScheduledShiftAction(initial.id, {
      userId: moveUserId !== initial.userId ? moveUserId : undefined,
      date: moveDate !== initial.date ? moveDate : undefined,
    });

    setMoving(false);

    if (result.error) {
      setError(result.error);
      return;
    }

    showToast("Turno movido correctamente.");
    onSaved();
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex justify-end bg-surface-dim/70"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="shift-panel-title"
        className="flex h-full w-full max-w-[460px] flex-col overflow-hidden border-l border-outline-variant bg-surface-container shadow-[0_12px_32px_rgb(0_0_0/0.24)]"
      >
        <header className="compact-modal-header flex shrink-0 items-center justify-between border-b border-outline-variant">
          <h2 id="shift-panel-title" className="text-lg font-bold text-on-surface">
            {isEditing ? "Editar turno" : "Nuevo turno"}
          </h2>
          <button
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-lg px-2 py-1 text-on-surface-variant transition hover:bg-surface-container-high hover:text-on-surface"
          >
            ✕
          </button>
        </header>

        <div className="compact-modal-body min-h-0 flex-1 overflow-y-auto">
          <div className="space-y-4">
            {error && (
              <div className="rounded-xl border border-error/40 bg-error/10 p-3 text-sm text-error">
                {error}
              </div>
            )}
            {availabilityWarning && (
              <div className="space-y-3 rounded-xl border border-secondary/40 bg-secondary/10 p-4 text-sm text-secondary">
                <p className="font-semibold">⚠ {availabilityWarning}</p>
                <div className="flex gap-2">
                  <button onClick={() => setAvailabilityWarning(null)} className="rounded-lg border border-secondary/30 px-3 py-2 font-semibold">Cancelar</button>
                  <button onClick={() => void handleSave(true)} disabled={saving} className="rounded-lg bg-secondary px-3 py-2 font-bold text-on-secondary">Asignar de todas formas</button>
                </div>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setType("TURNO")}
                className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition ${
                  type === "TURNO"
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-outline-variant text-on-surface-variant hover:border-primary/40"
                }`}
              >
                Turno
              </button>
              <button
                type="button"
                onClick={() => setType("DESCANSO")}
                className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition ${
                  type === "DESCANSO"
                    ? "border-secondary/40 bg-secondary/10 text-secondary"
                    : "border-outline-variant text-on-surface-variant hover:border-secondary/40"
                }`}
              >
                Descanso / día libre
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-2">
                <span className="text-sm font-semibold text-on-surface-variant">Empleado</span>
                <select
                  value={userId}
                  onChange={(e) => setUserId(e.target.value)}
                  className="w-full rounded-xl border border-outline-variant bg-background px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
                >
                  {visibleEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-2 text-xs text-on-surface-variant"><input type="checkbox" checked={showOnlyAvailable} onChange={(e) => setShowOnlyAvailable(e.target.checked)} /> Mostrar solo empleados disponibles</label>
              </label>

              <label className="block space-y-2">
                <span className="text-sm font-semibold text-on-surface-variant">Fecha</span>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setTimeTouched(false);
                  }}
                  className="w-full rounded-xl border border-outline-variant bg-background px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
                />
              </label>
            </div>

            {type === "TURNO" && (
              <>
                {selectedAvailability && <div className={`rounded-xl border p-3 text-sm ${selectedAvailability.type === "UNAVAILABLE" ? "border-error/30 bg-error/10 text-error" : selectedAvailability.type === "AVAILABLE_PARTIAL" ? "border-secondary/30 bg-secondary/10 text-secondary" : "border-outline-variant bg-surface-container-high text-on-surface-variant"}`}><strong>Disponibilidad:</strong> {selectedAvailability.type === "AVAILABLE_ALL_DAY" ? "Todo el día" : selectedAvailability.type === "UNAVAILABLE" ? "No disponible" : selectedAvailability.type === "PREFER_OFF" ? "Preferiría descansar" : `${selectedAvailability.startTime}–${selectedAvailability.endTime}`}</div>}
                <label className="block space-y-2">
                  <span className="text-sm font-semibold text-on-surface-variant">Sucursal</span>
                  <select
                    value={branchId}
                    onChange={(e) => {
                      setBranchId(e.target.value);
                      setTimeTouched(false);
                    }}
                    className="w-full rounded-xl border border-outline-variant bg-background px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block space-y-2">
                    <span className="text-sm font-semibold text-on-surface-variant">Entrada</span>
                    <input
                      type="time"
                      value={startTime}
                      onChange={(e) => {
                        setStartTime(e.target.value);
                        setTimeTouched(true);
                      }}
                      className="w-full rounded-xl border border-outline-variant bg-background px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
                    />
                  </label>

                  <label className="block space-y-2">
                    <span className="text-sm font-semibold text-on-surface-variant">Salida</span>
                    <input
                      type="time"
                      value={endTime}
                      onChange={(e) => {
                        setEndTime(e.target.value);
                        setTimeTouched(true);
                      }}
                      className="w-full rounded-xl border border-outline-variant bg-background px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
                    />
                  </label>
                </div>

                {activeTemplate && !timeTouched && (
                  <p className="text-xs text-on-surface-variant">
                    Horas de la plantilla: {activeTemplate.startTime}–{activeTemplate.endTime}
                  </p>
                )}

                <div className="flex items-center justify-between rounded-lg border border-outline-variant bg-surface-container-high px-3 py-2.5">
                  <span className="text-xs font-medium text-on-surface-variant">Horas calculadas</span>
                  <strong className="font-mono text-sm text-on-surface">
                    {calculatedDuration(startTime, endTime)}
                  </strong>
                </div>

                <label className="block space-y-2">
                  <span className="text-sm font-semibold text-on-surface-variant">
                    Puesto / función (opcional)
                  </span>
                  <input
                    type="text"
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                    placeholder="Ej. Bartender"
                    className="w-full rounded-xl border border-outline-variant bg-background px-4 py-3 text-sm text-on-surface outline-none transition placeholder:text-outline focus:border-primary"
                  />
                </label>
              </>
            )}

            <label className="block space-y-2">
              <span className="text-sm font-semibold text-on-surface-variant">Notas (opcional)</span>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-xl border border-outline-variant bg-background px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
              />
            </label>

            <div className="flex flex-wrap gap-3 border-t border-outline-variant pt-5">
              <button
                onClick={() => void handleSave(false)}
                disabled={saving}
                className="rounded-xl bg-primary px-6 py-3 text-sm font-bold text-on-primary transition duration-150 ease-out hover:scale-[1.04] hover:opacity-90 active:scale-[0.97] disabled:opacity-60 disabled:hover:scale-100"
              >
                {saving ? "Guardando..." : isEditing ? "Guardar cambios" : "Guardar turno"}
              </button>

              <button
                onClick={onClose}
                className="rounded-xl border border-outline-variant px-6 py-3 text-sm font-semibold text-on-surface-variant transition hover:border-primary/40 hover:text-on-surface"
              >
                Cancelar
              </button>

              {isEditing && (
                <div className="ml-auto flex flex-wrap gap-2">
                  {type === "TURNO" && (
                    <button
                      onClick={toggleDuplicatePanel}
                      className="inline-flex items-center gap-2 rounded-xl border border-outline-variant px-4 py-3 text-sm font-semibold text-on-surface-variant transition hover:border-primary/40 hover:text-on-surface"
                    >
                      <ClipboardIcon className="h-4 w-4" />
                      Copiar a otros días
                    </button>
                  )}

                  <button
                    onClick={toggleMultiPanel}
                    className="inline-flex items-center gap-2 rounded-xl border border-outline-variant px-4 py-3 text-sm font-semibold text-on-surface-variant transition hover:border-primary/40 hover:text-on-surface"
                  >
                    <UsersIcon className="h-4 w-4" />
                    Multi duplicado
                  </button>

                  <button
                    onClick={toggleMovePanel}
                    className="inline-flex items-center gap-2 rounded-xl border border-outline-variant px-4 py-3 text-sm font-semibold text-on-surface-variant transition hover:border-primary/40 hover:text-on-surface"
                  >
                    <ArrowRightIcon className="h-4 w-4" />
                    Mover
                  </button>
                </div>
              )}
            </div>

            {isEditing && showDuplicate && (
              <div className="space-y-4 rounded-xl border border-outline-variant bg-background p-4">
                <p className="text-sm font-semibold text-on-surface">Copiar este turno a:</p>

                <div className="flex flex-wrap gap-2">
                  {weekDates.map((d, i) => {
                    const isSource = d === date;
                    const selected = duplicateDates.has(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        disabled={isSource}
                        onClick={() => toggleDuplicateDate(d)}
                        className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                          isSource
                            ? "cursor-not-allowed border-outline-variant/50 text-outline"
                            : selected
                              ? "border-primary/40 bg-primary/10 text-primary"
                              : "border-outline-variant text-on-surface-variant hover:border-primary/40"
                        }`}
                      >
                        {DAY_LABELS[i]}
                      </button>
                    );
                  })}
                </div>

                <label className="flex items-center gap-2 text-sm text-on-surface-variant">
                  <input
                    type="checkbox"
                    checked={duplicateNextWeek}
                    onChange={(e) => setDuplicateNextWeek(e.target.checked)}
                    className="h-4 w-4"
                  />
                  También el mismo día de la próxima semana
                </label>

                <button
                  onClick={handleDuplicate}
                  disabled={duplicating}
                  className="w-full rounded-xl bg-secondary/15 py-3 text-sm font-bold text-secondary transition duration-150 ease-out hover:opacity-90 hover:scale-[1.02] active:scale-[0.97] disabled:opacity-60"
                >
                  {duplicating ? "Copiando..." : "Aplicar"}
                </button>
              </div>
            )}

            {isEditing && showMulti && (
              <div className="space-y-4 rounded-xl border border-outline-variant bg-background p-4">
                <p className="text-sm font-semibold text-on-surface">
                  Crear este mismo turno para varios empleados y días:
                </p>

                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
                    Empleados
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {employees.map((emp) => {
                      const selected = multiEmployeeIds.has(emp.id);
                      return (
                        <button
                          key={emp.id}
                          type="button"
                          onClick={() => toggleMultiEmployee(emp.id)}
                          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                            selected
                              ? "border-primary/40 bg-primary/10 text-primary"
                              : "border-outline-variant text-on-surface-variant hover:border-primary/40"
                          }`}
                        >
                          {emp.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
                    Días
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {weekDates.map((d, i) => {
                      const selected = multiDates.has(d);
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => toggleMultiDate(d)}
                          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                            selected
                              ? "border-primary/40 bg-primary/10 text-primary"
                              : "border-outline-variant text-on-surface-variant hover:border-primary/40"
                          }`}
                        >
                          {DAY_LABELS[i]}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="flex items-center gap-2 text-sm text-on-surface-variant">
                  <input
                    type="checkbox"
                    checked={multiNextWeek}
                    onChange={(e) => setMultiNextWeek(e.target.checked)}
                    className="h-4 w-4"
                  />
                  También los mismos días de la próxima semana
                </label>

                <button
                  onClick={handleMultiDuplicate}
                  disabled={multiDuplicating}
                  className="w-full rounded-xl bg-secondary/15 py-3 text-sm font-bold text-secondary transition duration-150 ease-out hover:opacity-90 hover:scale-[1.02] active:scale-[0.97] disabled:opacity-60"
                >
                  {multiDuplicating ? "Creando..." : "Confirmar multi duplicado"}
                </button>
              </div>
            )}

            {isEditing && showMove && (
              <div className="space-y-4 rounded-xl border border-outline-variant bg-background p-4">
                <p className="text-sm font-semibold text-on-surface">
                  Mover este turno a otro empleado y/o fecha:
                </p>

                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block space-y-2">
                    <span className="text-sm font-semibold text-on-surface-variant">Empleado</span>
                    <select
                      value={moveUserId}
                      onChange={(e) => setMoveUserId(e.target.value)}
                      className="w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
                    >
                      {employees.map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-2">
                    <span className="text-sm font-semibold text-on-surface-variant">Fecha</span>
                    <input
                      type="date"
                      value={moveDate}
                      onChange={(e) => setMoveDate(e.target.value)}
                      className="w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
                    />
                  </label>
                </div>

                <p className="text-xs text-on-surface-variant">
                  Si el turno ya tiene un fichaje (checada) registrado, no se podrá mover — habría
                  que editarlo o eliminarlo en su lugar.
                </p>

                <button
                  onClick={handleMove}
                  disabled={moving}
                  className="w-full rounded-xl bg-secondary/15 py-3 text-sm font-bold text-secondary transition duration-150 ease-out hover:opacity-90 hover:scale-[1.02] active:scale-[0.97] disabled:opacity-60"
                >
                  {moving ? "Moviendo..." : "Confirmar movimiento"}
                </button>
              </div>
            )}

            {isEditing && (
              <div className="rounded-xl border border-error/40 bg-error/10 p-4">
                {!confirmingDelete ? (
                  <button
                    onClick={() => setConfirmingDelete(true)}
                    className="inline-flex items-center gap-2 text-sm font-semibold text-error"
                  >
                    <TrashIcon className="h-4 w-4" />
                    Eliminar turno
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-sm text-error">¿Confirmas eliminar? No se puede deshacer.</span>
                    <button
                      onClick={handleDelete}
                      disabled={deleting}
                      className="rounded-xl bg-error px-4 py-2 text-sm font-semibold text-on-surface transition hover:opacity-90 disabled:opacity-60"
                    >
                      {deleting ? "Eliminando..." : "Sí, eliminar"}
                    </button>
                    <button
                      onClick={() => setConfirmingDelete(false)}
                      className="text-sm text-on-surface-variant hover:text-on-surface"
                    >
                      Cancelar
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
