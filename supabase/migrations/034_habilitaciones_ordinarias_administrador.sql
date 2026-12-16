-- Aplicación MANUAL después de 033. No modifica datos ni migraciones aplicadas.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
do $$ begin
  if to_regprocedure('public.bloquear_competencia_033(bigint)') is null
    or to_regprocedure('public.administrable_033(bigint)') is null then
    raise exception '034 requiere 033 instalada' using errcode='55000';
  end if;
  if not exists(select 1 from pg_catalog.pg_trigger where tgrelid='public.habilitaciones_jugador_categoria'::regclass
    and tgname='a_autorizar' and tgfoid='public.autorizar_configuracion_003()'::regprocedure and tgenabled='O') then
    raise exception '034: autorización de habilitaciones inesperada; revisar antes de aplicar' using errcode='55000';
  end if;
end $$;

create table public.habilitaciones_admin_historial_034 (
  id bigint generated always as identity primary key,
  competencia_id bigint not null references public.competencias(id) on delete restrict,
  jugador_id bigint not null references public.jugadores(id) on delete restrict,
  categoria_temporada_id bigint not null references public.categorias_temporada(id) on delete restrict,
  actor uuid not null references public.perfiles(id), ocurrido_en timestamptz not null default clock_timestamp(),
  transaccion bigint not null default txid_current(), anterior jsonb, posterior jsonb,
  motivo text not null check(length(btrim(motivo)) between 1 and 2000),
  referencia text not null check(length(btrim(referencia)) between 1 and 1000)
);
alter table public.habilitaciones_admin_historial_034 enable row level security;
revoke all on public.habilitaciones_admin_historial_034 from public,anon,authenticated,service_role;
revoke all on sequence public.habilitaciones_admin_historial_034_id_seq from public,anon,authenticated,service_role;
grant select on public.habilitaciones_admin_historial_034 to authenticated;
create policy historial_operadores_034 on public.habilitaciones_admin_historial_034 for select to authenticated
using ((select public.es_juez_general()) or ((select public.es_administrador()) and public.administrable_033(competencia_id)));

-- Sin política de escritura administrativa directa: solo la RPC estrecha autoriza
-- una transición concreta mediante un registro de auditoría no falsificable.
create function public.autorizar_habilitacion_034() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or tg_op='DELETE' then raise exception 'Operación no autorizada' using errcode='42501'; end if;
  if public.es_juez_general() then
    -- Conservar autorización, serialización y auditoría de las resoluciones deportivas.
    perform pg_catalog.pg_advisory_xact_lock(2026003,1);
  elsif public.es_administrador() then
    if new.estado<>'habilitado' or new.tipo_resolucion<>'ordinaria'
      or not exists(select 1 from public.habilitaciones_admin_historial_034 a
        where a.actor=auth.uid() and a.transaccion=txid_current()
          and a.jugador_id=new.jugador_id and a.categoria_temporada_id=new.categoria_temporada_id
          and a.motivo=new.motivo and a.referencia=new.referencia_evidencia
          and a.anterior is not distinct from (case when tg_op='UPDATE' then to_jsonb(old) else null end)
          and public.administrable_033(a.competencia_id)) then
      raise exception 'Solo habilitación ordinaria administrativa auditada' using errcode='42501';
    end if;
  else raise exception 'Solo Juez General o Administración autorizada' using errcode='42501';
  end if;
  if new.estado<>'pendiente' then new.validado_por:=auth.uid();new.validado_en:=clock_timestamp();
  else new.validado_por:=null;new.validado_en:=null;end if;
  return new;
end $$;
revoke all on function public.autorizar_habilitacion_034() from public,anon,authenticated,service_role;
drop trigger a_autorizar on public.habilitaciones_jugador_categoria;
create trigger a_autorizar before insert or update or delete on public.habilitaciones_jugador_categoria
for each row execute function public.autorizar_habilitacion_034();

create function public.habilitar_ordinaria_administrador_034(
  p_competencia_id bigint,p_jugador_id bigint,p_revision text,p_motivo text,p_referencia text
) returns bigint language plpgsql security definer set search_path='' as $$
declare c public.competencias; j public.jugadores; ct public.categorias_temporada;
  r public.reglamentos_temporada; h public.habilitaciones_jugador_categoria; hid bigint; audit_id bigint; expected jsonb;
