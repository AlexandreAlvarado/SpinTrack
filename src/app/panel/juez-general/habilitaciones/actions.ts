"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { validId, type CatalogState } from "@/lib/catalogos";
import { PLAYER_COLUMNS, validBirthDate, type PlayerRecord } from "@/lib/jugadores";
import type { Rule, SeasonCategory } from "@/lib/temporadas-deportivas";
import { HABILITATIONS_PATH, HABILITATION_COLUMNS, eligibilityIssues, habilitationRevision, habilitationError, validateHabilitation, type Habilitation } from "@/lib/habilitaciones";

export type BulkHabilitationResult = { playerId: number; success?: string; error?: string };
export type BulkHabilitationState = { error?: string; results?: BulkHabilitationResult[] };

async function saveHabilitationForContext(competitionId: number | null, seasonId: number, categoryId: number, playerId: number, revision: string | null, _previous: CatalogState, form: FormData): Promise<CatalogState> {
  const profile = await requireRole(competitionId === null ? "juez_general" : "administrador");
  if (![seasonId, categoryId, playerId].every(id => validId(String(id)))) return { error: "Identificadores inválidos." };
  if (competitionId !== null && (!validId(String(competitionId)) || form.get("estado") !== "habilitado" || form.get("tipo_resolucion") !== "ordinaria")) return { error: "Administración solo concede habilitaciones ordinarias antes del inicio." };
  const result = validateHabilitation(form);
  if (Object.keys(result.errors).length) return { error: "Revisa la resolución y sus antecedentes.", values: result.values, errors: result.errors };
  try {
    const db = await createClient();
    const [player, category, existing] = await Promise.all([
      db.from("jugadores").select(PLAYER_COLUMNS).eq("id", playerId).maybeSingle(),
      db.from("categorias_temporada").select("id,temporada_id,categoria_id,nivel_id,codigo,rama,criterio_nacimiento,anio_nacimiento_desde,anio_nacimiento_hasta,reglamento_id,activo").eq("id", categoryId).eq("temporada_id", seasonId).maybeSingle(),
      db.from("habilitaciones_jugador_categoria").select(HABILITATION_COLUMNS).eq("jugador_id", playerId).eq("categoria_temporada_id", categoryId).maybeSingle(),
    ]);
    if (player.error || category.error || existing.error || !player.data || !category.data) return { error: "No se pudieron comprobar el jugador y la categoría de esta temporada. No se guardó la resolución.", values: result.values };
    const old = existing.data as Habilitation | null;
    if (competitionId !== null && player.data.fecha_nacimiento && !validBirthDate(player.data.fecha_nacimiento)) return { error: "Nacimiento inválido: requiere revisión, no habilitación ordinaria." };
    if (habilitationRevision(old) !== revision) return { error: "La resolución cambió en otra sesión. Recarga antes de editar.", values: result.values };
    if (result.payload.estado === "habilitado") {
      const ct = category.data as SeasonCategory;
      const [rule, concept, level] = await Promise.all([
        ct.reglamento_id ? db.from("reglamentos_temporada").select("id,temporada_id,estado_revision,referencia_aprobacion").eq("id", ct.reglamento_id).eq("temporada_id", seasonId).maybeSingle() : Promise.resolve({ data: null, error: null }),
        db.from("categorias").select("activo").eq("id", ct.categoria_id).maybeSingle(),
        db.from("niveles").select("activo").eq("id", ct.nivel_id).maybeSingle(),
      ]);
      if (rule.error || concept.error || level.error) return { error: "No se pudieron comprobar las reglas vigentes. No se concedió la habilitación.", values: result.values };
      const issues = eligibilityIssues(player.data as PlayerRecord, { ...ct, catalogos_activos: !!concept.data?.activo && !!level.data?.activo }, rule.data as Rule | null, result.payload.tipo_resolucion === "excepcion_documentada");
      if (issues.length) return { error: issues.join(" "), values: result.values };
    }
    if (competitionId !== null) {
      const competition = await db.from("competencias").select("id").eq("id", competitionId).eq("temporada_id", seasonId).eq("categoria_temporada_id", categoryId).maybeSingle();
      if (competition.error || !competition.data) return { error: "Competencia no disponible para Administración." };
      if (old && (old.estado !== "pendiente" || old.tipo_resolucion !== "ordinaria")) return { error: "Conserva la resolución existente; requiere revisión del Juez General." };
      const response = await db.rpc("habilitar_ordinaria_administrador_034", { p_competencia_id: competitionId, p_jugador_id: playerId, p_revision: revision, p_motivo: result.payload.motivo, p_referencia: result.payload.referencia_evidencia });
      if (response.error) return { error: ["42883", "PGRST202"].includes(response.error.code ?? "") ? "La habilitación administrativa requiere aplicar manualmente la migración 034." : "No se confirmó la habilitación: revisa elegibilidad, estado deportivo y concurrencia." };
      const confirmed = await db.from("habilitaciones_jugador_categoria").select(HABILITATION_COLUMNS).eq("jugador_id", playerId).eq("categoria_temporada_id", categoryId).maybeSingle();
      if (confirmed.error || !confirmed.data || String(confirmed.data.id) !== String(response.data) || confirmed.data.estado !== "habilitado" || confirmed.data.tipo_resolucion !== "ordinaria" || confirmed.data.validado_por !== profile.id || !confirmed.data.validado_en) return { error: "Habilitación sin confirmar. Recarga antes de reintentar." };
      revalidatePath("/panel/administrador/inscripciones");
      revalidatePath(HABILITATIONS_PATH);
      return { success: "Habilitación ordinaria confirmada y auditada.", values: result.values };
    }
    // Lista cerrada, sin identidad modificable ni auditoría enviada por el navegador.
    let request;
    if (old) {
      request = db.from("habilitaciones_jugador_categoria").update(result.payload).eq("id", old.id).eq("jugador_id", playerId).eq("categoria_temporada_id", categoryId);
      for (const key of ["estado", "tipo_resolucion", "motivo", "referencia_evidencia", "validado_por", "validado_en"] as const) request = old[key] === null ? request.is(key, null) : request.eq(key, old[key]);
    } else request = db.from("habilitaciones_jugador_categoria").insert({ ...result.payload, jugador_id: playerId, categoria_temporada_id: categoryId });
    const saved = await request.select(HABILITATION_COLUMNS).maybeSingle();
    if (saved.error) return { error: habilitationError(saved.error.code), values: result.values };
    if (!saved.data || saved.data.estado !== result.payload.estado || saved.data.tipo_resolucion !== result.payload.tipo_resolucion || (result.payload.estado !== "pendiente" && (!saved.data.validado_por || !saved.data.validado_en))) return { error: "No se confirmó la resolución o cambió durante el guardado. Recarga antes de continuar.", values: result.values };
    revalidatePath(HABILITATIONS_PATH);
    return { success: "PostgreSQL confirmó la resolución deportiva. No constituye una inscripción.", values: result.values };
  } catch { return { error: "No se pudo confirmar la operación. Recarga y comprueba los registros antes de reintentar.", values: result.values }; }
}

