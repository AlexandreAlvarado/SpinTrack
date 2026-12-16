export const REGISTRATIONS_PATH = "/panel/juez-general/inscripciones";
// SELECT * está prohibido por los permisos de columnas de 004.
export const REGISTRATION_COLUMNS = "id,jugador_id,competencia_id,estado,creado_en,actualizado_en,antecedentes";
export const HISTORY_COLUMNS = "id,inscripcion_id,estado_anterior,estado_nuevo,actor,ocurrido_en,motivo,referencia_resolucion,antecedentes";
export const REGISTRATION_STATES = { pendiente: "Pendiente", aceptada: "Aceptada", rechazada: "Rechazada", cancelada: "Cancelada" } as const;
export type Registration = { id: number; jugador_id: number; competencia_id: number; estado: keyof typeof REGISTRATION_STATES; creado_en: string; actualizado_en: string; antecedentes: unknown };
export type RegistrationHistory = { id: number; inscripcion_id: number; estado_anterior: string | null; estado_nuevo: string; actor: string; ocurrido_en: string; motivo: string | null; referencia_resolucion: string | null; antecedentes: unknown };

export const ROSTER_STATES = { disponible: "Disponible", requiere_habilitacion: "Requiere habilitación", no_elegible: "No elegible", solicitud_pendiente: "Solicitud pendiente", ya_inscrito: "Ya inscrito" } as const;
export type RegistrationRosterRow = { id: number; nombre: string; clubId: number | null; club: string; cuenta: boolean; status: keyof typeof ROSTER_STATES; reason: string; ordinaryAllowed?: boolean; habilitationRevision?: string | null };
export function registrationPlayerState(existing: Registration | undefined, habilitation: { estado: string; validado_por: string | null; validado_en: string | null; motivo: string | null; referencia_evidencia: string | null } | undefined, issues: string[]): Pick<RegistrationRosterRow, "status" | "reason"> {
  if (existing) return existing.estado === "aceptada" ? { status: "ya_inscrito", reason: "Inscripción aceptada." } : existing.estado === "pendiente" ? { status: "solicitud_pendiente", reason: "Resolver la solicitud existente." } : { status: "no_elegible", reason: `Solicitud ${REGISTRATION_STATES[existing.estado].toLowerCase()} existente: el registro único no permite una nueva solicitud.` };
  if (habilitation?.estado === "no_habilitado") return { status: "no_elegible", reason: habilitation.motivo || "El Juez General no lo habilitó para esta categoría." };
  if (issues.length) return { status: "no_elegible", reason: issues.join(" ") };
  if (habilitation?.estado !== "habilitado" || !habilitation.validado_por || !habilitation.validado_en || !Number.isFinite(Date.parse(habilitation.validado_en)) || !habilitation.motivo?.trim() || !habilitation.referencia_evidencia?.trim()) return { status: "requiere_habilitacion", reason: "Falta habilitación vigente y documentada. Administración puede confirmar una ordinaria elegible; las excepciones y revisiones corresponden al Juez General." };
  return { status: "disponible", reason: "Habilitación deportiva vigente." };
}
export function filterRegistrationRoster(rows: RegistrationRosterRow[], q: string, club: string, status: string) {
  const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es");
  return rows.filter(row => (!q.trim() || normalize(`${row.nombre} #${row.id}`).includes(normalize(q.trim()))) && (!club || club === "todos" || String(row.clubId ?? "sin_club") === club) && (!status || status === "todos" || row.status === status));
}

// Presentation only: preserve stored evidence and hide legacy monetary fields,
// including snapshots nested in historical events.
export function sportsEvidence(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sportsEvidence);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "tarifa_clp").map(([key, item]) => [key, sportsEvidence(item)]));
  return value;
}

export function validateDecision(form: FormData) {
  const values: Record<string, string> = {};
  for (const key of ["estado", "motivo", "referencia"]) {
    const value = form.get(key);
    values[key] = typeof value === "string" ? value.trim() : "";
  }
  const valid = ["aceptada", "rechazada"].includes(values.estado) && values.motivo.length > 0 && values.motivo.length <= 2000 && values.referencia.length > 0 && values.referencia.length <= 1000 && form.get("confirmacion") === "revisada";
  return { values, valid };
}

export function decisionConfirmed(row: Registration | null, history: RegistrationHistory | null, id: number, competition: number, actor: string, values: Record<string, string>) {
  return !!row && !!history && row.id === id && row.competencia_id === competition && row.estado === values.estado && history.inscripcion_id === id && history.estado_anterior === "pendiente" && history.estado_nuevo === values.estado && history.actor === actor && history.motivo === values.motivo && history.referencia_resolucion === values.referencia && Number.isFinite(Date.parse(history.ocurrido_en)) && Date.parse(history.ocurrido_en) === Date.parse(row.actualizado_en);
}
