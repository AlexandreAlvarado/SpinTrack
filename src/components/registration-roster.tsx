"use client";

import { useActionState, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { registerPlayers, type BulkRegistrationState } from "@/app/panel/administrador/inscripciones/registration-actions";
import { ROSTER_STATES, filterRegistrationRoster, type RegistrationRosterRow } from "@/lib/inscripciones";

// Mismo patrón de habilitaciones masivas: selección por ID, 25 filas, máximo 100
// por envío y resultado individual. Una confirmación cubre ordinarias e inscripción.
export function RegistrationRoster({ seasonId, competitionId, rows, clubs, blockedReason, initialQ = "", initialClub = "todos" }: {
  seasonId: number; competitionId: number; rows: RegistrationRosterRow[]; clubs: { id: number; nombre: string }[]; blockedReason: string | null; initialQ?: string; initialClub?: string;
}) {
  const [state, action, pending] = useActionState(registerPlayers.bind(null, seasonId, competitionId), {} as BulkRegistrationState);
  const router = useRouter();
  const [q, setQ] = useState(initialQ), [club, setClub] = useState(initialClub), [status, setStatus] = useState("todos"), [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [reference, setReference] = useState("");
  const blocked = !!blockedReason;
  // Una habilitación confirmada sin solicitud permite reintentar la inscripción.
  const recorded = new Set(state.results?.filter(result => result.registrationId).map(result => result.playerId) ?? []);
  const available = new Set(rows.filter(row => !recorded.has(row.id) && (row.status === "disponible" || (row.status === "requiere_habilitacion" && row.ordinaryAllowed))).map(row => row.id));
  const selectedIds = [...selected].filter(id => available.has(id));
  const filtered = useMemo(() => filterRegistrationRoster(rows.map(row => row.status === "requiere_habilitacion" && row.ordinaryAllowed ? { ...row, status: "disponible" as const, reason: "Ordinaria al inscribir" } : row), q, club, status), [rows, q, club, status]);
  const pages = Math.max(1, Math.ceil(filtered.length / 25)), currentPage = Math.min(page, pages);
  const current = filtered.slice((currentPage - 1) * 25, currentPage * 25);
  const toggle = (id: number, checked: boolean) => setSelected(previous => { const next = new Set([...previous].filter(key => available.has(key))); if (checked && available.has(id) && next.size < 100) next.add(id); else if (!checked) next.delete(id); return next; });
  const pageIds = current.filter(row => available.has(row.id)).map(row => row.id);
  return <section className="space-y-2" aria-label="Catálogo de jugadores para inscribir">
    <div className="flex flex-wrap items-end gap-2 text-sm">
      <label className="form-label flex-1">Nombre o ID<input className="input" type="search" value={q} onChange={e => { setQ(e.target.value); setPage(1); }}/></label>
      <label className="form-label">Club<select className="input" value={club} onChange={e => { setClub(e.target.value); setPage(1); }}><option value="todos">Todos</option><option value="sin_club">Sin club</option>{clubs.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>
      <label className="form-label">Estado<select className="input" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="todos">Todos</option>{Object.entries(ROSTER_STATES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    </div>
    <p className="text-xs text-slate-600">{rows.length} jugadores activos · {available.size} seleccionables para esta operación · {selectedIds.length} seleccionados entre todas las páginas.</p>
    <p className="text-xs text-slate-600">Las ordinarias pendientes se resuelven al inscribir. Las excepciones y revisiones corresponden al Juez General.</p>
    {!available.size && <p role="status" className="text-sm">{!rows.length ? "No hay jugadores activos en el catálogo." : "No hay jugadores seleccionables. Revisa incompatibilidades o solicitudes existentes."}</p>}
    {blockedReason && <p role="status" className="text-sm text-amber-950">{blockedReason}</p>}
    <form action={action} className="space-y-2">
      {state.error && <p role="alert">{state.error}</p>}
      {state.results && <ul aria-live="polite" className="text-sm">{state.results.map(result => <li key={result.playerId}>{rows.find(row => row.id === result.playerId)?.nombre ?? `Jugador #${result.playerId}`}: {result.success ?? result.error}</li>)}</ul>}
      <fieldset disabled={pending} className="space-y-2">
        <input type="hidden" name="operacion" value="inscribir_seleccionados"/>
        {selectedIds.map(id => <span key={id}><input type="hidden" name="jugador_id" value={id}/><input type="hidden" name={`${id}.revision`} value={rows.find(row => row.id === id)?.habilitationRevision ?? ""}/></span>)}
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-2"><input type="checkbox" aria-label="Seleccionar disponibles de esta página" checked={!!pageIds.length && pageIds.every(id => selected.has(id))} disabled={blocked || !pageIds.length} onChange={e => pageIds.forEach(id => toggle(id, e.target.checked))}/></th><th>Jugador</th><th>Club</th><th>Estado</th><th>Motivo</th></tr></thead><tbody>{current.map(row => <tr key={row.id} className="border-t"><td className="p-2"><input type="checkbox" aria-label={`Seleccionar ${row.nombre} #${row.id}`} checked={selectedIds.includes(row.id)} disabled={blocked || !available.has(row.id)} onChange={e => toggle(row.id, e.target.checked)}/></td><th scope="row" className="py-2 font-medium">{row.nombre}<small className="block font-normal text-slate-500">#{row.id}{!row.cuenta ? " · sin cuenta" : ""}</small></th><td>{row.club}</td><td>{recorded.has(row.id) ? state.results?.find(result => result.playerId === row.id)?.registrationId ? "Solicitud registrada · actualizar" : "Habilitación confirmada · actualizar" : (row.status === "requiere_habilitacion" && row.ordinaryAllowed ? "Disponible" : ROSTER_STATES[row.status])}</td><td className="max-w-sm py-2 text-xs">{row.ordinaryAllowed && row.status === "disponible" ? "Ordinaria al inscribir" : row.status === "disponible" ? "Habilitado" : row.reason}</td></tr>)}</tbody></table></div>
        {!filtered.length && <p className="text-sm">No hay jugadores que coincidan con estos filtros.</p>}
        <div className="flex flex-wrap items-center gap-2 text-sm"><button type="button" className="btn-secondary" disabled={blocked} onClick={() => setSelected(new Set(filtered.filter(row => available.has(row.id)).slice(0, 100).map(row => row.id)))}>Seleccionar disponibles filtrados (hasta 100)</button><button type="button" className="btn-secondary" onClick={() => setSelected(new Set())}>Limpiar selección</button><span>Página {currentPage} de {pages}</span>{currentPage > 1 && <button type="button" className="btn-secondary" onClick={() => setPage(currentPage - 1)}>Anterior</button>}{currentPage < pages && <button type="button" className="btn-secondary" onClick={() => setPage(currentPage + 1)}>Siguiente</button>}</div>
        <label className="form-label text-sm">Referencia común del lote<input className="input" name="referencia" required maxLength={1000} value={reference} onChange={e => setReference(e.target.value)}/></label>
        <label className="flex gap-2 text-xs"><input type="checkbox" name="confirmacion" value="revisada" required/>Confirmo la representación y elegibilidad de los seleccionados (nacimiento, categoría, nivel, rama y reglamento), respaldadas por esta referencia. Autorizo su habilitación ordinaria si falta y su inscripción, sin conceder excepciones.</label>
        <button className="btn-primary" disabled={pending || blocked || !selectedIds.length}>{pending ? "Procesando…" : `Inscribir seleccionados (${selectedIds.length})`}</button>
      </fieldset>
    </form>
    <button type="button" className="btn-secondary" onClick={() => router.refresh()}>Actualizar catálogo y solicitudes</button>
  </section>;
}
