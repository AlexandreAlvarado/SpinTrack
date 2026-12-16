import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import Module from 'node:module';
import ts from 'typescript';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';
function load(path,mocks={}){
  const filename=fileURLToPath(new URL(path,import.meta.url)),mod=new Module(filename);
  mod.require=name=>{assert.ok(Object.hasOwn(mocks,name),name);return mocks[name];};
  mod._compile(ts.transpileModule(readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,filename);return mod.exports;
}
const catalogs=load('../src/lib/catalogos.ts');
const {groupStatus}=load('../src/lib/estado-grupos.ts');
const groups=Array.from({length:16},(_,i)=>({numero:i+1,jugador_ids:[i*4+1,i*4+2,i*4+3,i*4+4]}));
function harness(options={}){
  const calls=[],invalidated=[];
  const actions=load('../src/app/panel/juez-general/grupos/actions.ts',{
    '@/lib/catalogos':catalogs,'next/cache':{revalidatePath:p=>invalidated.push(p)},
    '@/lib/auth':{requireRole:async role=>{assert.equal(role,'juez_general');if(options.denied)throw Error('denegado');}},
    '@/lib/supabase/server':{createClient:async()=>({rpc:async(name,args)=>{calls.push({name,args});return {error:options.error,data:options.data??{ok:true,estado_grupos:'confirmado',lote_id:12,temporada_id:2,fecha_id:3}};}})},
  });
  const form=(extra={})=>{const f=new FormData();for(const[k,v]of Object.entries({competencia_id:'14',grupos:JSON.stringify(groups),ajustes_manuales:'[]',referencia_trazabilidad:'Acta auténtica común',confirmacion:'revisada',...extra}))f.set(k,v);return f;};
  return {calls,invalidated,actions,form,run:extra=>actions.confirmGroupsAndGenerate({},form(extra))};
}
test('una RPC guarda-confirma-genera 16 grupos con una referencia y destino auténtico',async()=>{
  const h=harness();const result=await h.run();assert.ok(result.success);assert.equal(result.next,'/panel/juez-general/partidos?temporada=2&fecha=3&competencia=14');
  assert.deepEqual(h.calls,[{name:'confirmar_grupos_generar_partidos_035',args:{p_competencia_id:14,p_grupos:groups,p_ajustes_manuales:[],p_referencia:'Acta auténtica común',p_confirmacion:true}}]);assert.ok(h.invalidated.includes('/panel/juez-general/resultados'));
});
test('confirmación, referencia, rol y payload se validan antes de escribir',async()=>{
  for(const extra of [{confirmacion:''},{referencia_trazabilidad:''},{referencia_trazabilidad:'x'.repeat(1001)},{competencia_id:'0'},{grupos:'{}'},{ajustes_manuales:'{}'},{ajustes_manuales:'invalido'}]){const h=harness();assert.ok((await h.run(extra)).error);assert.equal(h.calls.length,0);}
  const denied=harness({denied:true});await assert.rejects(denied.run(),/denegado/);assert.equal(denied.calls.length,0);
});
test('fallos parciales reflejan borrador/confirmado y permiten continuar sin éxito ficticio',async()=>{
  for(const[etapa,estado_grupos]of [['guardar','sin_propuesta'],['confirmar','borrador'],['generar','confirmado']]){const h=harness({data:{ok:false,etapa,estado_grupos,codigo:'23514'}});const result=await h.run();assert.ok(result.error);assert.equal(result.persistedStatus,estado_grupos);assert.equal(result.next,undefined);assert.equal(result.success,undefined);}
});
test('55000 deportivo no se interpreta como grupos ya confirmados; 035 ausente falla cerrado',async()=>{
  const h=harness({data:{ok:false,etapa:'inicio',estado_deportivo:'preparada',codigo:'55000'}});const result=await h.run();assert.match(result.error,/preparada.*en_curso/);assert.equal(result.persistedStatus,undefined);
  for(const code of ['PGRST202','42883','40001']){const failed=harness({error:{code}});assert.ok((await failed.run()).error);assert.equal(failed.calls.length,1);assert.equal(failed.invalidated.length,0);}
  const legacy=harness({error:{code:'55000'}});const saved=await legacy.actions.confirmGroups({},legacy.form());assert.doesNotMatch(saved.error,/Los grupos ya están confirmados/);
});
test('ambos módulos comparten confirmación total; mixtos no equivalen a confirmados',()=>{
  assert.equal(groupStatus([]),'sin_propuesta');assert.equal(groupStatus([{estado:'borrador'}]),'borrador');assert.equal(groupStatus(Array.from({length:16},()=>({estado:'confirmado'}))),'confirmado');assert.equal(groupStatus([{estado:'confirmado'},{estado:'borrador'}]),'mixto');
  for(const path of ['../src/app/panel/juez-general/grupos/page.tsx','../src/app/panel/juez-general/resultados/page.tsx'])assert.match(readFileSync(new URL(path,import.meta.url),'utf8'),/groupStatus\(groupRows\)/);
});
function render({locked=false,status='borrador',state={}}={}){
  const component=load('../src/components/group-organizer.tsx',{
    react:{useState:value=>[value,()=>{}],useMemo:fn=>fn(),useEffect:()=>{},useActionState:()=>[state,'/simulada',false]},'react/jsx-runtime':jsx,
    'next/navigation':{useRouter:()=>({refresh(){},push(){}})},'@/lib/format':{formatSantiagoShortDateTime:x=>x},
    '@/app/panel/juez-general/grupos/actions':{confirmGroupsAndGenerate(){}},
  });
  return renderToStaticMarkup(React.createElement(component.GroupOrganizer,{competitionId:14,players:Array.from({length:64},(_,i)=>({id:i+1,nombre_completo:`Jugador ${i+1}`})),initialGroups:groups,locked,persistedStatus:status,history:[]}));
}
test('16 grupos editables: un botón principal, un formulario y una confirmación',()=>{
  const html=render();assert.equal((html.match(/<form/g)??[]).length,1);assert.equal((html.match(/name="confirmacion"/g)??[]).length,1);assert.equal((html.match(/name="referencia_trazabilidad"/g)??[]).length,1);assert.match(html,/Confirmar grupos y generar partidos/);assert.match(html,/<select/);assert.doesNotMatch(html,/Guardar borrador|window.confirm|Todavía no está confirmada/);
});
test('confirmados y confirmación parcial conservan distribución y permiten continuar generación',()=>{
  for(const options of [{locked:true,status:'confirmado'},{state:{persistedStatus:'confirmado',error:'Generación pendiente'}}]){const html=render(options);assert.match(html,/Grupos confirmados/);assert.match(html,/Confirmar grupos y generar partidos/);assert.doesNotMatch(html,/<select/);assert.doesNotMatch(html,/Propuesta de grupos guardada/);}
});
test('una confirmación concurrente muestra la distribución persistida, no una propuesta local obsoleta',async()=>{
  const distribution=[{numero:1,jugador_ids:[4,3,2,1]}];
  const h=harness({data:{ok:false,etapa:'generar',estado_grupos:'confirmado',grupos:distribution,codigo:'23514'}});
  const result=await h.run();assert.deepEqual(result.distribution,distribution);assert.equal(result.persistedStatus,'confirmado');
  const html=render({state:result});assert.equal((html.match(/Grupo N.º/g)??[]).length,1);assert.doesNotMatch(html,/<select/);
});
