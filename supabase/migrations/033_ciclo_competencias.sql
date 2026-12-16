-- Aplicación MANUAL. Requiere 006, preparación 021/022/024 y programación 027; no depende de 032.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
lock table public.competencias, public.competencia_control_deportivo, public.inscripciones in access exclusive mode;
do $$ begin
  if to_regprocedure('public.autorizar_preparacion_022()') is null
    or to_regprocedure('public.validar_entrega_preparacion_024()') is null
    or to_regprocedure('privado_inscripciones.validar_inscripcion_004()') is null
    or to_regclass('public.programacion_reservas') is null
    or to_regclass('public.competencia_formato_final_021') is null then
    raise exception '033 requiere inscripciones 006, preparación 021/022/024 y programación 027' using errcode='55000';
  end if;
  if exists(select 1 from pg_catalog.pg_constraint where conrelid='public.competencias'::regclass
    and pg_catalog.pg_get_constraintdef(oid) like '%inscripciones_habilitadas%'
    and pg_catalog.pg_get_constraintdef(oid) like '%tarifa_clp%') then
    raise exception '033 requiere la corrección 006 de tarifa instalada; revisar catálogo' using errcode='55000';
  end if;
end $$;

-- Estado existente, sin estados paralelos. También protege las RPC SECURITY DEFINER.
create function public.administrable_033(p_id bigint) returns boolean
language sql volatile security definer set search_path='' as $$
  select not exists(select 1 from public.competencia_control_deportivo
    where competencia_id=p_id and estado_deportivo not in ('pendiente','preparada'))
$$;
revoke all on function public.administrable_033(bigint) from public,anon,service_role;
grant execute on function public.administrable_033(bigint) to authenticated;

-- Gate compartido con catálogos históricos + exclusión por bigint completo.
-- TRY/NOWAIT evita esperar con una fila hija retenida por UPDATE directo.
create function public.bloquear_competencia_033(p_id bigint) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not pg_catalog.pg_try_advisory_xact_lock_shared(2026003,1)
    or not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('spintrack:competencia:'||p_id::text,0)) then
    raise exception 'Configuración concurrente: recarga antes de reintentar' using errcode='40001';
  end if;
  begin
    perform 1 from public.competencias where id=p_id for update nowait;
  exception when lock_not_available then
    raise exception 'Competencia ocupada: recarga antes de reintentar' using errcode='40001';
  end;
end $$;
revoke all on function public.bloquear_competencia_033(bigint) from public,anon,authenticated,service_role;

create table public.preparacion_correcciones_033 (
  id bigint generated always as identity primary key,
  competencia_id bigint not null references public.competencias(id) on delete restrict,
  actor uuid not null references public.perfiles(id), ocurrido_en timestamptz not null default clock_timestamp(),
  transaccion bigint not null default txid_current(), revision_anterior timestamptz not null,
  motivo text not null check(length(btrim(motivo)) between 1 and 2000),
  referencia text not null check(length(btrim(referencia)) between 1 and 1000),
  preparacion_anterior jsonb not null, formatos_anteriores jsonb not null, respaldo_anterior jsonb
);
alter table public.preparacion_correcciones_033 enable row level security;
revoke all on public.preparacion_correcciones_033 from public,anon,authenticated,service_role;
revoke all on sequence public.preparacion_correcciones_033_id_seq from public,anon,authenticated,service_role;
grant select on public.preparacion_correcciones_033 to authenticated;
create policy correcciones_lectura_033 on public.preparacion_correcciones_033 for select to authenticated
using ((select public.es_juez_general()) or ((select public.es_administrador()) and public.administrable_033(competencia_id)));

create function public.correccion_autorizada_033(p_id bigint,p_revision timestamptz) returns boolean
language sql volatile security definer set search_path='' as $$
  select exists(select 1 from public.preparacion_correcciones_033 where competencia_id=p_id
    and revision_anterior=p_revision and actor=auth.uid() and transaccion=txid_current())
$$;
revoke all on function public.correccion_autorizada_033(bigint,timestamptz) from public,anon,authenticated,service_role;

create function public.autorizar_competencia_033() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform public.bloquear_competencia_033(case when tg_op='DELETE' then old.id else new.id end);
  if auth.uid() is null then raise exception 'Sesión requerida' using errcode='42501'; end if;
  if not public.administrable_033(case when tg_op='DELETE' then old.id else new.id end) then
    raise exception 'Competencia iniciada: gestión administrativa cerrada' using errcode='55000';
  end if;
  if public.es_juez_general() and tg_op='UPDATE' then
    -- Única mutación administrativa del Juez: cierre atómico al iniciar.
    if new.inscripciones_habilitadas=false and old.inscripciones_habilitadas
      and (to_jsonb(new)-'inscripciones_habilitadas')=(to_jsonb(old)-'inscripciones_habilitadas') then return new; end if;
  end if;
  if public.es_administrador() is distinct from true then raise exception 'Solo Administrador' using errcode='42501'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
drop trigger a_autorizar on public.competencias;
create trigger a_autorizar before insert or update or delete on public.competencias
for each row execute function public.autorizar_competencia_033();
create policy cierre_juez_033 on public.competencias for update to authenticated
using ((select public.es_juez_general()) and public.administrable_033(id))
with check ((select public.es_juez_general()) and public.administrable_033(id));
create policy limite_admin_033 on public.competencias as restrictive for update to authenticated
using (public.administrable_033(id)) with check (public.administrable_033(id));
create policy lectura_admin_033 on public.competencias as restrictive for select to authenticated
using (not (select public.es_administrador()) or public.administrable_033(id));
create policy lectura_control_admin_033 on public.competencia_control_deportivo as restrictive for select to authenticated
using (not (select public.es_administrador()) or public.administrable_033(competencia_id));

