-- Aplicación manual. 033/034 aplicadas no se modifican.
-- Necesaria para evitar la ventana guardar/confirmar/generar de tres RPC separadas.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
do $$ begin
  if to_regprocedure('public.administrable_033(bigint)') is null
    or to_regprocedure('public.generar_partidos_grupos(bigint,boolean,text)') is null then
    raise exception '035 requiere ciclo 033 y partidos 011' using errcode='55000';
  end if;
end $$;
create function public.confirmar_grupos_generar_partidos_035(
  p_competencia_id bigint,p_grupos jsonb,p_ajustes_manuales jsonb,
  p_referencia text,p_confirmacion boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare estado text; actual jsonb; lote bigint; cantidad integer; codigo text; c public.competencias;
  lote_actual public.lotes_partidos_grupos; agregados integer; sets_actuales integer;
begin
  if auth.uid() is null or public.es_juez_general() is distinct from true then
    raise exception 'Solo Juez General' using errcode='42501';
  end if;
  if p_confirmacion is distinct from true or nullif(btrim(p_referencia),'') is null or length(p_referencia)>1000
    or jsonb_typeof(p_grupos) is distinct from 'array' or jsonb_typeof(p_ajustes_manuales) is distinct from 'array' then
    raise exception 'Confirme distribución y formato respaldado por la Liga; referencia obligatoria' using errcode='22023';
  end if;
  -- Mismo mutex heredado de nómina/grupos/partidos. No cambiar su orden ni esperar
  -- una fila retenida por una escritura directa que aguarda este mutex.
  if not pg_catalog.pg_try_advisory_xact_lock(2026003,2) then
    raise exception 'Operación concurrente; recargue' using errcode='40001';
  end if;
  select * into c from public.competencias where id=p_competencia_id for update nowait;
  if not found then raise exception 'Competencia ausente' using errcode='23514'; end if;
  select estado_deportivo into estado from public.competencia_control_deportivo where competencia_id=p_competencia_id for share nowait;
  if estado is distinct from 'en_curso' then
    return jsonb_build_object('ok',false,'etapa','inicio','codigo','55000','estado_deportivo',estado);
  end if;
  select count(*), coalesce(jsonb_agg(jsonb_build_object('numero',g.numero,'jugador_ids',
    (select jsonb_agg(m.jugador_id order by m.posicion) from public.grupo_participantes m where m.grupo_id=g.id)) order by g.numero),'[]'::jsonb)
    into cantidad,actual from public.grupos_competencia g where competencia_id=p_competencia_id;
  if exists(select 1 from public.grupos_competencia g where g.competencia_id=p_competencia_id and g.estado='confirmado') then
    if exists(select 1 from public.grupos_competencia g where g.competencia_id=p_competencia_id and g.estado<>'confirmado') then
      return jsonb_build_object('ok',false,'etapa','confirmar','codigo','estado_mixto','estado_grupos','mixto');
    end if;
    -- Ignorar payload obsoleto: jamás reescribir grupos confirmados.
    estado:='confirmado';
  else
    estado:=case when cantidad=0 then 'sin_propuesta' else 'borrador' end;
    begin
      if actual is distinct from p_grupos then
        perform public.guardar_grupos_competencia(p_competencia_id,p_grupos,p_referencia,'manual',null,null,p_ajustes_manuales);
        estado:='borrador';
        actual:=p_grupos;
      end if;
    exception when others then
      get stacked diagnostics codigo=returned_sqlstate;
      return jsonb_build_object('ok',false,'etapa','guardar','codigo',codigo,'estado_grupos',estado);
    end;
    begin
      perform public.confirmar_grupos_competencia(p_competencia_id,p_referencia);
      estado:='confirmado';
    exception when others then
      get stacked diagnostics codigo=returned_sqlstate;
      return jsonb_build_object('ok',false,'etapa','confirmar','codigo',codigo,'estado_grupos',estado);
    end;
  end if;
  -- La generación existente es atómica: un lote activo ya contiene sus cruces.
  -- Reutilizarlo, nunca descartarlo ni regenerarlo en una reanudación.
  select l.id into lote from public.lotes_partidos_grupos l where l.competencia_id=p_competencia_id and l.estado in ('borrador','confirmado');
  if lote is null then
    begin
      lote:=public.generar_partidos_grupos(p_competencia_id,true,p_referencia);
    exception when others then
      get stacked diagnostics codigo=returned_sqlstate;
      return jsonb_build_object('ok',false,'etapa','generar','codigo',codigo,'estado_grupos',estado,'grupos',actual);
    end;
  else
    begin
      select * into lote_actual from public.lotes_partidos_grupos where id=lote for update nowait;
      sets_actuales:=public.revisar_contexto_partidos_011(p_competencia_id);
      if lote_actual.mejor_de<>sets_actuales then
        return jsonb_build_object('ok',false,'etapa','generar','codigo','lote_desactualizado','estado_grupos',estado,'grupos',actual);
      end if;
      if lote_actual.estado='borrador' then
        -- Misma regla de pares de 011; completar solo lo ausente, sin tocar cruces,
        -- resultados, asignaciones ni identificadores existentes.
        insert into public.partidos(lote_id,competencia_id,grupo_id,jugador_a_id,jugador_b_id)
          select lote,p_competencia_id,g.id,a.jugador_id,b.jugador_id from public.grupos_competencia g
          join public.grupo_participantes a on a.grupo_id=g.id
          join public.grupo_participantes b on b.grupo_id=g.id and a.jugador_id<b.jugador_id
          where g.competencia_id=p_competencia_id and not exists(select 1 from public.partidos p
            where p.competencia_id=p_competencia_id and p.jugador_a_id=a.jugador_id and p.jugador_b_id=b.jugador_id);
        get diagnostics agregados=row_count;
        if agregados>0 then
          insert into public.partidos_grupos_historial(lote_id,competencia_id,evento,actor_id,referencia,motivo,instantanea)
            select lote,p_competencia_id,'generado',auth.uid(),btrim(p_referencia),'Continuación: cruces faltantes del borrador',
              jsonb_build_object('mejor_de',sets_actuales,'agregados',agregados,'partidos',jsonb_agg(to_jsonb(p) order by p.id)) from public.partidos p where lote_id=lote;
        end if;
      end if;
    exception when others then
      get stacked diagnostics codigo=returned_sqlstate;
      return jsonb_build_object('ok',false,'etapa','generar','codigo',codigo,'estado_grupos',estado,'grupos',actual);
    end;
  end if;
  if exists(select 1 from public.grupos_competencia g
    join public.grupo_participantes a on a.grupo_id=g.id
    join public.grupo_participantes b on b.grupo_id=g.id and a.jugador_id<b.jugador_id
    where g.competencia_id=p_competencia_id and not exists(select 1 from public.partidos p
      where p.lote_id=lote and p.grupo_id=g.id and p.jugador_a_id=a.jugador_id and p.jugador_b_id=b.jugador_id)) then
    return jsonb_build_object('ok',false,'etapa','generar','codigo','lote_incompleto','estado_grupos',estado,'grupos',actual);
  end if;
  return jsonb_build_object('ok',true,'etapa','completo','estado_grupos',estado,'grupos',actual,'lote_id',lote,'temporada_id',c.temporada_id,'fecha_id',c.fecha_id);
exception when lock_not_available then
  raise exception 'Operación concurrente; recargue' using errcode='40001';
end $$;
revoke all on function public.confirmar_grupos_generar_partidos_035(bigint,jsonb,jsonb,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.confirmar_grupos_generar_partidos_035(bigint,jsonb,jsonb,text,boolean) to authenticated;
commit;
