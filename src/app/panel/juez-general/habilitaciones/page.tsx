import Link from "next/link";
import Form from "next/form";
import { DashboardShell } from "@/components/dashboard-shell";
import { JudgeNavigation } from "@/components/judge-navigation";
import { HabilitationForm } from "@/components/habilitation-form";
import { HabilitationRoster } from "@/components/habilitation-roster";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { validId } from "@/lib/catalogos";
import { PLAYER_COLUMNS, type PlayerRecord } from "@/lib/jugadores";
import type { Season, SeasonCategory, Rule, Concept } from "@/lib/temporadas-deportivas";
import { HABILITATIONS_PATH, HABILITATION_COLUMNS, HABILITATION_STATES, RESOLUTION_TYPES, filterHabilitationPlayers, eligibilityIssues, habilitationDisplayStatus, type Habilitation } from "@/lib/habilitaciones";

export const dynamic = "force-dynamic";
export const metadata = { title: "Habilitaciones deportivas · Juez General" };

export default async function HabilitationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const profile = await requireRole("juez_general");
  const raw = await searchParams;
  const query = Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, typeof value === "string" ? value : ""]));
  const q = (query.q ?? "").trim().slice(0, 100);
  const estado = ["sin_resolucion", ...Object.keys(HABILITATION_STATES)].includes(query.estado) ? query.estado : "todos";
  const tipo = Object.hasOwn(RESOLUTION_TYPES, query.tipo ?? "") ? query.tipo : "todos";
  const activo = ["activo", "inactivo"].includes(query.activo) ? query.activo : "todos";
  const cuenta = ["con", "sin"].includes(query.cuenta) ? query.cuenta : "todas";
  let seasons: Season[] = [], categories: SeasonCategory[] = [], rules: Rule[] = [], players: PlayerRecord[] = [], records: Habilitation[] = [], concepts: Concept[] = [], levels: Concept[] = [], clubs: { id: number; nombre: string }[] = [], locations: { id: number; nombre: string }[] = [];
  let failed = false;
  try {
    const db = await createClient();
    async function read<T>(table: string, columns: string, filters: Record<string, number> = {}): Promise<T[]> {
      const result: T[] = [];
      for (let offset = 0; ; offset += 500) {
        let request = db.from(table).select(columns).order("id");
        for (const [key, value] of Object.entries(filters)) request = request.eq(key, value);
        const { data, error } = await request.range(offset, offset + 499);
        if (error) throw new Error("Consulta no disponible");
        result.push(...(data ?? []) as T[]);
        if (!data || data.length < 500) return result;
      }
    }
    seasons = await read<Season>("temporadas", "id,nombre,anio");
    const season = validId(query.temporada ?? "") ? seasons.find(item => String(item.id) === query.temporada) : undefined;
    if (season) {
      [categories, rules, concepts, levels] = await Promise.all([
        read<SeasonCategory>("categorias_temporada", "id,temporada_id,categoria_id,nivel_id,codigo,rama,criterio_nacimiento,anio_nacimiento_desde,anio_nacimiento_hasta,reglamento_id,activo", { temporada_id: season.id }),
        read<Rule>("reglamentos_temporada", "id,temporada_id,version,titulo,estado_revision,referencia_aprobacion", { temporada_id: season.id }),
        read<Concept>("categorias", "id,nombre,activo"), read<Concept>("niveles", "id,nombre,activo"),
      ]);
      const category = validId(query.categoria ?? "") ? categories.find(item => String(item.id) === query.categoria) : undefined;
      if (category) [players, records, clubs, locations] = await Promise.all([
        read<PlayerRecord>("jugadores", PLAYER_COLUMNS),
        read<Habilitation>("habilitaciones_jugador_categoria", HABILITATION_COLUMNS, { categoria_temporada_id: category.id }),
        read<{ id: number; nombre: string }>("clubes", "id,nombre"), read<{ id: number; nombre: string }>("localidades", "id,nombre"),
      ]);
    }
  } catch { failed = true; }
  const season = seasons.find(item => String(item.id) === query.temporada);
  const category = categories.find(item => String(item.id) === query.categoria);
  const rule = rules.find(item => item.id === category?.reglamento_id) ?? null;
  const sportsCategory = category ? { ...category, catalogos_activos: !!concepts.find(item => item.id === category.categoria_id)?.activo && !!levels.find(item => item.id === category.nivel_id)?.activo } : null;
  const selected = validId(query.jugador ?? "") ? players.find(item => String(item.id) === query.jugador) : undefined;
  const byPlayer = new Map(records.map(record => [record.jugador_id, record]));
  const matches = filterHabilitationPlayers(players, records, { q, estado, tipo, activo, cuenta });
  const href = (changes: Record<string, string> = {}) => `${HABILITATIONS_PATH}?${new URLSearchParams({ temporada: season ? String(season.id) : "", categoria: category ? String(category.id) : "", q, estado, tipo, activo, cuenta, ...changes })}`;
  const categoryLabel = (item: SeasonCategory) => `${concepts.find(value => value.id === item.categoria_id)?.nombre ?? item.codigo} / ${levels.find(value => value.id === item.nivel_id)?.nombre ?? "Nivel pendiente"} · ${item.rama ?? "Rama pendiente"}${item.activo ? "" : " · Inactiva"}`;
  const birth = (player: PlayerRecord) => player.fecha_nacimiento?.split("-").reverse().join("-") ?? "Desconocido";
  const rosterRows = sportsCategory ? matches.map(player => {
    const record = byPlayer.get(player.id) ?? null;
    const issues = eligibilityIssues(player, sportsCategory, rule, record?.tipo_resolucion === "excepcion_documentada");
    return { id: player.id, nombre: player.nombre_completo, activo: player.activo, nacimiento: birth(player), cuenta: !!player.perfil_id, record, issues, status: habilitationDisplayStatus(record, issues), detailHref: `${href({ jugador: String(player.id) })}#habilitation-form` };
  }) : [];
  return <DashboardShell role={profile.rol} nombre={profile.nombre}>
    <JudgeNavigation current={HABILITATIONS_PATH}/><h2 className="text-2xl font-bold">Habilitaciones deportivas</h2>
    <p className="mb-5 mt-2 text-sm text-slate-600">Resoluciones por jugador, categoría individual y temporada. Una habilitación no constituye inscripción ni acredita por sí sola condición federativa.</p>
    <Form action={HABILITATIONS_PATH} className="panel-card mb-5 flex flex-wrap items-end gap-3"><label className="form-label">Temporada<select className="input" name="temporada" defaultValue={query.temporada ?? ""} required><option value="">Selecciona una temporada</option>{seasons.map(item => <option key={item.id} value={item.id}>{item.nombre} ({item.anio})</option>)}</select></label><button className="btn-primary">Consultar temporada</button></Form>
    {failed ? <p role="alert" className="panel-card">No se pudieron consultar jugadores y reglas. No se habilita el formulario hasta comprobar los datos. <Link className="underline" href={href()}>Reintentar</Link></p> : !season ? <p className="panel-card">{seasons.length ? "Selecciona una temporada existente." : "No hay temporadas disponibles."}</p> : <>
      <Form action={HABILITATIONS_PATH} className="panel-card mb-5 flex flex-wrap items-end gap-3"><input type="hidden" name="temporada" value={season.id}/><label className="form-label">Categoría individual<select className="input" name="categoria" defaultValue={query.categoria ?? ""} required><option value="">Selecciona una categoría</option>{categories.map(item => <option key={item.id} value={item.id}>{categoryLabel(item)}</option>)}</select></label><button className="btn-primary">Consultar categoría</button></Form>
      {!category ? <p className="panel-card">{categories.length ? "Selecciona una categoría válida de esta temporada." : "No hay categorías configuradas en esta temporada."}</p> : <>
        <section className="panel-card mb-5" aria-label="Reglas de elegibilidad"><h3 className="font-bold">{categoryLabel(category)}</h3><p>Nacimiento: {category.criterio_nacimiento === "rango_anios" ? `años ${category.anio_nacimiento_desde} a ${category.anio_nacimiento_hasta} (inclusive)` : category.criterio_nacimiento === "sin_limite" ? "Sin límite de nacimiento configurado" : "Criterio pendiente"}.</p><p>Reglamento: {rule ? `${rule.titulo} · ${rule.version} · ${rule.estado_revision}` : "Pendiente de asociar"}.</p><p className="mt-2 text-sm text-slate-600">La rama y la condición federativa deben revisarse documentalmente. No se deducen del nombre ni del club; el nacimiento se contrasta por año, sin inferir edades.</p></section>
        <Form action={HABILITATIONS_PATH} role="search" className="panel-card mb-5 flex flex-wrap items-end gap-3"><input type="hidden" name="temporada" value={season.id}/><input type="hidden" name="categoria" value={category.id}/><label className="form-label">Nombre o identificador<input className="input" name="q" type="search" maxLength={100} defaultValue={q}/></label><label className="form-label">Resolución<select className="input" name="estado" defaultValue={estado}><option value="todos">Todas</option><option value="sin_resolucion">Sin resolución registrada</option>{Object.entries(HABILITATION_STATES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label className="form-label">Tipo<select className="input" name="tipo" defaultValue={tipo}><option value="todos">Todos</option>{Object.entries(RESOLUTION_TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label className="form-label">Jugador<select className="input" name="activo" defaultValue={activo}><option value="todos">Todos</option><option value="activo">Activo</option><option value="inactivo">Inactivo</option></select></label><label className="form-label">Cuenta<select className="input" name="cuenta" defaultValue={cuenta}><option value="todas">Todas</option><option value="con">Con cuenta</option><option value="sin">Sin cuenta</option></select></label><button className="btn-primary">Filtrar</button><Link className="btn-secondary" href={href({ q: "", estado: "todos", tipo: "todos", activo: "todos", cuenta: "todas" })}>Limpiar</Link></Form>
        {matches.length ? <HabilitationRoster seasonId={season.id} categoryId={category.id} rows={rosterRows}/> : <section className="panel-card"><p>{players.length ? "No hay jugadores para estos filtros." : "No hay jugadores registrados. Administración debe registrarlos."}</p></section>}
        {query.jugador && !selected && <p role="alert" className="panel-card">El jugador seleccionado no está disponible.</p>}
        {selected && sportsCategory && <section className="space-y-4"><div className="panel-card"><h3 className="text-xl font-bold">{selected.nombre_completo} · Jugador #{selected.id}</h3><p>Nacimiento registrado: {birth(selected)} · {selected.perfil_id ? "Con cuenta vinculada" : "Sin cuenta vinculada"}.</p><p>Club: {clubs.find(item => item.id === selected.club_id)?.nombre ?? (selected.club_id ? `#${selected.club_id}` : "No registrado")} · Procedencia: {locations.find(item => item.id === selected.localidad_procedencia_id)?.nombre ?? (selected.localidad_procedencia_id ? `#${selected.localidad_procedencia_id}` : "No registrada")}.</p><h4 className="mt-3 font-semibold">Comprobaciones de habilitación ordinaria</h4>{eligibilityIssues(selected, sportsCategory, rule).length ? <ul className="list-inside list-disc text-sm text-amber-900">{eligibilityIssues(selected, sportsCategory, rule).map(reason => <li key={reason}>{reason}</li>)}</ul> : <p>Datos básicos compatibles; aún requiere revisión documental y resolución explícita del Juez.</p>}<p className="mt-3 text-sm">Una excepción documentada permite revisar un nacimiento desconocido o fuera de rango. No omite jugador activo, categoría, rama ni reglamento validados.</p><p className="text-sm">Motivo guardado: {byPlayer.get(selected.id)?.motivo ?? "Sin motivo registrado; antecedentes pendientes de revisión."}</p><p className="text-sm">Referencia guardada: {byPlayer.get(selected.id)?.referencia_evidencia ?? "No registrada"}.</p></div><HabilitationForm key={`${season.id}-${category.id}-${selected.id}`} seasonId={season.id} categoryId={category.id} playerId={selected.id} record={byPlayer.get(selected.id) ?? null} refreshHref={href({ jugador: String(selected.id) })}/></section>}
      </>}
    </>}
  </DashboardShell>;
}