create or replace function public.validar_competencia_003() returns trigger
language plpgsql security definer set search_path='' as $$
declare d public.competencia_control_deportivo; ct public.categorias_temporada;
begin
  if tg_op='UPDATE' and (old.publicada or old.inscripciones_habilitadas) and (
    new.tarifa_clp is distinct from old.tarifa_clp or new.inscripcion_abre_en is distinct from old.inscripcion_abre_en
    or new.inscripcion_cierra_en is distinct from old.inscripcion_cierra_en) then
    raise exception 'Retirar publicación y cerrar inscripciones antes de cambiar condiciones administrativas' using errcode='23514';
  end if;
  select * into d from public.competencia_control_deportivo where competencia_id=new.id;
  if new.publicada or new.inscripciones_habilitadas then
    select * into ct from public.categorias_temporada where id=new.categoria_temporada_id;
    if ct.activo is distinct from true or ct.rama is null or ct.criterio_nacimiento='pendiente'
      or not exists(select 1 from public.reglamentos_temporada where id=ct.reglamento_id and estado_revision='validado')
      or not exists(select 1 from public.categorias where id=ct.categoria_id and activo)
      or not exists(select 1 from public.niveles where id=ct.nivel_id and activo) then
      raise exception 'Categoría o reglamento pendiente' using errcode='23514';
    end if;
  end if;
  if new.inscripciones_habilitadas and not exists(select 1 from public.fechas where id=new.fecha_id and estado='publicada') then
    raise exception 'Jornada no publicada' using errcode='23514';
  end if;
  if new.inscripcion_abre_en is not null and new.inscripcion_cierra_en is not null
    and new.inscripcion_abre_en >= new.inscripcion_cierra_en then raise exception 'Plazos inválidos' using errcode='23514'; end if;
  if new.publicada or new.inscripciones_habilitadas then
    if exists(select 1 from public.fechas f where f.id=new.fecha_id and
      ((new.inscripcion_abre_en at time zone 'America/Santiago')::date>f.fecha
       or (new.inscripcion_cierra_en at time zone 'America/Santiago')::date>f.fecha))
      or new.inscripcion_cierra_en>d.inicio_programado then
      raise exception 'Plazos posteriores a jornada o inicio programado' using errcode='23514';
    end if;
  end if;
  return new;
end $$;

-- Reemplazo de 022: preparación administrativa y transiciones deportivas separadas.
create or replace function public.autorizar_preparacion_022() returns trigger
language plpgsql security definer set search_path='' as $$
declare cid bigint;
begin
  cid:=case when tg_op='DELETE' then old.competencia_id else new.competencia_id end;
  perform public.bloquear_competencia_033(cid);
  if auth.uid() is null then raise exception 'Sesión requerida' using errcode='42501'; end if;
  if tg_table_name='competencia_control_deportivo' and tg_op='UPDATE' and public.es_juez_general() then
    if (to_jsonb(new)-'estado_deportivo'-'inicio_programado'-'actualizado_por'-'actualizado_en')
      is distinct from (to_jsonb(old)-'estado_deportivo'-'inicio_programado'-'actualizado_por'-'actualizado_en') then
      raise exception 'El Juez no configura la preparación administrativa' using errcode='42501';
    end if;
    if not old.configuracion_aprobada or not (
      (old.estado_deportivo='preparada' and new.estado_deportivo in ('preparada','en_curso'))
      or (old.estado_deportivo='en_curso' and new.estado_deportivo in ('en_curso','suspendida','finalizada'))
      or (old.estado_deportivo='suspendida' and new.estado_deportivo in ('suspendida','en_curso','finalizada'))) then
      raise exception 'Transición deportiva no autorizada' using errcode='55000';
    end if;
    if old.estado_deportivo<>'preparada' and new.inicio_programado is distinct from old.inicio_programado then
      raise exception 'Inicio histórico inmutable' using errcode='55000';
    end if;
    if old.estado_deportivo='preparada' and new.estado_deportivo='en_curso' then
      perform public.validar_inicio_033(cid,false);
      if not exists(select 1 from public.competencias where id=cid and activo and publicada)
        or (select count(*) from public.participantes_competencia where competencia_id=cid)<new.minimo_participantes then
        raise exception 'Competencia no disponible o mínimo de participantes pendiente' using errcode='23514';
      end if;
    end if;
    if new.inicio_programado is null or exists(select 1 from public.competencias c join public.fechas f on f.id=c.fecha_id
      where c.id=cid and ((new.inicio_programado at time zone 'America/Santiago')::date<>f.fecha or c.inscripcion_cierra_en>new.inicio_programado)) then
      raise exception 'Revisar horario deportivo y plazos' using errcode='23514';
    end if;
    new.actualizado_por:=auth.uid(); new.actualizado_en:=clock_timestamp(); return new;
  end if;
  if public.es_administrador() is distinct from true or not public.administrable_033(cid) then
    raise exception 'Preparación administrativa no autorizada' using errcode='42501';
  end if;
  if tg_table_name='competencia_control_deportivo' then
    if tg_op<>'DELETE' and new.estado_deportivo not in ('pendiente','preparada') then
      raise exception 'Solo el Juez General inicia la competencia' using errcode='42501';
    end if;
    if tg_op in ('UPDATE','DELETE') and old.configuracion_aprobada and not (
      tg_op='UPDATE' and not new.configuracion_aprobada and new.estado_deportivo='pendiente'
      and public.correccion_autorizada_033(cid,old.actualizado_en)) then
      raise exception 'Preparación entregada: no sobrescribir aprobación' using errcode='55000';
    end if;
  elsif exists(select 1 from public.competencia_control_deportivo where competencia_id=cid and configuracion_aprobada) then
    raise exception 'Formatos entregados: solo lectura' using errcode='55000';
  end if;
  if tg_op='DELETE' then return old; end if;
  new.actualizado_por:=auth.uid(); new.actualizado_en:=clock_timestamp();
  if tg_table_name='competencia_control_deportivo' then
    if new.configuracion_aprobada then new.aprobado_por:=auth.uid(); new.aprobado_en:=clock_timestamp();
    else new.aprobado_por:=null; new.aprobado_en:=null; end if;
  end if;
  return new;
