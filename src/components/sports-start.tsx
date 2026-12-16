"use client";

import { useActionState } from "react";
import { sportsStart } from "@/app/panel/juez-general/inicio-actions";
import { localDateTime, repeatedHourChoice } from "@/lib/competencias";

export function SportsStart({ id, start }: { id: number; start: string | null }) {
  const [state, action, pending] = useActionState(sportsStart, {});
  return <section className="panel-card mb-4"><h3 className="font-bold">Competencia preparada · pendiente de inicio</h3>
    <form action={action} className="mt-3 flex flex-wrap items-end gap-3">
      <input type="hidden" name="competencia_id" value={id}/><input type="hidden" name="operacion" value="horario"/>
      <label className="form-label">Inicio deportivo (Santiago)<input className="input" name="inicio" type="datetime-local" defaultValue={localDateTime(start)} required/></label>
      <label className="form-label">Hora repetida<select className="input" name="ocurrencia" defaultValue={repeatedHourChoice(start)}><option value="">No corresponde</option><option value="primera">Primera</option><option value="segunda">Segunda</option></select></label>
      <button className="btn-secondary" disabled={pending}>Guardar horario</button>
    </form>
    <form action={action} className="mt-4 flex flex-wrap items-center gap-3">
      <input type="hidden" name="competencia_id" value={id}/><input type="hidden" name="operacion" value="iniciar"/>
      <label className="flex gap-2 text-sm"><input type="checkbox" name="confirmacion" value="revisada" required/>Revisé los antecedentes. El inicio cierra inscripciones y la gestión administrativa.</label>
      <button className="btn-primary" disabled={pending}>Iniciar competencia</button>
    </form>
    {state.error && <p role="alert" className="mt-3">{state.error}</p>}{state.success && <p role="status" className="mt-3">{state.success}</p>}
  </section>;
}
