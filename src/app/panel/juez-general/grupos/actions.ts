"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { validId } from "@/lib/catalogos";

export type GroupState = { error?: string; success?: string; persistedStatus?: "sin_propuesta" | "borrador" | "confirmado" | "mixto"; distribution?: { numero: number; jugador_ids: number[] }[]; next?: string };

function readPayload(form: FormData) {
  const raw = form.get("grupos");
  const competition = form.get("competencia_id");
  if (typeof competition !== "string" || !validId(competition) || typeof raw !== "string") return null;
  try {
    const groups = JSON.parse(raw);
    if (!Array.isArray(groups)) return null;
    return { competitionId: Number(competition), groups };
  } catch { return null; }
}

export async function saveGroups(_previous: GroupState, form: FormData): Promise<GroupState> {
  await requireRole("juez_general");
  const payload = readPayload(form);
  if (!payload) return { error: "La propuesta de grupos no tiene un formato válido." };
  const reference = typeof form.get("referencia_trazabilidad") === "string" ? String(form.get("referencia_trazabilidad")).trim() : "";
  if (!reference) return { error: "Indica una referencia breve para guardar la propuesta." };
  let adjustments: unknown = [];
  try { adjustments = JSON.parse(typeof form.get("ajustes_manuales") === "string" ? String(form.get("ajustes_manuales") || "[]") : "[]"); } catch { return { error: "Los ajustes manuales no tienen un formato válido." }; }
  const db = await createClient();
  const result = await db.rpc("guardar_grupos_competencia", { p_competencia_id: payload.competitionId, p_grupos: payload.groups, p_referencia_trazabilidad: reference, p_ajustes_manuales: adjustments });
  if (result.error) {
    console.error("[grupos] guardar propuesta rechazado", { code: result.error.code, message: result.error.message, competitionId: payload.competitionId });
    if (result.error.code === "42883" || result.error.code === "42P01") return { error: "La organización de grupos aún no está disponible: falta aplicar la migración 010 en este entorno." };
    return { error: `PostgreSQL rechazó la propuesta (${result.error.code ?? "sin código"}). Recarga el estado real de los grupos y la competencia; no se confirmó ningún cambio.` };
  }
  revalidatePath("/panel/juez-general/grupos");
  revalidatePath("/panel/juez-general/participantes");
  return { success: "Propuesta de grupos guardada. Todavía no está confirmada." };
}

export async function confirmGroups(_previous: GroupState, form: FormData): Promise<GroupState> {
  await requireRole("juez_general");
  const competition = form.get("competencia_id");
  const reference = typeof form.get("referencia_trazabilidad") === "string" ? String(form.get("referencia_trazabilidad")).trim() : "";
  if (typeof competition !== "string" || !validId(competition) || !reference) return { error: "Falta la competencia o la referencia de confirmación." };
  const db = await createClient();
  const result = await db.rpc("confirmar_grupos_competencia", { p_competencia_id: Number(competition), p_referencia_trazabilidad: reference });
  if (result.error) {
    console.error("[grupos] confirmar propuesta rechazado", { code: result.error.code, message: result.error.message, competitionId: Number(competition) });
    if (result.error.code === "42883" || result.error.code === "42P01") return { error: "La organización de grupos aún no está disponible: falta aplicar la migración 010 en este entorno." };
    return { error: `PostgreSQL rechazó la confirmación (${result.error.code ?? "sin código"}). Revisa el inicio deportivo, la propuesta y la nómina; este código no significa que los grupos estén confirmados.` };
  }
  revalidatePath("/panel/juez-general/grupos");
  revalidatePath("/panel/juez-general/participantes");
  return { success: "Grupos confirmados. La nómina queda bloqueada para correcciones incompatibles." };
}

export async function confirmGroupsAndGenerate(_previous: GroupState, form: FormData): Promise<GroupState> {
  await requireRole("juez_general");
  const payload = readPayload(form);
  const reference = typeof form.get("referencia_trazabilidad") === "string" ? String(form.get("referencia_trazabilidad")).trim() : "";
  if (!payload || !reference || reference.length > 1000 || form.get("confirmacion") !== "revisada") return { error: "Confirma la distribución y el formato respaldado por la Liga e indica su referencia." };
  let adjustments: unknown;
  try { adjustments = JSON.parse(String(form.get("ajustes_manuales") ?? "[]")); } catch { return { error: "Ajustes manuales inválidos." }; }
  if (!Array.isArray(adjustments)) return { error: "Ajustes manuales inválidos." };
  const db = await createClient();
  const result = await db.rpc("confirmar_grupos_generar_partidos_035", { p_competencia_id: payload.competitionId, p_grupos: payload.groups, p_ajustes_manuales: adjustments, p_referencia: reference, p_confirmacion: true });
  if (result.error) return { error: ["42883", "42P01", "PGRST202"].includes(result.error.code) ? "Falta aplicar manualmente 035 para usar la confirmación y generación seguras." : "Operación sin confirmar. Recarga el estado persistido antes de reintentar; puede existir otra operación concurrente." };
  const data = result.data;
  const persistedStatus = ["sin_propuesta", "borrador", "confirmado", "mixto"].includes(data?.estado_grupos) ? data.estado_grupos as GroupState["persistedStatus"] : undefined;
  const distribution = persistedStatus === "confirmado" && Array.isArray(data?.grupos) ? data.grupos as GroupState["distribution"] : undefined;
  for (const path of ["/panel/juez-general/grupos", "/panel/juez-general/partidos", "/panel/juez-general/resultados", "/panel/juez-general/participantes", "/panel/juez-general"]) revalidatePath(path);
  if (data?.ok !== true || !validId(String(data.lote_id)) || !validId(String(data.temporada_id)) || !validId(String(data.fecha_id))) {
    const stage = data?.etapa === "inicio" ? `Estado deportivo: ${["pendiente", "preparada", "suspendida", "finalizada", "cancelada"].includes(data.estado_deportivo) ? data.estado_deportivo : "no disponible"}. Se requiere en_curso para confirmar grupos y generar partidos.` : data?.etapa === "guardar" ? "No se guardó la distribución editada." : data?.etapa === "confirmar" ? "No se confirmó la distribución. Revisa la nómina y las reglas." : data?.etapa === "generar" && persistedStatus === "confirmado" ? "Grupos confirmados; no se confirmó la generación de partidos. Puedes continuar desde esta etapa." : "Respuesta sin confirmar. Recarga el estado persistido antes de continuar.";
    return { persistedStatus, distribution, error: data?.codigo === "estado_mixto" ? "Hay grupos con estados distintos. No se modificaron; revisa el estado persistido." : data?.codigo === "lote_incompleto" ? "Lote confirmado incompleto: requiere revisión de integridad. No se modificaron los partidos confirmados." : data?.codigo === "lote_desactualizado" ? "El lote no coincide con el formato vigente. Revisa el lote existente sin sobrescribirlo." : stage };
  }
  return { persistedStatus: "confirmado", distribution, success: "Grupos confirmados y partidos generados. Revisa el lote en Gestionar partidos.", next: `/panel/juez-general/partidos?temporada=${data.temporada_id}&fecha=${data.fecha_id}&competencia=${payload.competitionId}` };
}