end $$;

-- Proteger también respaldo complementario y su RPC/regularización.
create function public.proteger_respaldo_033() returns trigger
language plpgsql security definer set search_path='' as $$
declare cid bigint;
begin
  cid:=case when tg_op='DELETE' then old.competencia_id else new.competencia_id end;
  perform public.bloquear_competencia_033(cid);
  if public.es_administrador() is distinct from true or not public.administrable_033(cid) then
    raise exception 'Respaldo administrativo cerrado' using errcode='42501';
  end if;
  if tg_op='DELETE' then return old; end if; return new;
end $$;
create trigger a_cierre_033 before insert or update or delete on public.competencia_formato_final_021
for each row execute function public.proteger_respaldo_033();

create function public.iniciar_competencia_033(p_competencia_id bigint) returns boolean
language plpgsql security definer set search_path='' as $$
declare d public.competencia_control_deportivo;
begin
  if auth.uid() is null or public.es_juez_general() is distinct from true then raise exception 'Solo Juez General' using errcode='42501'; end if;
  perform public.bloquear_competencia_033(p_competencia_id);
  perform 1 from public.competencias where id=p_competencia_id and activo and publicada for update;
  if not found then raise exception 'Competencia no disponible' using errcode='55000'; end if;
  select * into d from public.competencia_control_deportivo where competencia_id=p_competencia_id for update;
  if d.estado_deportivo is distinct from 'preparada' or not d.configuracion_aprobada then
    raise exception 'Preparación administrativa pendiente o competencia ya iniciada' using errcode='55000';
  end if;
  if (select count(*) from public.participantes_competencia where competencia_id=p_competencia_id)<d.minimo_participantes then
    raise exception 'Faltan participantes confirmados para el mínimo aprobado' using errcode='23514';
  end if;
  perform public.validar_inicio_033(p_competencia_id,true);
  update public.competencias set inscripciones_habilitadas=false where id=p_competencia_id and inscripciones_habilitadas;
  update public.competencia_control_deportivo set estado_deportivo='en_curso' where competencia_id=p_competencia_id;
  return true;
end $$;
revoke all on function public.iniciar_competencia_033(bigint) from public,anon,service_role;
grant execute on function public.iniciar_competencia_033(bigint) to authenticated;
revoke all on function public.autorizar_competencia_033(),public.proteger_respaldo_033() from public,anon,authenticated,service_role;

-- Los cuerpos revisados de los validadores se incorporan a continuación.

create or replace function public.validar_control_deportivo_003() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.competencias; ct public.categorias_temporada; r public.reglamentos_temporada;
begin
  select * into c from public.competencias where id = new.competencia_id;
  if c.id is null then raise exception 'Competencia inexistente' using errcode = '23503'; end if;
  if tg_op = 'UPDATE' then
    if old.estado_deportivo in ('finalizada','cancelada') then
      raise exception 'Estado deportivo terminal; no sobrescribir el cierre' using errcode = '23514';
    end if;
    if old.configuracion_aprobada and not (not new.configuracion_aprobada and new.estado_deportivo='pendiente'
      and public.correccion_autorizada_033(new.competencia_id,old.actualizado_en)) and (
      not new.configuracion_aprobada or (new.inicio_programado is distinct from old.inicio_programado and not public.es_juez_general())
      or new.minimo_participantes is distinct from old.minimo_participantes
      or new.grupo_minimo is distinct from old.grupo_minimo or new.grupo_maximo is distinct from old.grupo_maximo
      or new.formato_competencia is distinct from old.formato_competencia or new.reglamento_id is distinct from old.reglamento_id
      or new.motivo_resolucion is distinct from old.motivo_resolucion or new.referencia_resolucion is distinct from old.referencia_resolucion) then
      raise exception 'Retirar publicación y cerrar inscripciones antes de cambiar reglas aprobadas' using errcode = '23514';
    end if;
    if c.inscripciones_habilitadas and new.estado_deportivo not in ('pendiente','preparada') then
      raise exception 'Cerrar inscripciones antes de iniciar o suspender la competencia' using errcode = '23514';
    end if;
  end if;
  if new.configuracion_aprobada then
    select * into ct from public.categorias_temporada where id = c.categoria_temporada_id;
    select * into r from public.reglamentos_temporada where id = new.reglamento_id;
    if not ct.activo or ct.rama is null or ct.criterio_nacimiento = 'pendiente'
      or ct.reglamento_id is null or ct.reglamento_id is distinct from new.reglamento_id
      or r.estado_revision is distinct from 'validado'
      or not exists (select 1 from public.categorias where id = ct.categoria_id and activo)
      or not exists (select 1 from public.niveles where id = ct.nivel_id and activo) then
      raise exception 'Categoría, rama o reglamento sin validar' using errcode = '23514';
    end if;
    if (select count(*) from public.competencia_formatos_sets where competencia_id = new.competencia_id) <> 5 then
      raise exception 'Falta configurar las cinco etapas de sets' using errcode = '23514';
    end if;
    if c.inscripcion_cierra_en > new.inicio_programado then
      raise exception 'El cierre de inscripción es posterior al inicio' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