begin
  if auth.uid() is null or public.es_administrador() is distinct from true then raise exception 'Solo Administrador' using errcode='42501'; end if;
  if nullif(btrim(p_motivo),'') is null or length(p_motivo)>2000
    or nullif(btrim(p_referencia),'') is null or length(p_referencia)>1000 then
    raise exception 'Motivo y referencia auténtica obligatorios' using errcode='22023';
  end if;
  perform public.bloquear_competencia_033(p_competencia_id);
  select * into c from public.competencias where id=p_competencia_id;
  if c.id is null or not c.activo or not public.administrable_033(c.id) then
    raise exception 'Competencia no disponible antes del inicio deportivo' using errcode='55000';
  end if;
  select * into j from public.jugadores where id=p_jugador_id for share nowait;
  select * into ct from public.categorias_temporada where id=c.categoria_temporada_id and temporada_id=c.temporada_id for share nowait;
  select * into r from public.reglamentos_temporada where id=ct.reglamento_id and temporada_id=c.temporada_id for share nowait;
  perform 1 from public.categorias where id=ct.categoria_id and activo for share nowait;
  if not found then raise exception 'Categoría inactiva' using errcode='23514'; end if;
  perform 1 from public.niveles where id=ct.nivel_id and activo for share nowait;
  if not found or j.id is null or not j.activo or ct.id is null or not ct.activo
    or ct.rama is null or ct.criterio_nacimiento is null or ct.criterio_nacimiento not in ('sin_limite','rango_anios')
    or r.id is null or r.estado_revision<>'validado' or nullif(btrim(r.referencia_aprobacion),'') is null
    or (j.fecha_nacimiento is not null and (not isfinite(j.fecha_nacimiento)
      or j.fecha_nacimiento>(clock_timestamp() at time zone 'America/Santiago')::date))
    or (ct.criterio_nacimiento='rango_anios' and (j.fecha_nacimiento is null
      or ct.anio_nacimiento_desde is null or ct.anio_nacimiento_hasta is null
      or extract(year from j.fecha_nacimiento) not between ct.anio_nacimiento_desde and ct.anio_nacimiento_hasta)) then
    raise exception 'Elegibilidad ordinaria no validada; no se concede una excepción' using errcode='23514';
  end if;
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('spintrack:habilitacion:'||ct.id::text||':'||j.id::text,0)) then
    raise exception 'Resolución concurrente: recarga antes de reintentar' using errcode='40001';
  end if;
  select * into h from public.habilitaciones_jugador_categoria where jugador_id=j.id and categoria_temporada_id=ct.id for update nowait;
  if h.id is not null and (h.estado<>'pendiente' or h.tipo_resolucion<>'ordinaria') then
    raise exception 'Conservar resolución existente; excepciones y revisiones corresponden al Juez General' using errcode='55000';
  end if;
  expected:=case when h.id is null then 'null'::jsonb else jsonb_build_array(h.id,h.estado,h.tipo_resolucion,h.motivo,h.referencia_evidencia,h.validado_por,h.validado_en) end;
  if coalesce(p_revision::jsonb,'null'::jsonb) is distinct from expected then
    raise exception 'La habilitación cambió; recarga antes de confirmar' using errcode='40001';
  end if;
  insert into public.habilitaciones_admin_historial_034(competencia_id,jugador_id,categoria_temporada_id,actor,anterior,motivo,referencia)
    values(c.id,j.id,ct.id,auth.uid(),case when h.id is null then null else to_jsonb(h) end,btrim(p_motivo),btrim(p_referencia)) returning id into audit_id;
  if h.id is null then
    insert into public.habilitaciones_jugador_categoria(jugador_id,categoria_temporada_id,estado,tipo_resolucion,motivo,referencia_evidencia)
      values(j.id,ct.id,'habilitado','ordinaria',btrim(p_motivo),btrim(p_referencia)) returning id into hid;
  else
    update public.habilitaciones_jugador_categoria set estado='habilitado',tipo_resolucion='ordinaria',motivo=btrim(p_motivo),referencia_evidencia=btrim(p_referencia)
      where id=h.id returning id into hid;
  end if;
  update public.habilitaciones_admin_historial_034 set posterior=(select to_jsonb(resolution) from public.habilitaciones_jugador_categoria resolution where id=hid) where id=audit_id;
  return hid;
exception when lock_not_available then
  raise exception 'Datos en revisión concurrente: recarga antes de reintentar' using errcode='40001';
end $$;
revoke all on function public.habilitar_ordinaria_administrador_034(bigint,bigint,text,text,text) from public,anon,service_role;
grant execute on function public.habilitar_ordinaria_administrador_034(bigint,bigint,text,text,text) to authenticated;
commit;
