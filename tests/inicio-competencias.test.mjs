import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'node:module';
import ts from 'typescript';
import { fileURLToPath } from 'node:url';

function load(relative, mocks={}) {
  const filename=fileURLToPath(new URL(relative,import.meta.url));
  const loaded=new Module(filename);
  loaded.require=name=>{assert.ok(Object.hasOwn(mocks,name),name);return mocks[name];};
  loaded._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);
  return loaded.exports;
}
const catalogs=load('../src/lib/catalogos.ts');
const domain=load('../src/lib/competencias.ts',{'./catalogos':catalogs});
function harness({role='juez_general',data=true,error=null}={}) {
  const calls=[];
  const action=load('../src/app/panel/juez-general/inicio-actions.ts',{
    '@/lib/auth':{requireRole:async expected=>{assert.equal(expected,'juez_general');if(role!==expected)throw new Error('denegado');}},
    '@/lib/catalogos':catalogs,'@/lib/competencias':domain,
    'next/cache':{revalidatePath:()=>{}},
    '@/lib/supabase/server':{createClient:async()=>({rpc:async(name,params)=>{calls.push({name,params});return {data,error};}})},
  }).sportsStart;
  return {calls,run:extra=>{const form=new FormData();for(const [key,value] of Object.entries({competencia_id:'7',operacion:'iniciar',confirmacion:'revisada',...extra}))form.set(key,value);return action({},form);}};
}
for(const role of ['administrador','arbitro','jugador'])test(`${role} no inicia ni programa desde Server Actions`,async()=>{
  const h=harness({role});for(const operacion of ['iniciar','horario'])await assert.rejects(h.run({operacion}),/denegado/);assert.equal(h.calls.length,0);
});
test('inicio explícito llama solo la RPC autorizada con ID, sin auditoría del cliente',async()=>{
  const h=harness();assert.ok((await h.run({actor:'falso',estado_deportivo:'pendiente'})).success);
  assert.deepEqual(h.calls,[{name:'iniciar_competencia_033',params:{p_competencia_id:7}}]);
});
test('solicitudes inválidas o sin confirmación no llaman a PostgreSQL',async()=>{
  for(const extra of [{competencia_id:'-1'},{confirmacion:''},{operacion:'falsa'},{operacion:'horario',inicio:'invalido'}]){const h=harness();assert.ok((await h.run(extra)).error);assert.equal(h.calls.length,0);}
});
test('horario Santiago requiere resolver ambigüedad sin asumir UTC fijo',async()=>{
  const h=harness();assert.ok((await h.run({operacion:'horario',inicio:'2026-04-04T23:30'})).error);
  assert.ok((await h.run({operacion:'horario',inicio:'2026-04-04T23:30',ocurrencia:'segunda'})).success);
  assert.equal(h.calls[0].params.p_inicio,'2026-04-05T03:30:00.000Z');
});
test('RPC ausente, rechazos y respuestas vacías nunca anuncian éxito',async()=>{
  for(const options of [{error:{code:'PGRST202'}},{error:{code:'55000',message:'Ya iniciada'}},{data:null},{data:false}])assert.ok((await harness(options).run({})).error);
});

test('URL de preparación administrativa verifica rol antes de cargar la página compartida',async()=>{
  for(const role of ['juez_general','arbitro','jugador']) {
    let loaded=false;
    const page=load('../src/app/panel/administrador/preparacion/page.tsx',{
      '@/lib/auth':{requireRole:async expected=>{assert.equal(expected,'administrador');if(role!==expected)throw new Error('denegado');}},
      '@/app/panel/juez-general/preparacion/page':{default:async()=>{loaded=true;}},
    }).default;
    await assert.rejects(page({searchParams:Promise.resolve({})}),/denegado/);
    assert.equal(loaded,false);
  }
});