create or replace function privado_inscripciones.validar_inscripcion_004() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.competencias; d public.competencia_control_deportivo;
  j public.jugadores; ct public.categorias_temporada; h public.habilitaciones_jugador_categoria;
  f public.fechas; r public.reglamentos_temporada; instante timestamptz;
begin
  if auth.uid() is null then raise exception 'Sesión requerida' using errcode='42501'; end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Inscripciones requiere READ COMMITTED' using errcode='25000';
  end if;
  perform public.bloquear_competencia_033(new.competencia_id);
  select * into c from public.competencias where id=new.competencia_id for update;
  if not found then raise exception 'Competencia inexistente' using errcode='23503'; end if;
  select * into j from public.jugadores where id=new.jugador_id for share;
  if not found then raise exception 'Jugador inexistente' using errcode='23503'; end if;
  if not public.administrable_033(c.id) then raise exception 'Competencia iniciada; inscripciones cerradas' using errcode='55000'; end if;
  instante := clock_timestamp(); -- después de adquirir los bloqueos, no now() de inicio de transacción
  if tg_op='INSERT' then
    if new.estado <> 'pendiente' then raise exception 'Solicitud inicial pendiente' using errcode='23514'; end if;
    if public.es_administrador() then
      if j.perfil_id is distinct from auth.uid() and nullif(btrim(new.referencia_representacion),'') is null then
        raise exception 'Falta evidencia de representación' using errcode='23514';
      end if;
    elsif j.perfil_id is distinct from auth.uid() then
      raise exception 'Solo identidad deportiva propia o Administración autorizada' using errcode='42501';
    end if;
    new.creado_por := auth.uid(); new.creado_en := instante;
    new.motivo := null; new.referencia_resolucion := null;
  else
    if (new.id,new.jugador_id,new.competencia_id,new.creado_por,new.creado_en,new.referencia_representacion,new.solicitud_abre_en,new.solicitud_cierra_en)
      is distinct from (old.id,old.jugador_id,old.competencia_id,old.creado_por,old.creado_en,old.referencia_representacion,old.solicitud_abre_en,old.solicitud_cierra_en) then
      raise exception 'Identidad y solicitud inmutables' using errcode='23514';
    end if;
    if not ((old.estado='pendiente' and new.estado in ('aceptada','rechazada') and public.es_administrador())
      or (old.estado in ('pendiente','aceptada') and new.estado='cancelada' and public.es_administrador())) then
      raise exception 'Transición o rol no autorizado' using errcode='42501';
    end if;
    if nullif(btrim(new.motivo),'') is null or nullif(btrim(new.referencia_resolucion),'') is null then
      raise exception 'Requiere motivo y resolución documentada' using errcode='23514';
    end if;
    -- Cancelación administrativa solo instrumenta resolución externa documentada.
    -- No se infieren derechos de cancelación, reembolso ni reinscripción.
    new.antecedentes := old.antecedentes;
  end if;
  if new.estado in ('pendiente','aceptada') then
    select * into d from public.competencia_control_deportivo where competencia_id=c.id;
    select * into f from public.fechas where id=c.fecha_id;
    select * into ct from public.categorias_temporada where id=c.categoria_temporada_id;
    select * into r from public.reglamentos_temporada where id=ct.reglamento_id;
    select * into h from public.habilitaciones_jugador_categoria
      where jugador_id=j.id and categoria_temporada_id=ct.id;
    if not c.activo or not c.publicada
      or not public.administrable_033(c.id)
      or f.estado is distinct from 'publicada' then
      raise exception 'Competencia no disponible' using errcode='23514';
    end if;
    if tg_op='INSERT' then
      if not c.inscripciones_habilitadas then
        raise exception 'Nuevas solicitudes deshabilitadas' using errcode='23514';
      end if;
      if c.inscripcion_abre_en is null or c.inscripcion_cierra_en is null
        or instante < c.inscripcion_abre_en or instante >= c.inscripcion_cierra_en then
        raise exception 'Fuera del período [apertura,cierre)' using errcode='23514';
      end if;
      -- Evidencia temporal inmutable: no reinterpretar solicitudes si cambian plazos.
      new.solicitud_abre_en := c.inscripcion_abre_en;
      new.solicitud_cierra_en := c.inscripcion_cierra_en;
    elsif old.creado_en < old.solicitud_abre_en or old.creado_en >= old.solicitud_cierra_en then
      raise exception 'La solicitud no fue presentada a tiempo' using errcode='23514';
    end if;
    if d.inicio_programado is not null and instante >= d.inicio_programado then
      raise exception 'Inicio deportivo alcanzado; no hay excepción validada' using errcode='23514';
    end if;
    if (d.inicio_programado is not null and (d.inicio_programado at time zone 'America/Santiago')::date is distinct from f.fecha)
      or c.inscripcion_cierra_en > d.inicio_programado then
      raise exception 'Revisar inicio deportivo y día local' using errcode='23514';
    end if;
    if not j.activo or ct.activo is distinct from true or ct.rama is null or ct.criterio_nacimiento='pendiente'
      or r.estado_revision is distinct from 'validado'
      or not exists(select 1 from public.categorias where id=ct.categoria_id and activo)
      or not exists(select 1 from public.niveles where id=ct.nivel_id and activo)
      or h.estado is distinct from 'habilitado' or h.validado_por is null or h.validado_en is null
      or nullif(btrim(h.motivo),'') is null or nullif(btrim(h.referencia_evidencia),'') is null then
      raise exception 'Elegibilidad o aprobación pendiente' using errcode='23514';
    end if;
    if h.tipo_resolucion='ordinaria' and ct.criterio_nacimiento='rango_anios' and
      (j.fecha_nacimiento is null or extract(year from j.fecha_nacimiento) not between ct.anio_nacimiento_desde and ct.anio_nacimiento_hasta) then
      raise exception 'Nacimiento vigente requiere revisión deportiva' using errcode='23514';
    end if;
    -- No serializar filas completas en una columna visible al titular.
    new.antecedentes := jsonb_build_object(
      'habilitacion',jsonb_build_object('id',h.id,'estado',h.estado),
      'categoria',jsonb_build_object('id',ct.id,'codigo',ct.codigo,'rama',ct.rama),
      'reglamento',jsonb_build_object('id',r.id,'version',r.version),
      'tarifa_clp',c.tarifa_clp,'club_id',j.club_id,
      'localidad_procedencia_id',j.localidad_procedencia_id);
  end if;
  new.actualizado_por := auth.uid(); new.actualizado_en := instante;
  return new;
