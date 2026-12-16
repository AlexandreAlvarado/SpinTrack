// Reutiliza el clúster temporal y la regresión deportiva real 023; sin red remota.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
const original = new URL('./023_habilitacion_arbitraje.test.mjs', import.meta.url);
let source = fs.readFileSync(original, 'utf8').replaceAll('import.meta.url', JSON.stringify(original.href));
const marker = '  const session = suffix =>';
assert.equal(source.split(marker).length, 2);
source = source.replace(marker, String.raw`
  // Dependencias reales: 033 se instala sin 025/032; deriva monetaria o 022 ausente falla cerrada.
  const cloneArgs033=args.map(x=>x==='liga_023_test'?'liga_033_dependencies':x);
  const made033=run('psql',args.map(x=>x==='liga_023_test'?'postgres':x),"set statement_timeout='25s';create database liga_033_dependencies template liga_023_test;");
  assert.equal(made033.status,0,made033.stderr);
  let dependency033=run('psql',cloneArgs033,file('supabase/migrations/027_mesas_programacion.sql')+file('supabase/migrations/033_ciclo_competencias.sql'));
  assert.equal(dependency033.status,0,dependency033.stderr);
  dependency033=run('psql',cloneArgs033,"alter table public.competencias add constraint fixture_tarifa033 check(not inscripciones_habilitadas or tarifa_clp is not null);"+file('supabase/migrations/033_ciclo_competencias.sql'));
  assert.notEqual(dependency033.status,0);assert.match(dependency033.stderr,/006/);
  dependency033=run('psql',cloneArgs033,"alter table public.competencias drop constraint fixture_tarifa033;drop function public.autorizar_preparacion_022() cascade;"+file('supabase/migrations/033_ciclo_competencias.sql'));
  assert.notEqual(dependency033.status,0);assert.match(dependency033.stderr,/021\/022\/024/);
  // Solo fixtures temporales: situar la jornada heredada en hoy y cerrar su período,
  // sin fabricar un inicio ni modificar resultados; después se iniciará mediante la RPC real.
  sql("begin;alter table public.fechas disable trigger user;update public.fechas set fecha=(clock_timestamp() at time zone 'America/Santiago')::date where id=4004;alter table public.fechas enable trigger user;alter table public.competencias disable trigger user;update public.competencias set inscripciones_habilitadas=false,inscripcion_abre_en=clock_timestamp()-interval '5 minutes',inscripcion_cierra_en=clock_timestamp()-interval '1 minute' where id in(4004,4005);alter table public.competencias enable trigger user;alter table public.competencia_control_deportivo disable trigger user;update public.competencia_control_deportivo set inicio_programado=clock_timestamp()-interval '30 seconds' where competencia_id in(4004,4005);alter table public.competencia_control_deportivo enable trigger user;commit;");
  for (const name033 of ['025_lectura_torneos_publicos.sql','026_ranking_oficial_2026.sql','027_mesas_programacion.sql','028_jornadas_y_aceptacion_legal.sql','029_editar_perfil_deportivo.sql','032_publicacion_deportiva_segura.sql']) sql(file('supabase/migrations/'+name033));
  const public033 = "set role anon;select public.consultar_torneos_publicos_032(4004);select public.consultar_ranking_publico_032();";
  const beforePublic033=sql(public033);
  const beforeHistory033=sql("select jsonb_agg(to_jsonb(h) order by id) from public.inscripciones_historial h;");
  sql(file('supabase/migrations/033_ciclo_competencias.sql'));
  assert.equal(sql(public033),beforePublic033,'Instalación conserva exactamente resultados públicos y ranking');
  assert.equal(sql("select jsonb_agg(to_jsonb(h) order by id) from public.inscripciones_historial h;"),beforeHistory033);
  const admin033 = judge.replace('000000000002','000000000001');
  const player033 = judge.replace('000000000002','000000000003');
  const deny033 = (query, code='42501') => "select public.reject004($q$"+query+"$q$,'"+code+"');";
  sql(admin033+"insert into public.fechas(id,temporada_id,numero,fecha,comuna,recinto,estado) values(4033,4004,99,(clock_timestamp() at time zone 'America/Santiago')::date,'Local','Local','publicada');");
  const cid033 = Number(sql(admin033+"insert into public.competencias(temporada_id,fecha_id,categoria_temporada_id,publicada,inscripciones_habilitadas,inscripcion_abre_en,inscripcion_cierra_en) values(4004,4033,4004,true,true,clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 minute') returning id;").split(/\r?\n/).at(-1));
  assert.ok(Number.isSafeInteger(cid033));
  // Publicación e inscripción reales SIN control ni aprobación, conservando elegibilidad.
  sql(player033+'select public.solicitar_inscripcion(4004,'+cid033+');');
  sql(admin033+'select public.solicitar_inscripcion(4005,'+cid033+',\'Representación local\');');
  sql(admin033+'update public.competencias set inscripciones_habilitadas=false,publicada=false where id='+cid033+';');
  sql(admin033+'update public.competencias set inscripcion_abre_en=clock_timestamp()+interval \'1 minute\',inscripcion_cierra_en=clock_timestamp()+interval \'2 minutes\' where id='+cid033+';');
  sql(admin033+'update public.competencias set inscripciones_habilitadas=true,publicada=true where id='+cid033+';');
  sql(admin033+deny033('select public.solicitar_inscripcion(4005,'+cid033+',\'Representación local\')','23514'));
  // Preparación sin retirar publicación: no hay dependencia circular.
  sql(admin033+'insert into public.competencia_control_deportivo(competencia_id,temporada_id,inicio_programado,minimo_participantes,grupo_minimo,grupo_maximo,formato_competencia,reglamento_id) values('+cid033+',4004,((clock_timestamp() at time zone \'America/Santiago\')::date+time \'23:59:59\') at time zone \'America/Santiago\',4,3,4,\'grupos_eliminacion_simple\',4004);');
  sql(admin033+'insert into public.competencia_formatos_sets(competencia_id,etapa,mejor_de,referencia_resolucion) select '+cid033+',e,case when e=\'final\' then 5 else 3 end,\'Referencia local\' from unnest(array[\'grupos\',\'previa_cuartos\',\'cuartos\',\'semifinal\',\'final\']) e;');
  sql(admin033+'update public.competencia_control_deportivo set configuracion_aprobada=true,estado_deportivo=\'preparada\' where competencia_id='+cid033+';');
  const revision033=sql('select actualizado_en from public.competencia_control_deportivo where competencia_id='+cid033);
  const reopen033=(revision=revision033)=>'select public.reabrir_preparacion_033('+cid033+',\''+revision+'\',\'Corrección documentada\',\'Referencia local auténtica\')';
  sql(judge+deny033(reopen033()));
  sql(admin033+deny033(reopen033('2000-01-01'),'55000'));
  sql(admin033+deny033('update public.competencia_control_deportivo set configuracion_aprobada=false,estado_deportivo=\'pendiente\' where competencia_id='+cid033,'55000'));
  sql(admin033+reopen033());
  assert.equal(sql('select preparacion_anterior->>\'configuracion_aprobada\' from public.preparacion_correcciones_033 where competencia_id='+cid033),'true');
  assert.equal(sql('select jsonb_array_length(formatos_anteriores) from public.preparacion_correcciones_033 where competencia_id='+cid033),'5');
  sql(admin033+deny033('delete from public.preparacion_correcciones_033 where competencia_id='+cid033));
  sql(admin033+'update public.competencia_formatos_sets set mejor_de=5 where competencia_id='+cid033+' and etapa=\'grupos\';update public.competencia_control_deportivo set configuracion_aprobada=true,estado_deportivo=\'preparada\' where competencia_id='+cid033+';');
  sql(admin033+deny033('update public.competencia_control_deportivo set configuracion_aprobada=false,estado_deportivo=\'pendiente\' where competencia_id='+cid033,'55000'));
  // Aceptación/rechazo administrativo no concede ni cambia habilitación deportiva.
  const request033=sql('select id from public.inscripciones where competencia_id='+cid033+' and jugador_id=4004');
  const rejected033=sql('select id from public.inscripciones where competencia_id='+cid033+' and jugador_id=4005');
  sql(judge+deny033('select public.resolver_inscripcion('+request033+',\'aceptada\',\'Motivo\',\'Referencia\')'));
  sql(judge+deny033('select public.resolver_inscripcion('+rejected033+',\'rechazada\',\'Motivo\',\'Referencia\')'));
  sql(admin033+'update public.habilitaciones_jugador_categoria set estado=\'no_habilitado\' where jugador_id=4004 and categoria_temporada_id=4004;');
  assert.equal(sql('select estado from public.habilitaciones_jugador_categoria where jugador_id=4004 and categoria_temporada_id=4004'),'habilitado');
  sql(judge+'update public.habilitaciones_jugador_categoria set estado=\'no_habilitado\' where jugador_id=4004 and categoria_temporada_id=4004;');
  sql(admin033+deny033('select public.resolver_inscripcion('+request033+',\'aceptada\',\'Motivo administrativo\',\'Referencia\')','23514'));
  sql(judge+'update public.habilitaciones_jugador_categoria set estado=\'habilitado\' where jugador_id=4004 and categoria_temporada_id=4004;');
  sql(admin033+'select public.resolver_inscripcion('+request033+',\'aceptada\',\'Motivo administrativo\',\'Referencia\');');
  sql(admin033+'select public.resolver_inscripcion('+rejected033+',\'rechazada\',\'Motivo administrativo\',\'Referencia\');');
  assert.equal(sql('select estado from public.inscripciones where id='+rejected033),'rechazada');
  assert.equal(sql('select actor from public.inscripciones_historial where inscripcion_id='+request033+' order by id desc limit 1'),'e0040000-0000-0000-0000-000000000001');
  sql(admin033+deny033('select public.iniciar_competencia_033('+cid033+')'));
  sql(judge+deny033('select public.iniciar_competencia_033('+cid033+')','23514'));
  sql(judge+'select public.confirmar_participantes_competencia('+cid033+',array[4004,4005,4006,4007],\'manual\',\'Nómina local\');');
  sql(judge+deny033('select public.iniciar_competencia_033('+cid033+')','23514'));
  sql(judge+deny033('update public.competencia_control_deportivo set estado_deportivo=\'en_curso\' where competencia_id='+cid033,'23514'));
  // Cerrar el período antes de iniciar, sin falsificar el instante de la solicitud conservada.
  sql(admin033+'update public.competencias set publicada=false,inscripciones_habilitadas=false where id='+cid033+';update public.competencias set inscripcion_abre_en=clock_timestamp()-interval \'5 minutes\',inscripcion_cierra_en=clock_timestamp()-interval \'1 minute\' where id='+cid033+';update public.competencias set publicada=true,inscripciones_habilitadas=true where id='+cid033+';');
  sql(judge+'select public.programar_inicio_competencia_033('+cid033+',clock_timestamp()-interval \'30 seconds\');');
  sql(judge+deny033('update public.competencia_control_deportivo set estado_deportivo=\'en_curso\' where competencia_id='+cid033,'23514'));
  sql('begin;alter table public.fechas disable trigger user;update public.fechas set estado=\'borrador\' where id=4033;'+judge+deny033('select public.iniciar_competencia_033('+cid033+')','23514')+'rollback;');
  sql('begin;alter table public.fechas disable trigger user;update public.fechas set fecha=fecha+1 where id=4033;'+judge+deny033('select public.iniciar_competencia_033('+cid033+')','23514')+'rollback;');
  // Orden inverso real: UPDATE directo retiene hija y RPC retiene el mutex/competencia.
  // La vía directa aborta con 40001 en lugar de esperar y formar un interbloqueo.
  const held033=(script,signal)=>{
    const child=spawn(path.join(bin,'psql.exe'),args,{env,windowsHide:true});let output='';let readyResolve,readyReject;
    const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
    const finished=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{child.kill();const error=new Error('Timeout orden inverso: '+output);readyReject(error);reject(error);},10000);
      child.stdout.on('data',data=>{output+=data;});
      child.stderr.on('data',data=>{output+=data;if(output.includes(signal))readyResolve();});
      child.on('error',error=>{clearTimeout(timer);readyReject(error);reject(error);});
      child.on('close',code=>{clearTimeout(timer);if(code===0)resolve();else {const error=new Error(output);readyReject(error);reject(error);}});
    });child.stdin.write(script+'\n');return {child,ready,finished};
  };
  const direct033=held033('begin;'+admin033+'select competencia_id from public.competencia_control_deportivo where competencia_id='+cid033+' for update;do $notice$ begin raise notice \'CONTROL_033\';end $notice$;','CONTROL_033');
  await direct033.ready;
  const rpc033=held033('begin;'+judge+'select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(\'spintrack:competencia:'+cid033+'\',0));do $notice$ begin raise notice \'KEY_033\';end $notice$;','KEY_033');
  await rpc033.ready;
  rpc033.child.stdin.end('select public.programar_inicio_competencia_033('+cid033+',(select inicio_programado from public.competencia_control_deportivo where competencia_id='+cid033+'));commit;');
  direct033.child.stdin.end(deny033('update public.competencia_control_deportivo set inicio_programado=inicio_programado where competencia_id='+cid033,'40001')+'commit;');
  await Promise.all([direct033.finished,rpc033.finished]);
  sql(judge+'select public.guardar_grupos_competencia('+cid033+',\'[{"numero":1,"jugador_ids":[4004,4005,4006,4007]}]\',\'Grupos locales\');');
  // Borrador y nómina no habilitan competición oficial.
  sql(judge+deny033('select public.confirmar_grupos_competencia('+cid033+',\'Referencia local\')','55000'));
  sql(judge+deny033('select public.generar_partidos_grupos('+cid033+',true,\'Referencia local\')','23514'));
  const preparedMatch033=sql('select min(partido_id) from public.partidos_arbitros');
  sql(judge.replace('000000000002','000000000005')+deny033('select public.capturar_resultado_partido('+preparedMatch033+',0,\'ordinario\',\'[{"a":11,"b":5},{"a":11,"b":5}]\',\'Acta\',\'Reglas\',true,\'\',null)','55000'));
  const consolidatedRevision033=sql('select actualizado_en from public.competencia_control_deportivo where competencia_id='+cid033);
  sql(admin033+deny033(reopen033(consolidatedRevision033),'55000'));
  // Inicio real: cierre atómico y transferencia; historial de inscripción conservado.
  let signal033;
  const locked033 = new Promise(resolve => { signal033 = resolve; });
  const starting033 = new Promise((resolve, reject) => {
    const child033 = spawn(path.join(bin,'psql.exe'),args,{env,windowsHide:true});
    let output033='';
    const timeout033=setTimeout(()=>{child033.kill();reject(new Error('Timeout concurrencia inicio'));},10000);
    child033.stdout.on('data',data=>{output033+=data;});
    child033.stderr.on('data',data=>{output033+=data;if(output033.includes('033_LOCKED')) signal033();});
    child033.on('error',reject);
    child033.on('close',code=>{clearTimeout(timeout033);code===0?resolve():reject(new Error(output033));});
    child033.stdin.end('begin;'+judge+'select public.iniciar_competencia_033('+cid033+');do $notice$ begin raise notice \'033_LOCKED\';end $notice$;select pg_sleep(1);commit;');
  });
  await Promise.race([locked033,starting033.then(()=>{throw new Error('Sin señal de bloqueo');})]);
  // Otra competencia no espera por el gate compartido ni por un mutex global de preparación.
  sql(admin033+"set lock_timeout='200ms';update public.competencias set publicada=true where id=4005;");
  sql(judge+"set lock_timeout='200ms';select public.programar_inicio_competencia_033(4005,(select inicio_programado from public.competencia_control_deportivo where competencia_id=4005));");
  // Solicitud iniciada antes del COMMIT deportivo: no puede usar una lectura antigua.
  sql(admin033+'update public.competencias set publicada=false where id='+cid033+';');
  await starting033;
  assert.equal(sql('select estado_deportivo from public.competencia_control_deportivo where competencia_id='+cid033),'en_curso');
  assert.equal(sql('select inscripciones_habilitadas from public.competencias where id='+cid033),'f');
  assert.equal(sql('select count(*) from public.inscripciones where competencia_id='+cid033),'2');
  // RLS puede devolver cero filas; la escritura directa no altera la publicación.
  sql(admin033+'update public.competencias set publicada=false where id='+cid033+';');
  assert.equal(sql('select publicada from public.competencias where id='+cid033),'t');
  assert.equal(sql(admin033+'select count(*) from public.competencias where id='+cid033).split(/\r?\n/).at(-1),'0');
  assert.equal(sql(admin033+'select count(*) from public.competencia_control_deportivo where competencia_id='+cid033).split(/\r?\n/).at(-1),'0');
  assert.equal(sql(admin033+'select count(id) from public.inscripciones where competencia_id='+cid033).split(/\r?\n/).at(-1),'0');
  assert.equal(sql(admin033+'select coalesce(jsonb_agg(antecedentes),\'[]\'::jsonb) from public.inscripciones where competencia_id='+cid033).split(/\r?\n/).at(-1),'[]');
  assert.equal(sql(admin033+'select count(*) from public.inscripciones_historial where inscripcion_id='+request033).split(/\r?\n/).at(-1),'0');
  assert.equal(sql(judge+'select count(id) from public.inscripciones where competencia_id='+cid033).split(/\r?\n/).at(-1),'2');
  assert.equal(sql(player033+'select count(id) from public.inscripciones where competencia_id='+cid033).split(/\r?\n/).at(-1),'1');
  assert.equal(sql(admin033+'select count(*) from public.categorias_creables_033(4004,4033) where categoria_temporada_id=4004').split(/\r?\n/).at(-1),'0');
  sql(judge+deny033('select * from public.categorias_creables_033(4004,4033)'));
  sql(judge+deny033('select public.confirmar_participantes_competencia('+cid033+',array[4004,4005,4006,4007],\'manual\',\'Referencia local\')','55000'));
  sql(admin033+deny033('select public.resolver_inscripcion('+rejected033+',\'aceptada\',\'Motivo\',\'Referencia\')','55000'));
  sql(admin033+deny033(reopen033(consolidatedRevision033),'55000'));
  sql(judge+deny033('update public.competencia_control_deportivo set estado_deportivo=\'preparada\' where competencia_id='+cid033,'55000'));
  sql(player033.replace('000000000003','000000000004')+deny033('select public.solicitar_inscripcion(4006,'+cid033+')','55000'));
  // La operación de grupos sigue funcionando después del inicio.
  sql(judge+'select public.guardar_grupos_competencia('+cid033+',\'[{"numero":1,"jugador_ids":[4004,4005,4006,4007]}]\',\'Grupos locales\');');
  sql(judge+'select public.confirmar_grupos_competencia('+cid033+',\'Referencia local\');');
  sql(judge+'select public.iniciar_competencia_033(4004);');
  console.log('033: publicación, plazos, inscripción sin preparación, preparación publicada, mínimo, roles, inicio, RLS, irreversibilidad y grupos aprobados.');
` + '\n' + marker);
// El segundo escenario también debe traspasar responsabilidad después de confirmar nómina.
source=source.replace('select public.guardar_grupos_competencia(4005,', 'select public.iniciar_competencia_033(4005);select public.guardar_grupos_competencia(4005,');
const runner = fileURLToPath(new URL('../../test-results/033-runner.mjs', import.meta.url));
fs.mkdirSync(fileURLToPath(new URL('../../test-results/', import.meta.url)), { recursive: true });
fs.writeFileSync(runner, source);
try { await import(pathToFileURL(runner).href); } finally { fs.unlinkSync(runner); }
