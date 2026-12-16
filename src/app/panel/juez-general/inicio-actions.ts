"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { validId } from "@/lib/catalogos";
import { santiagoCandidates } from "@/lib/competencias";

export async function sportsStart(_previous: { error?: string; success?: string }, form: FormData): Promise<{ error?: string; success?: string }> {
  await requireRole("juez_general");
  const id = String(form.get("competencia_id") ?? "");
  if (!validId(id)) return { error: "Competencia inválida." };
  const db = await createClient();
  let error;
  if (form.get("operacion") === "horario") {
    const candidates = santiagoCandidates(String(form.get("inicio") ?? ""));
    const occurrence = String(form.get("ocurrencia") ?? "");
    if (!candidates.length || (candidates.length > 1 && !["primera", "segunda"].includes(occurrence))) return { error: "Indica un horario válido y su ocurrencia si se repite en Santiago." };
    const response = await db.rpc("programar_inicio_competencia_033", { p_competencia_id: Number(id), p_inicio: candidates[occurrence === "segunda" ? candidates.length - 1 : 0] });
    if (!response.error && response.data !== true) return { error: "No se confirmó el horario. Recarga antes de reintentar." };
    error = response.error;
  } else if (form.get("operacion") === "iniciar" && form.get("confirmacion") === "revisada") {
    const response = await db.rpc("iniciar_competencia_033", { p_competencia_id: Number(id) });
    if (!response.error && response.data !== true) return { error: "No se confirmó el inicio. Recarga antes de reintentar." };
    error = response.error;
  } else return { error: "Revisa y confirma expresamente el inicio deportivo." };
  if (error) return { error: ["42883", "PGRST202"].includes(error.code ?? "") ? "El inicio requiere instalar manualmente la migración 033." : error.message ?? "No se confirmó la operación." };
  for (const path of ["/panel/juez-general", "/panel/administrador/competencias", "/panel/administrador/preparacion"]) revalidatePath(path);
  return { success: "Operación deportiva confirmada." };
}