end;
$$;
create function public.programar_inicio_competencia_033(p_competencia_id bigint,p_inicio timestamptz) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or public.es_juez_general() is distinct from true then raise exception 'Solo Juez General' using errcode='42501'; end if;
  if p_inicio is null or not isfinite(p_inicio) then raise exception 'Horario inválido' using errcode='22023'; end if;
  perform public.bloquear_competencia_033(p_competencia_id);
  perform 1 from public.competencias where id=p_competencia_id for update;
  update public.competencia_control_deportivo set inicio_programado=p_inicio
    where competencia_id=p_competencia_id and estado_deportivo='preparada' and configuracion_aprobada;
  if not found then raise exception 'Competencia no disponible para programar inicio' using errcode='55000'; end if;
  return true;
end $$;
revoke all on function public.programar_inicio_competencia_033(bigint,timestamptz) from public,anon,service_role;
grant execute on function public.programar_inicio_competencia_033(bigint,timestamptz) to authenticated;
create or replace function public.validar_grupos_competencia(p_competencia_id bigint, p_grupos jsonb, p_metodo_distribucion text default 'manual', p_fuente_deportiva text default null, p_orden_siembra jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c public.competencias; f public.fechas; ct public.categorias_temporada;
  ctl public.competencia_control_deportivo; r public.reglamentos_temporada;
  v_total integer;
  v_seen bigint[] := array[]::bigint[];
  v_group jsonb;
  v_ids bigint[];
  v_numero integer;
  v_ordinal integer;
  v_jugador bigint;
  v_seed jsonb;
begin
  -- Mismo orden que 009: mutex de nomina antes de bloquear la competencia.
  perform pg_catalog.pg_advisory_xact_lock(2026003, 2);
  select * into c from public.competencias where id=p_competencia_id for update;
  if not found or c.activo is distinct from true or c.publicada is distinct from true then
    raise exception 'Competencia no disponible' using errcode='23514';
  end if;
  select * into f from public.fechas where id=c.fecha_id and temporada_id=c.temporada_id for share;
  select * into ct from public.categorias_temporada where id=c.categoria_temporada_id and temporada_id=c.temporada_id for share;
  select * into ctl from public.competencia_control_deportivo where competencia_id=c.id for share;
  select * into r from public.reglamentos_temporada where id=ct.reglamento_id and temporada_id=c.temporada_id for share;
  perform 1 from public.categorias where id=ct.categoria_id and activo for share;
  if not found then raise exception 'Categoria inactiva' using errcode='23514'; end if;
  perform 1 from public.niveles where id=ct.nivel_id and activo for share;
  if not found or f.estado is distinct from 'publicada' or ct.activo is distinct from true
    or ct.rama is null or ct.criterio_nacimiento is null or ct.criterio_nacimiento='pendiente'
    or ctl.configuracion_aprobada is distinct from true or ctl.inicio_programado is null
    or ctl.reglamento_id is distinct from r.id or r.id is null or r.estado_revision is distinct from 'validado'
    or nullif(pg_catalog.btrim(r.referencia_aprobacion),'') is null
    or ctl.grupo_minimo is distinct from 3 or ctl.grupo_maximo is distinct from 4
    or (select count(*) from public.competencia_formatos_sets where competencia_id=c.id) <> 5 then
    raise exception 'Jornada, preparacion o reglamento no disponibles para grupos ordinarios' using errcode='23514';
  end if;
  if ctl.estado_deportivo not in ('preparada','en_curso') then
    raise exception 'La competencia ya no permite organizar grupos' using errcode='55000';
  end if;
  if p_metodo_distribucion not in ('manual','sin_siembra','serpiente') then
    raise exception 'Método de distribución no válido' using errcode='22023';
  end if;
  if p_metodo_distribucion = 'serpiente' then
    raise exception 'La distribución serpiente aún no está implementada; no se puede afirmar una siembra inexistente' using errcode='0A000';
  end if;
  if p_fuente_deportiva is not null and p_fuente_deportiva not in ('ranking_liga','ranking_nacional','orden_manual_validado') then
    raise exception 'Fuente deportiva no válida' using errcode='22023';
  end if;
  if p_grupos is null or pg_catalog.jsonb_typeof(p_grupos) <> 'array' then
    raise exception 'La propuesta de grupos no es válida' using errcode='22023';
  end if;
  select count(*) into v_total from public.participantes_competencia where competencia_id = p_competencia_id;
  if v_total < greatest(4,ctl.minimo_participantes) then raise exception 'La competencia necesita al menos cuatro participantes confirmados' using errcode='23514'; end if;
  if (select count(*) from pg_catalog.jsonb_array_elements(p_grupos)) = 0 then raise exception 'La propuesta debe contener grupos' using errcode='22023'; end if;
  for v_group, v_ordinal in select value, ordinality::integer from pg_catalog.jsonb_array_elements(p_grupos) with ordinality loop
    if pg_catalog.jsonb_typeof(v_group) is distinct from 'object'
      or pg_catalog.jsonb_typeof(v_group->'jugador_ids') is distinct from 'array' then
      raise exception 'Cada grupo debe contener una lista de jugadores' using errcode='22023';
    end if;
    v_numero := coalesce(nullif(v_group->>'numero','')::integer, v_ordinal);
    v_ids := coalesce(array(select jsonb_array_elements_text(v_group->'jugador_ids')::bigint), array[]::bigint[]);
    if pg_catalog.cardinality(v_ids) not between 3 and 4 then raise exception 'Cada grupo debe tener tres o cuatro jugadores' using errcode='23514'; end if;
    if exists(select 1 from unnest(v_ids) x group by x having count(*) > 1) then raise exception 'Un jugador no puede repetirse dentro de un grupo' using errcode='22023'; end if;
    if v_numero <> v_ordinal then raise exception 'Los grupos deben numerarse consecutivamente' using errcode='22023'; end if;
    foreach v_jugador in array v_ids loop
      if v_jugador is null or v_jugador = any(v_seen) then raise exception 'Un jugador no puede aparecer en más de un grupo' using errcode='22023'; end if;
      if not exists(select 1 from public.participantes_competencia where competencia_id = p_competencia_id and jugador_id = v_jugador) then raise exception 'La propuesta contiene un jugador que no está confirmado en la competencia' using errcode='23514'; end if;
      v_seen := array_append(v_seen, v_jugador);
    end loop;
  end loop;
  if cardinality(v_seen) <> v_total or exists(select 1 from public.participantes_competencia where competencia_id = p_competencia_id and not (jugador_id = any(v_seen))) then
    raise exception 'La propuesta debe incluir exactamente toda la nómina confirmada' using errcode='23514';
  end if;
  if p_metodo_distribucion = 'serpiente' and p_fuente_deportiva is null then
    raise exception 'La distribución serpiente exige una fuente deportiva' using errcode='23514';
  end if;
  if p_metodo_distribucion = 'serpiente' and (p_orden_siembra is null or pg_catalog.jsonb_typeof(p_orden_siembra) <> 'array') then
    raise exception 'La distribución serpiente exige un orden de siembra completo' using errcode='23514';
  end if;
  if p_orden_siembra is not null then
    if pg_catalog.jsonb_typeof(p_orden_siembra) <> 'array'
      or (select count(*) from pg_catalog.jsonb_array_elements(p_orden_siembra)) <> v_total then
      raise exception 'El orden de siembra debe incluir exactamente toda la nómina' using errcode='23514';
    end if;
    if exists(select 1 from pg_catalog.jsonb_array_elements(p_orden_siembra) item where pg_catalog.jsonb_typeof(item) <> 'object' or (item->>'jugador_id') is null or (item->>'posicion_ranking') is null) then
      raise exception 'Cada siembra debe identificar jugador_id y posicion_ranking' using errcode='22023';
    end if;
    if exists(select 1 from pg_catalog.jsonb_array_elements(p_orden_siembra) item where (item->>'jugador_id') !~ '^[0-9]+$' or (item->>'posicion_ranking') !~ '^[0-9]+$' or (item->>'jugador_id')::numeric <= 0 or (item->>'posicion_ranking')::numeric <= 0) then
      raise exception 'jugador_id y posicion_ranking deben ser enteros positivos' using errcode='22023';
    end if;
    if exists(select 1 from pg_catalog.jsonb_array_elements(p_orden_siembra) item group by ((item->>'jugador_id')::numeric) having count(*) > 1)
      or exists(select 1 from pg_catalog.jsonb_array_elements(p_orden_siembra) item group by ((item->>'posicion_ranking')::numeric) having count(*) > 1)
      or exists(select 1 from pg_catalog.jsonb_array_elements(p_orden_siembra) item where (item->>'posicion_ranking')::numeric not between 1 and v_total)
      or exists(select 1 from pg_catalog.jsonb_array_elements(p_orden_siembra) item where not exists(select 1 from public.participantes_competencia pc where pc.competencia_id=p_competencia_id and pc.jugador_id=(item->>'jugador_id')::numeric)) then
      raise exception 'El orden de siembra no es completo, único o no corresponde a la nómina' using errcode='23514';
    end if;
  end if;
end;
$$;
-- Las dos vías (RPC y UPDATE directo del Juez) tienen el mismo contrato temporal.
create function public.validar_inicio_033(p_id bigint,p_cierre_atomico boolean) returns void
language plpgsql security definer set search_path='' as $$
declare c public.competencias; d public.competencia_control_deportivo; f public.fechas; instante timestamptz;
begin
  select * into strict c from public.competencias where id=p_id;
  select * into strict d from public.competencia_control_deportivo where competencia_id=p_id;
  select * into strict f from public.fechas where id=c.fecha_id for share nowait;
  instante:=clock_timestamp();
  if f.estado<>'publicada' or f.temporada_id<>c.temporada_id
    or (instante at time zone 'America/Santiago')::date<>f.fecha
    or d.inicio_programado is null or not isfinite(d.inicio_programado)
    or (d.inicio_programado at time zone 'America/Santiago')::date<>f.fecha
    or instante<d.inicio_programado then
    raise exception 'Inicio fuera de jornada o anterior al horario programado; no existe excepción deportiva' using errcode='23514';
  end if;
  if c.inscripcion_cierra_en is null or c.inscripcion_cierra_en>instante
    or c.inscripcion_cierra_en>d.inicio_programado
    or (not p_cierre_atomico and c.inscripciones_habilitadas) then
    raise exception 'El período de inscripción debe haber terminado y las inscripciones deben quedar cerradas' using errcode='23514';
  end if;
  if d.minimo_participantes is null or
    (select count(*) from public.participantes_competencia where competencia_id=p_id)<d.minimo_participantes then
    raise exception 'Mínimo de participantes pendiente' using errcode='23514';
  end if;
end $$;
revoke all on function public.validar_inicio_033(bigint,boolean) from public,anon,authenticated,service_role;

create function public.reabrir_preparacion_033(p_competencia_id bigint,p_revision timestamptz,p_motivo text,p_referencia text)
returns boolean language plpgsql security definer set search_path='' as $$
declare d public.competencia_control_deportivo;
begin
  if auth.uid() is null or public.es_administrador() is distinct from true then raise exception 'Solo Administrador' using errcode='42501'; end if;
  if nullif(btrim(p_motivo),'') is null or length(p_motivo)>2000
    or nullif(btrim(p_referencia),'') is null or length(p_referencia)>1000 then
    raise exception 'Motivo y referencia auténtica obligatorios' using errcode='22023';
  end if;
  perform public.bloquear_competencia_033(p_competencia_id);
  select * into d from public.competencia_control_deportivo where competencia_id=p_competencia_id for update;
  if d.competencia_id is null or d.estado_deportivo<>'preparada' or not d.configuracion_aprobada
    or d.actualizado_en is distinct from p_revision then
    raise exception 'Preparación no disponible o revisión desactualizada' using errcode='55000';
  end if;
  -- No invalidar grupos, encuentros, llaves ni resoluciones deportivas existentes.
  if exists(select 1 from public.grupos_competencia where competencia_id=p_competencia_id)
    or exists(select 1 from public.lotes_partidos_grupos where competencia_id=p_competencia_id)
    or exists(select 1 from public.eliminatorias_llaves where competencia_id=p_competencia_id) then
    raise exception 'Preparación consolidada: existen grupos, encuentros o llaves' using errcode='55000';
  end if;
  insert into public.preparacion_correcciones_033(competencia_id,actor,revision_anterior,motivo,referencia,preparacion_anterior,formatos_anteriores,respaldo_anterior)
  values(p_competencia_id,auth.uid(),d.actualizado_en,btrim(p_motivo),btrim(p_referencia),to_jsonb(d),
    (select coalesce(jsonb_agg(to_jsonb(f) order by etapa),'[]'::jsonb) from public.competencia_formatos_sets f where competencia_id=p_competencia_id),
    (select to_jsonb(f) from public.competencia_formato_final_021 f where competencia_id=p_competencia_id));
  update public.competencia_control_deportivo set configuracion_aprobada=false,estado_deportivo='pendiente' where competencia_id=p_competencia_id;
  return true;
end $$;
revoke all on function public.reabrir_preparacion_033(bigint,timestamptz,text,text) from public,anon,service_role;
grant execute on function public.reabrir_preparacion_033(bigint,timestamptz,text,text) to authenticated;

create or replace function public.resolver_inscripcion(p_inscripcion_id bigint,p_estado text,p_motivo text,p_referencia text)
returns void language plpgsql security definer set search_path='' as $$
declare cid bigint;
begin
  if auth.uid() is null or public.es_administrador() is distinct from true
    or p_estado is null or p_estado not in ('aceptada','rechazada','cancelada') then
    raise exception 'Resolución administrativa no autorizada' using errcode='42501';
  end if;
  select competencia_id into cid from public.inscripciones where id=p_inscripcion_id;
  if cid is null then raise exception 'Inscripción inexistente' using errcode='23503'; end if;
  perform public.bloquear_competencia_033(cid);
  update public.inscripciones set estado=p_estado,motivo=p_motivo,referencia_resolucion=p_referencia where id=p_inscripcion_id;
end $$;
create or replace function public.proteger_preparacion_partidos_011() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.lotes_partidos_grupos where competencia_id=old.competencia_id and estado='confirmado') then
    if tg_op='DELETE' or tg_table_name='competencia_formatos_sets' then raise exception 'Hay partidos: configuración bloqueada' using errcode='55000'; end if;
    if (to_jsonb(new)-'actualizado_en'-'actualizado_por'-'estado_deportivo') is distinct from
       (to_jsonb(old)-'actualizado_en'-'actualizado_por'-'estado_deportivo') then
      raise exception 'Hay partidos: preparación bloqueada' using errcode='55000'; end if;
  end if;
  if tg_op='DELETE' then return old; end if; return new;