async function saveBulkForContext(competitionId: number | null, seasonId: number, categoryId: number, _previous: BulkHabilitationState, form: FormData): Promise<BulkHabilitationState> {
  await requireRole(competitionId === null ? "juez_general" : "administrador");
  if (competitionId !== null && (form.get("confirmacion") !== "revisada" || ![null, "ordinaria"].includes(form.get("tipo_resolucion") as string | null))) return { error: "Confirma una habilitación ordinaria; las excepciones corresponden al Juez General." };
  const rawIds = form.getAll("jugador_id");
  if (!rawIds.length || rawIds.length > 100 || rawIds.some(value => typeof value !== "string" || !validId(value)) || new Set(rawIds).size !== rawIds.length) {
    return { error: "Selecciona entre 1 y 100 jugadores válidos." };
  }
  if (![seasonId, categoryId].every(id => validId(String(id)))) return { error: "La temporada o categoría no es válida." };
  const results: BulkHabilitationResult[] = [];
  const common = (key: string) => typeof form.get(key) === "string" ? String(form.get(key)).trim() : "";
  for (const rawId of rawIds) {
    const playerId = Number(rawId);
    const current = new FormData();
    current.set("estado", "habilitado");
    current.set("tipo_resolucion", common("tipo_resolucion") || "ordinaria");
    current.set("motivo", common("motivo"));
    current.set("referencia_evidencia", common("referencia_evidencia"));
    current.set("confirmacion", "revisada");
    try {
      if (form.get("reutilizar_antecedentes") === "si" && (!current.get("motivo") || !current.get("referencia_evidencia"))) {
        const db = await createClient();
        const antecedent = await db.from("habilitaciones_jugador_categoria").select(HABILITATION_COLUMNS).eq("jugador_id", playerId).eq("categoria_temporada_id", categoryId).maybeSingle();
        if (!antecedent.error && antecedent.data?.tipo_resolucion === current.get("tipo_resolucion") && antecedent.data.motivo && antecedent.data.referencia_evidencia) {
          current.set("motivo", antecedent.data.motivo);
          current.set("referencia_evidencia", antecedent.data.referencia_evidencia);
        }
      }
      const result = await saveHabilitationForContext(competitionId, seasonId, categoryId, playerId, common(`${playerId}.revision`) || null, {}, current);
      results.push({ playerId, success: result.success, error: result.error });
    } catch {
      results.push({ playerId, error: "No se pudo procesar este jugador. Comprueba el registro y reintenta." });
    }
  }
  revalidatePath(HABILITATIONS_PATH);
  return { results };
}

export async function saveHabilitation(seasonId: number, categoryId: number, playerId: number, revision: string | null, previous: CatalogState, form: FormData): Promise<CatalogState> {
  return saveHabilitationForContext(null, seasonId, categoryId, playerId, revision, previous, form);
}
export async function saveBulkHabilitations(seasonId: number, categoryId: number, previous: BulkHabilitationState, form: FormData): Promise<BulkHabilitationState> {
  return saveBulkForContext(null, seasonId, categoryId, previous, form);
}
export async function saveBulkAdministrativeHabilitations(seasonId: number, competitionId: number, categoryId: number, previous: BulkHabilitationState, form: FormData): Promise<BulkHabilitationState> {
  if (!validId(String(competitionId))) { await requireRole("administrador"); return { error: "Competencia inválida." }; }
  return saveBulkForContext(competitionId, seasonId, categoryId, previous, form);
}
