import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Module from 'node:module';
import ts from 'typescript';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';

function load(path,mocks={}) {
  const filename=fileURLToPath(new URL(path,import.meta.url)), mod=new Module(filename);
  mod.require=name=>{assert.ok(Object.hasOwn(mocks,name),name);return mocks[name];};
  mod._compile(ts.transpileModule(readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,filename);
  return mod.exports;
}
const catalogs=load('../src/lib/catalogos.ts');
const domain=load('../src/lib/inscripciones.ts');
const players=load('../src/lib/jugadores.ts',{'@/lib/catalogos':catalogs});
const sports=load('../src/lib/habilitaciones.ts',{'./jugadores':players});
const habilitation={estado:'habilitado',validado_por:'juez',validado_en:'2026-12-01T12:00:00Z',motivo:'Revisión documental',referencia_evidencia:'Bases vigentes'};

test('catálogo distingue los cinco estados sin conceder habilitación',()=>{
  assert.equal(domain.registrationPlayerState(undefined,habilitation,[]).status,'disponible');
  for(const h of [undefined,{...habilitation,estado:'pendiente'},{...habilitation,validado_por:null},{...habilitation,referencia_evidencia:''}])assert.equal(domain.registrationPlayerState(undefined,h,[]).status,'requiere_habilitacion');
  assert.equal(domain.registrationPlayerState(undefined,{...habilitation,estado:'no_habilitado'},[]).status,'no_elegible');
  assert.equal(domain.registrationPlayerState(undefined,habilitation,['Reglamento pendiente']).status,'no_elegible');
  assert.equal(domain.registrationPlayerState({estado:'pendiente'},habilitation,[]).status,'solicitud_pendiente');
  assert.equal(domain.registrationPlayerState({estado:'aceptada'},habilitation,[]).status,'ya_inscrito');
  for(const estado of ['rechazada','cancelada'])assert.match(domain.registrationPlayerState({estado},habilitation,[]).reason,/registro único/);
});
test('elegibilidad usa reglas reales, nacimiento, rama, nivel y excepción documentada; nunca perfil_id',()=>{
  const player={activo:true,fecha_nacimiento:'2017-05-10',perfil_id:null};
  const category={id:30,temporada_id:10,activo:true,catalogos_activos:true,rama:'mixta',criterio_nacimiento:'rango_anios',anio_nacimiento_desde:2016,anio_nacimiento_hasta:2018,reglamento_id:5};
  const rule={id:5,temporada_id:10,estado_revision:'validado',referencia_aprobacion:'Bases'};
  assert.deepEqual(sports.eligibilityIssues(player,category,rule),[]);
  for(const [p,c,r] of [[{...player,fecha_nacimiento:'2000-01-01'},category,rule],[player,{...category,rama:null},rule],[player,{...category,catalogos_activos:false},rule],[player,category,{...rule,estado_revision:'pendiente'}]])assert.ok(sports.eligibilityIssues(p,c,r).length);
  assert.deepEqual(sports.eligibilityIssues({...player,fecha_nacimiento:'2000-01-01'},category,rule,true),[]);
});
test('búsqueda sin acentos y filtros de club/estado no mezclan jugadores',()=>{
  const rows=[{id:1,nombre:'Álvaro Pérez',clubId:4,status:'disponible'},{id:2,nombre:'Ana',clubId:null,status:'requiere_habilitacion'}];
  assert.deepEqual(domain.filterRegistrationRoster(rows,'alvaro','4','disponible').map(r=>r.id),[1]);
  assert.deepEqual(domain.filterRegistrationRoster(rows,'','sin_club','requiere_habilitacion').map(r=>r.id),[2]);
  assert.deepEqual(domain.filterRegistrationRoster(rows,'Ana','4','todos'),[]);
});

function harness(options={}) {
  const calls={clients:0,rpc:[],resolved:[],invalidated:[],grants:[]}, records=new Map(options.records ?? []);
  let next=100;
  const action=load('../src/app/panel/administrador/inscripciones/registration-actions.ts',{
    'next/cache':{revalidatePath:path=>calls.invalidated.push(path)},'@/lib/catalogos':catalogs,'@/lib/inscripciones':domain,
    '@/lib/auth':{requireRole:async role=>{assert.equal(role,'administrador');if(options.role && options.role!==role)throw Error('denegado');}},
    '@/lib/supabase/server':{createClient:async()=>{calls.clients++;return {
      from(table){const filters={};const q={select(){return q;},eq(k,v){filters[k]=v;return q;},async maybeSingle(){
        if(table==='competencias')return {data:options.hidden?null:{id:3,temporada_id:10,categoria_temporada_id:30,fecha_id:20,activo:true,publicada:true,inscripciones_habilitadas:true,inscripcion_abre_en:new Date(Date.now()-60000).toISOString(),inscripcion_cierra_en:new Date(Date.now()+(options.closed?-1000:60000)).toISOString()},error:null};
        if(table==='fechas')return {data:{estado:options.unpublished?'borrador':'publicada'},error:null};
        if(table==='habilitaciones_jugador_categoria')return {data:options.habilitation ?? null,error:null};
        if(table==='competencia_control_deportivo')return {data:{estado_deportivo:options.state ?? 'preparada'},error:options.controlError?{}:null};
        assert.equal(table,'inscripciones');return {data:records.get(filters.jugador_id) ?? null,error:options.readError?{}:null};
      }};return q;},
      async rpc(name,args){calls.rpc.push({name,args});assert.equal(name,'solicitar_inscripcion');
        if(options.reject?.includes(args.p_jugador_id) || (options.startDuringBatch && calls.rpc.length>1))return {data:null,error:{code:'23514'}};
        if(options.empty)return {data:null,error:null};
        const id=next++;records.set(args.p_jugador_id,{id,jugador_id:args.p_jugador_id,estado:'pendiente'});return {data:id,error:null};
      },
    };}},
    '@/app/panel/juez-general/habilitaciones/actions':{saveBulkAdministrativeHabilitations:async(season,competition,category,previous,form)=>{calls.grants.push({season,competition,category,form:Object.fromEntries(form)});return options.grantError?{error:'No habilitada'}:{results:[{playerId:Number(form.get('jugador_id')),success:'Confirmada'}]};}},
    '@/app/panel/juez-general/inscripciones/actions':{resolveRegistration:async(id,competition,previous,form)=>{
      calls.resolved.push({id,competition,form:Object.fromEntries(form)});
      return options.admissionError?{error:'Cambio de elegibilidad'}:{success:'Historial confirmado'};
    }},
  }).registerPlayers;
  return {calls,records,run:(ids=[1],extra={})=>{const form=new FormData();for(const id of ids)form.append('jugador_id',String(id));for(const [k,v] of Object.entries({representacion:'Autorización de representación',motivo:'Admisión revisada',referencia:'Registro administrativo',confirmacion:'revisada',...extra}))form.set(k,v);return action(10,3,{},form);}};
}
for(const role of ['juez_general','arbitro','jugador'])test(`${role} no inscribe administrativamente`,async()=>{const h=harness({role});await assert.rejects(h.run(),/denegado/);assert.equal(h.calls.clients,0);});
test('individual y masiva reutilizan solicitud representada y resolución administrativa, sin auditoría del navegador',async()=>{
  for(const ids of [[1],[1,2]]){const h=harness();const result=await h.run(ids,{actor:'falso',configuracion_aprobada:'true'});
    assert.equal(result.results.filter(r=>r.success).length,ids.length);
    assert.deepEqual(h.calls.rpc[0],{name:'solicitar_inscripcion',args:{p_jugador_id:1,p_competencia_id:3,p_referencia_representacion:'Autorización de representación'}});
    assert.deepEqual(h.calls.resolved[0].form,{estado:'aceptada',motivo:'Admisión revisada',referencia:'Registro administrativo',confirmacion:'revisada'});
  }
});
test('selecciones inválidas, duplicadas, sin representación o sin confirmación no conectan',async()=>{
  for(const [ids,extra] of [[[],{}],[[1,1],{}],[[-1],{}],[Array.from({length:101},(_,i)=>i+1),{}],[[1],{representacion:''}],[[1],{confirmacion:''}],[[1],{motivo:''}],[[1],{referencia:''}]]){
    const h=harness();assert.ok((await h.run(ids,extra)).error);assert.equal(h.calls.clients,0);
  }
});
test('RLS y estados posteriores al inicio bloquean todo el lote antes de solicitar',async()=>{
  for(const options of [{hidden:true},{controlError:true},...['en_curso','suspendida','finalizada','cancelada'].map(state=>({state}))]){const h=harness(options);assert.ok((await h.run()).error);assert.equal(h.calls.rpc.length,0);}
});
test('cualquier solicitud existente excluye reinserción, incluida rechazada y cancelada',async()=>{
  for(const estado of ['pendiente','aceptada','rechazada','cancelada']){const h=harness({records:[[1,{id:9,estado}]]});assert.ok((await h.run()).results[0].error);assert.equal(h.calls.rpc.length,0);}
});
test('elegibilidad/plazos/concurrencia rechazados por RPC no se saltan y permiten resultados parciales',async()=>{
  const h=harness({reject:[2]});const result=await h.run([1,2]);assert.ok(result.results[0].success);assert.ok(result.results[1].error);assert.equal(h.calls.resolved.length,1);
  const race=harness({startDuringBatch:true});const r=await race.run([1,2]);assert.ok(r.results[0].success);assert.ok(r.results[1].error);assert.equal(race.calls.resolved.length,1);
});
test('admisión fallida conserva solicitud y no la vuelve a crear; respuesta vacía no anuncia éxito',async()=>{
  const h=harness({admissionError:true});const result=await h.run();assert.equal(result.results[0].registrationId,100);assert.ok(result.results[0].error);assert.equal(h.records.get(1).estado,'pendiente');
  await h.run();assert.equal(h.calls.rpc.length,1);
  assert.ok((await harness({empty:true}).run()).results[0].error);
});

function renderRoster({page=1,status='todos',selected=new Set(),operation='inscribir',blockedReason=null,rows=Array.from({length:30},(_,i)=>({id:i+1,nombre:`Persona ${i+1}`,clubId:null,club:'Sin club',cuenta:false,status:'disponible',reason:'Habilitada'})),state={}}={}){
  let hook=0;const values=['','todos',status,page,selected,'','','',operation];
  const {RegistrationRoster}=load('../src/components/registration-roster.tsx',{
    'react/jsx-runtime':jsx,react:{useActionState:()=>[state,'/simulada',false],useMemo:fn=>fn(),useState:initial=>[values[hook++] ?? initial,()=>{}]},
    'next/navigation':{useRouter:()=>({refresh(){}})},'@/lib/inscripciones':domain,'@/app/panel/administrador/inscripciones/registration-actions':{registerPlayers(){}},
  });return renderToStaticMarkup(React.createElement(RegistrationRoster,{seasonId:10,competitionId:3,rows,clubs:[],blockedReason}));
}
test('selección de otras páginas se envía completa por inputs ocultos, sin depender de cuenta',()=>{
  const html=renderRoster({page:2,selected:new Set([1,26])});
  assert.match(html,/name="jugador_id" value="1"/);assert.match(html,/name="jugador_id" value="26"/);
  assert.match(html,/Persona 26/);assert.match(html,/sin cuenta/);assert.match(html,/Página 2 de 2/);
});
test('catálogo vacío, bloqueo de plazo y resultado parcial son explícitos sin éxito global',()=>{
  assert.match(renderRoster({rows:[]}),/No hay jugadores activos/);
  assert.match(renderRoster({blockedReason:'Fuera de plazo'}),/Fuera de plazo/);
  const html=renderRoster({selected:new Set([1]),state:{results:[{playerId:1,registrationId:100,error:'Admisión sin confirmar'}]}});
  assert.match(html,/Admisión sin confirmar/);assert.doesNotMatch(html,/name="jugador_id" value="1"/);
});

test('habilitar requiere elección y confirmación adicional; nunca por estar activo',async()=>{
  const ordinary={operacion:'habilitar',representacion:'',confirmacion_habilitacion:'ordinaria_revisada','1.revision':'pendiente'};
  const denied=harness();assert.ok((await denied.run([1],{operacion:'habilitar'})).error);assert.equal(denied.calls.clients,0);
  const h=harness();const result=await h.run([1],ordinary);assert.ok(result.results[0].habilitationConfirmed);assert.equal(h.calls.rpc.length,0);assert.equal(h.calls.resolved.length,0);
  assert.deepEqual(h.calls.grants[0],{season:10,competition:3,category:30,form:{jugador_id:'1',tipo_resolucion:'ordinaria',motivo:'Admisión revisada',referencia_evidencia:'Registro administrativo',confirmacion:'revisada','1.revision':'pendiente'}});
  const original=harness();await original.run();assert.equal(original.calls.grants.length,0);
});
test('habilitar e inscribir preserva confirmación parcial y no solicita si falla habilitación',async()=>{
  const extra={operacion:'habilitar_inscribir',confirmacion_habilitacion:'ordinaria_revisada'};
  const failed=harness({grantError:true});assert.ok((await failed.run([1],extra)).results[0].error);assert.equal(failed.calls.rpc.length,0);
  const h=harness({reject:[2]});const result=await h.run([1,2],extra);assert.ok(result.results[0].success);assert.ok(result.results[1].error);assert.ok(result.results[1].habilitationConfirmed);assert.equal(h.calls.grants.length,2);
  const exception=harness({habilitation:{...habilitation,tipo_resolucion:'excepcion_documentada'}});assert.ok((await exception.run([1],extra)).results[0].success);assert.equal(exception.calls.grants.length,0);
});
test('solo habilitar permite solicitud pendiente sin duplicarla y sigue bloqueado después del inicio',async()=>{
  const extra={operacion:'habilitar',confirmacion_habilitacion:'ordinaria_revisada'};
  const h=harness({records:[[1,{id:9,estado:'pendiente'}]]});assert.ok((await h.run([1],extra)).results[0].success);assert.equal(h.calls.rpc.length,0);
  for(const state of ['en_curso','finalizada','suspendida']){const blocked=harness({state});assert.ok((await blocked.run([1],extra)).error);assert.equal(blocked.calls.grants.length,0);}
});
test('UI unifica confirmación ordinaria e inscripción y conserva revisión/selección entre páginas sin cuenta',()=>{
  const rows=Array.from({length:30},(_,i)=>({id:i+1,nombre:`Persona ${i+1}`,clubId:null,club:'Sin club',cuenta:false,status:'requiere_habilitacion',ordinaryAllowed:i!==1,habilitationRevision:null,reason:'Requiere revisión'}));
  const html=renderRoster({rows,page:2,selected:new Set([1,2,26]),operation:'habilitar'});
  assert.match(html,/name="confirmacion"/);assert.doesNotMatch(html,/name="confirmacion_habilitacion"/);assert.equal((html.match(/name="confirmacion"/g)??[]).length,1);assert.match(html,/name="jugador_id" value="1"/);assert.match(html,/name="jugador_id" value="26"/);assert.doesNotMatch(html,/name="jugador_id" value="2"/);assert.match(html,/name="26.revision"/);
  assert.doesNotMatch(html,/Inscribir habilitados|Habilitar ordinariamente e inscribir/);assert.match(html,/Inscribir seleccionados/);assert.match(html,/name="referencia"/);
});

test('flujo único habilita si falta y reutiliza referencia y confirmación común del lote',async()=>{
  const h=harness();const result=await h.run([1,2],{operacion:'inscribir_seleccionados',representacion:'',motivo:'',referencia:'Acta auténtica común'});
  assert.ok(result.results.every(row=>row.success));assert.equal(h.calls.grants.length,2);assert.equal(h.calls.resolved.length,2);
  assert.equal(h.calls.grants[0].form.referencia_evidencia,'Acta auténtica común');assert.equal(h.calls.rpc[0].args.p_referencia_representacion,'Acta auténtica común');assert.equal(h.calls.resolved[0].form.referencia,'Acta auténtica común');
  const enabled=harness({habilitation:{...habilitation,tipo_resolucion:'ordinaria'}});assert.ok((await enabled.run([1],{operacion:'inscribir_seleccionados'})).results[0].success);assert.equal(enabled.calls.grants.length,0);
});
test('flujo único no habilita fuera de plazo, sin confirmación o sin publicación',async()=>{
  for(const options of [{closed:true},{unpublished:true},{state:'en_curso'}]){const h=harness(options);assert.ok((await h.run([1],{operacion:'inscribir_seleccionados'})).error);assert.equal(h.calls.grants.length,0);assert.equal(h.calls.rpc.length,0);}
  const h=harness();assert.ok((await h.run([1],{operacion:'inscribir_seleccionados',confirmacion:''})).error);assert.equal(h.calls.clients,0);
});
test('casillas predeterminadas incluyen ordinarias elegibles y excluyen incompatibilidades y solicitudes',()=>{
  const rows=['requiere_habilitacion','no_elegible','solicitud_pendiente','ya_inscrito'].map((status,i)=>({id:i+1,nombre:`Persona ${i+1}`,club:'Sin club',clubId:null,cuenta:false,status,ordinaryAllowed:true,reason:'Bloqueo real'}));
  const html=renderRoster({rows,selected:new Set([1,2,3,4])});assert.match(html,/name="jugador_id" value="1"/);for(const id of [2,3,4])assert.doesNotMatch(html,new RegExp('name="jugador_id" value="'+id+'"'));assert.match(html,/Ordinaria al inscribir/);
  const filtered=renderRoster({rows,status:'disponible'});assert.match(filtered,/Persona 1/);assert.doesNotMatch(filtered,/Persona 2|Persona 3|Persona 4/);
});
test('habilitación parcial sin solicitud permite reintentar; una solicitud creada no se duplica',()=>{
  const html=renderRoster({selected:new Set([1,2]),state:{results:[{playerId:1,habilitationConfirmed:true,error:'Plazo cambiado'},{playerId:2,registrationId:100,error:'Admisión pendiente'}]}});
  assert.match(html,/name="jugador_id" value="1"/);assert.doesNotMatch(html,/name="jugador_id" value="2"/);
});