end $$;
-- Solo disponibilidad de categorías: no revela ID, estado ni datos de competencias ocultas.
create function public.categorias_creables_033(p_temporada_id bigint,p_fecha_id bigint)
returns table(categoria_temporada_id bigint) language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or public.es_administrador() is distinct from true then raise exception 'Solo Administrador' using errcode='42501'; end if;
  return query select ct.id from public.categorias_temporada ct
    where ct.temporada_id=p_temporada_id and ct.activo
    and exists(select 1 from public.fechas f where f.id=p_fecha_id and f.temporada_id=p_temporada_id)
    and not exists(select 1 from public.competencias c where c.fecha_id=p_fecha_id and c.categoria_temporada_id=ct.id)
    order by ct.id;
end $$;
revoke all on function public.categorias_creables_033(bigint,bigint) from public,anon,service_role;
grant execute on function public.categorias_creables_033(bigint,bigint) to authenticated;

create policy lectura_inscripciones_admin_033 on public.inscripciones as restrictive for select to authenticated
using (not (select public.es_administrador()) or public.administrable_033(competencia_id));
create policy lectura_historial_admin_033 on public.inscripciones_historial as restrictive for select to authenticated
using (not (select public.es_administrador()) or exists(select 1 from public.inscripciones i
  where i.id=inscripcion_id and public.administrable_033(i.competencia_id)));

