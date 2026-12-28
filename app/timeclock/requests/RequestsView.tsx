"use client";

import { useState } from "react";
import Link from "next/link";
import { cancelShiftRequestAction, createAddShiftRequestAction, createShiftRequestAction, type ShiftRequestKind } from "@/app/actions/shiftRequests";
import { formatCivilDate } from "@/lib/dateTime";

type Shift = { id: string; date: string; startTime: string | null; endTime: string | null; branch: { name: string } | null };
type BranchOption = { id: string; name: string };
type RequestType = ShiftRequestKind | "ADD_SHIFT";
type Request = { id: string; type: RequestType; reason: string; status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED"; createdAt: string; proposedStartTime: string | null; proposedEndTime: string | null; proposedDate: string | null; proposedBranch: { name: string } | null; swapTargetUser: { name: string } | null; shift: Shift | null };
const LABELS: Record<RequestType, string> = { CANNOT_WORK: "No puedo trabajar", CHANGE_TIME: "Cambiar horario", SWAP: "Intercambiar turno", DAY_OFF: "Solicitar día libre", ADD_SHIFT: "Turno nuevo" };
const STATUS = { PENDING: "Pendiente", APPROVED: "Aprobada", REJECTED: "Rechazada", CANCELLED: "Cancelada" };

export default function RequestsView({ shifts, requests: initial, candidates, branches, initialShiftId }: { shifts: Shift[]; requests: Request[]; candidates: { id: string; name: string }[]; branches: BranchOption[]; initialShiftId?: string }) {
  const [requests, setRequests] = useState(initial);
  const [mode, setMode] = useState<"change" | "add">("change");
  const [shiftId, setShiftId] = useState(() => (initialShiftId && shifts.some((s) => s.id === initialShiftId) ? initialShiftId : shifts[0]?.id ?? ""));
  const [type, setType] = useState<ShiftRequestKind>("CANNOT_WORK");
  const [reason, setReason] = useState(""); const [start, setStart] = useState(""); const [end, setEnd] = useState(""); const [target, setTarget] = useState("");
  const [addDate, setAddDate] = useState(""); const [addBranchId, setAddBranchId] = useState(branches[0]?.id ?? ""); const [addStart, setAddStart] = useState(""); const [addEnd, setAddEnd] = useState(""); const [addReason, setAddReason] = useState("");
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState<string | null>(null);
  async function submit() { setBusy(true); setMessage(null); const result = await createShiftRequestAction({ shiftId, type, reason, proposedStartTime: start, proposedEndTime: end, swapTargetUserId: target }); setBusy(false); if (result.error) return setMessage(result.error); setMessage("Solicitud enviada para revisión."); window.location.reload(); }
  async function submitAdd() { setBusy(true); setMessage(null); const result = await createAddShiftRequestAction({ date: addDate, branchId: addBranchId, startTime: addStart, endTime: addEnd, reason: addReason }); setBusy(false); if (result.error) return setMessage(result.error); setMessage("Solicitud enviada para revisión."); window.location.reload(); }
  async function cancel(id: string) { const result = await cancelShiftRequestAction(id); if (result.error) return setMessage(result.error); setRequests((items) => items.map((item) => item.id === id ? { ...item, status: "CANCELLED" } : item)); }
  const inputClass = "mt-1 w-full rounded-xl border border-outline-variant bg-background p-3";
  return <main className="min-h-screen bg-background px-4 py-6 text-on-surface"><div className="mx-auto max-w-2xl space-y-6">
    <header><Link href="/timeclock/calendar" className="text-sm font-semibold text-on-surface-variant">← Mi horario</Link><h1 className="mt-3 text-3xl font-bold">Solicitudes</h1><p className="mt-1 text-sm text-on-surface-variant">Los cambios de horario y los turnos nuevos necesitan aprobación.</p></header>
    <section className="space-y-4 rounded-2xl border border-outline-variant bg-surface-container p-5"><h2 className="text-lg font-bold">Nueva solicitud</h2>
      <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Tipo de solicitud">
        <button type="button" onClick={() => { setMode("change"); setMessage(null); }} className={`rounded-xl px-3 py-2.5 text-sm font-bold ${mode === "change" ? "bg-primary text-on-primary" : "border border-outline-variant text-on-surface-variant"}`}>Cambiar un turno</button>
        <button type="button" onClick={() => { setMode("add"); setMessage(null); }} className={`rounded-xl px-3 py-2.5 text-sm font-bold ${mode === "add" ? "bg-primary text-on-primary" : "border border-outline-variant text-on-surface-variant"}`}>Solicitar turno nuevo</button>
      </div>
      {mode === "change" && (shifts.length === 0 ? <p className="text-sm text-on-surface-variant">No tienes turnos publicados próximos.</p> : <>
      <label className="block text-sm">Turno<select value={shiftId} onChange={(e) => setShiftId(e.target.value)} className={inputClass}>{shifts.map((s) => <option key={s.id} value={s.id}>{formatCivilDate(s.date, { weekday: "short", day: "numeric", month: "short" })} · {s.startTime}–{s.endTime} · {s.branch?.name}</option>)}</select></label>
      <label className="block text-sm">Tipo<select value={type} onChange={(e) => setType(e.target.value as ShiftRequestKind)} className={inputClass}>{(Object.entries(LABELS) as [RequestType, string][]).filter(([value]) => value !== "ADD_SHIFT").map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      {type === "CHANGE_TIME" && <div className="grid grid-cols-2 gap-3"><label className="text-sm">Nueva entrada<input type="time" value={start} onChange={(e) => setStart(e.target.value)} className={inputClass}/></label><label className="text-sm">Nueva salida<input type="time" value={end} onChange={(e) => setEnd(e.target.value)} className={inputClass}/></label></div>}
      {type === "SWAP" && <label className="block text-sm">Intercambiar con<select value={target} onChange={(e) => setTarget(e.target.value)} className={inputClass}><option value="">Selecciona un trabajador</option>{candidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <label className="block text-sm">Motivo<textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className={inputClass}/></label>
      {message && <p className="rounded-xl bg-secondary/10 p-3 text-sm text-secondary">{message}</p>}<button onClick={submit} disabled={busy} className="w-full rounded-xl bg-primary py-3 font-bold text-on-primary disabled:opacity-50">{busy ? "Enviando…" : "Enviar solicitud"}</button></>)}
      {mode === "add" && (branches.length === 0 ? <p className="text-sm text-on-surface-variant">No tienes sucursales asignadas; pide a administración que te asigne una para poder solicitar turnos.</p> : <>
      <label className="block text-sm">Fecha del turno<input type="date" value={addDate} onChange={(e) => setAddDate(e.target.value)} className={inputClass}/></label>
      <label className="block text-sm">Sucursal<select value={addBranchId} onChange={(e) => setAddBranchId(e.target.value)} className={inputClass}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <div className="grid grid-cols-2 gap-3"><label className="text-sm">Entrada<input type="time" value={addStart} onChange={(e) => setAddStart(e.target.value)} className={inputClass}/></label><label className="text-sm">Salida<input type="time" value={addEnd} onChange={(e) => setAddEnd(e.target.value)} className={inputClass}/></label></div>
      <label className="block text-sm">Motivo<textarea value={addReason} onChange={(e) => setAddReason(e.target.value)} rows={3} className={inputClass}/></label>
      {message && <p className="rounded-xl bg-secondary/10 p-3 text-sm text-secondary">{message}</p>}<button onClick={submitAdd} disabled={busy} className="w-full rounded-xl bg-primary py-3 font-bold text-on-primary disabled:opacity-50">{busy ? "Enviando…" : "Enviar solicitud"}</button></>)}
    </section>
    <section className="space-y-3"><h2 className="text-lg font-bold">Mis solicitudes</h2>{requests.length === 0 && <p className="rounded-xl border border-dashed border-outline-variant p-5 text-sm text-on-surface-variant">Aún no tienes solicitudes.</p>}{requests.map((r) => <article key={r.id} className="rounded-2xl border border-outline-variant bg-surface-container p-4"><div className="flex justify-between gap-3"><div><p className="font-bold">{LABELS[r.type]}</p>{r.type === "ADD_SHIFT" ? <p className="text-sm text-on-surface-variant">{r.proposedDate ? formatCivilDate(r.proposedDate) : "Sin fecha"} · {r.proposedStartTime}–{r.proposedEndTime} · {r.proposedBranch?.name}</p> : r.shift ? <p className="text-sm text-on-surface-variant">{formatCivilDate(r.shift.date)} · {r.shift.startTime}–{r.shift.endTime}</p> : null}</div><span className="h-fit rounded-full bg-surface-container-high px-3 py-1 text-xs font-bold">{STATUS[r.status]}</span></div><p className="mt-3 text-sm">{r.reason}</p>{r.status === "PENDING" && <button onClick={() => cancel(r.id)} className="mt-3 text-xs font-semibold text-error">Cancelar solicitud</button>}</article>)}</section>
  </div></main>;
}
