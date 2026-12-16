"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { validId } from "@/lib/catalogos";
import { REGISTRATION_COLUMNS } from "@/lib/inscripciones";
import { resolveRegistration } from "@/app/panel/juez-general/inscripciones/actions";
import { saveBulkAdministrativeHabilitations } from "@/app/panel/juez-general/habilitaciones/actions";

export type BulkRegistrationState = { error?: string; results?: { playerId: number; registrationId?: number; habilitationConfirmed?: boolean; success?: string; error?: string }[] };

export async function registerPlayers(seasonId: number, competitionId: number, _previous: BulkRegistrationState, form: FormData): Promise<BulkRegistrationState> {
  await requireRole("administrador");
  const ids = form.getAll("jugador_id");
  const read = (key: string) => typeof form.get(key) === "string" ? String(form.get(key)).trim() : "";
  const operation = read("operacion") || "inscribir";
  const unified = operation === "inscribir_seleccionados";
  const reference = read("referencia");
  const representation = read("representacion") || (unified ? reference : "");
  const reason = read("motivo") || (unified ? "Inscripción administrativa y habilitación ordinaria cuando corresponda, confirmadas por lote." : "");
  if (![seasonId, competitionId].every(id => validId(String(id))) || !ids.length || ids.length > 100 || ids.some(id => typeof id !== "string" || !validId(id)) || new Set(ids).size !== ids.length) return { error: "Selecciona de 1 a 100 jugadores válidos por envío." };
  if (!["inscribir_seleccionados", "inscribir", "habilitar", "habilitar_inscribir"].includes(operation) || (operation !== "habilitar" && !representation) || representation.length > 1000 || !reason || reason.length > 2000 || !reference || reference.length > 1000 || form.get("confirmacion") !== "revisada") return { error: "Indica una referencia auténtica que respalde la representación y elegibilidad del lote y confirma la operación." };
  if (!unified && operation !== "inscribir" && form.get("confirmacion_habilitacion") !== "ordinaria_revisada") return { error: "Confirma expresamente la revisión ordinaria de nacimiento, categoría, nivel, rama y reglamento." };
  const db = await createClient();
  const competition = await db.from("competencias").select("id,temporada_id,categoria_temporada_id,fecha_id,activo,publicada,inscripciones_habilitadas,inscripcion_abre_en,inscripcion_cierra_en").eq("id", competitionId).eq("temporada_id", seasonId).maybeSingle();
  const control = await db.from("competencia_control_deportivo").select("estado_deportivo,inicio_programado").eq("competencia_id", competitionId).maybeSingle();
  if (competition.error || !competition.data || control.error || (control.data && !["pendiente", "preparada"].includes(control.data.estado_deportivo))) return { error: "La competencia no está disponible para gestión administrativa. Recarga su estado." };
  if (unified) {
    const c = competition.data;
    const day = await db.from("fechas").select("estado").eq("id", c.fecha_id).eq("temporada_id", seasonId).maybeSingle();
    const now = Date.now(), opens = Date.parse(c.inscripcion_abre_en), closes = Date.parse(c.inscripcion_cierra_en);
    if (!c.activo || !c.publicada || !c.inscripciones_habilitadas || day.error || day.data?.estado !== "publicada" || !Number.isFinite(opens) || !Number.isFinite(closes) || now < opens || now >= closes || (control.data?.inicio_programado && now >= Date.parse(control.data.inicio_programado))) return { error: "Inscripciones no disponibles: revisa publicación, plazos y horario de inicio. No se habilitó ningún jugador." };
  }
  const results: NonNullable<BulkRegistrationState["results"]> = [];
  for (const id of ids) {
    const playerId = Number(id);
    let registrationId: number | undefined;
    let habilitationConfirmed = false;
    try {
      const existing = await db.from("inscripciones").select(REGISTRATION_COLUMNS).eq("competencia_id", competitionId).eq("jugador_id", playerId).maybeSingle();
      if (existing.error) { results.push({ playerId, error: "No se pudieron comprobar solicitudes previas. No se envió una nueva." }); continue; }
      if (existing.data && !(operation === "habilitar" && existing.data.estado === "pendiente")) { results.push({ playerId, error: "Ya tiene una solicitud o inscripción. Revisa el registro existente." }); continue; }
      if (operation !== "inscribir") {
        const resolution = await db.from("habilitaciones_jugador_categoria").select("estado,tipo_resolucion,motivo,referencia_evidencia,validado_por,validado_en").eq("jugador_id", playerId).eq("categoria_temporada_id", competition.data.categoria_temporada_id).maybeSingle();
        if (resolution.error) { results.push({ playerId, error: "No se pudo comprobar la habilitación vigente." }); continue; }
        const h = resolution.data;
        if (!(h?.estado === "habilitado" && h.validado_por && h.validado_en && h.motivo && h.referencia_evidencia)) {
          const ordinary = new FormData();
          for (const [key,value] of Object.entries({jugador_id:String(playerId),tipo_resolucion:"ordinaria",motivo:reason,referencia_evidencia:reference,confirmacion:"revisada",[`${playerId}.revision`]:read(`${playerId}.revision`)})) ordinary.set(key,value);
          const enabled = await saveBulkAdministrativeHabilitations(seasonId, competitionId, competition.data.categoria_temporada_id, {}, ordinary);
          const result = enabled.results?.find(row => row.playerId === playerId);
          if (enabled.error || !result?.success) { results.push({playerId,error:enabled.error ?? result?.error ?? "No se confirmó la habilitación ordinaria."}); continue; }
        }
        habilitationConfirmed = true;
        if (operation === "habilitar") { results.push({playerId,habilitationConfirmed,success:"Habilitación vigente confirmada. No se creó una inscripción."}); continue; }
      }
      // RPC vigente: revalida titularidad/representación, elegibilidad, plazos y estado bajo bloqueo.
      const requested = await db.rpc("solicitar_inscripcion", { p_jugador_id: playerId, p_competencia_id: competitionId, p_referencia_representacion: representation });
      if (requested.error || !validId(String(requested.data))) { results.push({ playerId, habilitationConfirmed, error: `${habilitationConfirmed ? "Habilitación confirmada; " : ""}no se confirmó la solicitud. Revisa plazos, representación y concurrencia; recarga antes de reintentar.` }); continue; }
      registrationId = Number(requested.data);
      const decision = new FormData();
      for (const [key, value] of Object.entries({ estado: "aceptada", motivo: reason, referencia: reference, confirmacion: "revisada" })) decision.set(key, value);
      const admitted = await resolveRegistration(registrationId, competitionId, {}, decision);
      results.push(admitted.success ? { playerId, registrationId, habilitationConfirmed, success: "Inscrito; admisión e historial confirmados." } : { playerId, registrationId, habilitationConfirmed, error: "Solicitud creada; admisión sin confirmar. Recarga y revisa la gestión individual antes de reintentar." });
    } catch { results.push({ playerId, registrationId, habilitationConfirmed, error: "Operación sin confirmar. Recarga solicitudes e historial antes de reintentar." }); }
  }
  revalidatePath("/panel/administrador/inscripciones");
  revalidatePath("/panel/juez-general/inscripciones");
  return { results };
}