-- La nómina y los borradores de grupos preparan el inicio, no lo sustituyen.
-- Confirmar grupos, generar/asignar/jugar encuentros o registrar/confirmar actas sí exige inicio real.
create function public.exigir_inicio_operativo_033() returns trigger
language plpgsql security definer set search_path='' as $$
declare r jsonb; cid bigint; estado text;
begin
  r:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  if tg_table_name='grupos_competencia' and r->>'estado'<>'confirmado'
    and (tg_op='INSERT' or to_jsonb(old)->>'estado'<>'confirmado') then
    if tg_op='DELETE' then return old; end if; return new;
  end if;
  if r ? 'competencia_id' then cid:=(r->>'competencia_id')::bigint;
  elsif r ? 'llave_id' then
    select competencia_id into cid from public.eliminatorias_llaves where id=(r->>'llave_id')::bigint;
  elsif tg_table_name='eliminatorias_actas' then
    select k.competencia_id into cid from public.eliminatorias_partidos p join public.eliminatorias_llaves k on k.id=p.llave_id where p.id=(r->>'partido_id')::bigint;
  elsif tg_table_name='programacion_reservas' then
    select competencia_id into cid from public.partidos where id=(r->>'grupo_partido_id')::bigint;
    if cid is null then select k.competencia_id into cid from public.eliminatorias_partidos p join public.eliminatorias_llaves k on k.id=p.llave_id where p.id=(r->>'eliminatoria_partido_id')::bigint; end if;
  elsif r ? 'resultado_id' then
    select p.competencia_id into cid from public.resultados_partidos a join public.partidos p on p.id=a.partido_id where a.id=(r->>'resultado_id')::bigint;
  elsif r ? 'grupo_id' then
    select competencia_id into cid from public.grupos_competencia where id=(r->>'grupo_id')::bigint;
  else
    select competencia_id into cid from public.partidos where id=(r->>'partido_id')::bigint;
  end if;
  -- SHARE es compatible entre partidos distintos, pero serializa suspensión/cierre.
  select estado_deportivo into estado from public.competencia_control_deportivo where competencia_id=cid for share nowait;
  if estado is distinct from 'en_curso' then raise exception 'Debe iniciar deportivamente la competencia antes de operar' using errcode='55000'; end if;
  if tg_op='DELETE' then return old; end if; return new;
exception when lock_not_available then
  raise exception 'Cambio deportivo concurrente: recarga antes de reintentar' using errcode='40001';
end $$;
revoke all on function public.exigir_inicio_operativo_033() from public,anon,authenticated,service_role;
do $$ declare tabla text; begin
  foreach tabla in array array['grupos_competencia','lotes_partidos_grupos','partidos','partidos_arbitros',
    'resultados_partidos','resultados_partidos_eventos','resultados_partidos_observaciones',
    'clasificaciones_grupos_aprobaciones','eliminatorias_llaves','eliminatorias_cuadros','eliminatorias_partidos','eliminatorias_actas','eliminatorias_eventos','programacion_reservas'] loop
    execute format('create trigger a0_inicio_033 before insert or update or delete on public.%I for each row execute function public.exigir_inicio_operativo_033()',tabla);
  end loop;
end $$;
commit;
