// Amplía el runner temporal 033, sin modificarlo ni conectar a Supabase remoto.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
const original=new URL('./033_ciclo_competencias.test.mjs',import.meta.url);
let source=fs.readFileSync(original,'utf8');
const marker="  const admin033 = judge.replace('000000000002','000000000001');";
assert.equal(source.split(marker).length,2);
source=source.replace(marker,()=>marker+'\n'+fs.readFileSync(new URL('./fixtures/034_admin_assertions.mjs.txt',import.meta.url),'utf8'));
const raceMarker='  // Otra competencia no espera por el gate compartido';
assert.equal(source.split(raceMarker).length,2);
source=source.replace(raceMarker,()=>"  sql(admin033+deny033('select public.habilitar_ordinaria_administrador_034('+cid033+',4510,null,\\'Ordinaria\\',\\'Referencia\\')','40001'));\n"+raceMarker);
source=source.replace('select pg_sleep(1);commit;', 'select pg_sleep(2);commit;');
const ended="  assert.equal(sql('select estado_deportivo from public.competencia_control_deportivo where competencia_id='+cid033),'en_curso');";
assert.equal(source.split(ended).length,2);
source=source.replace(ended,()=>ended+"\n  sql(admin033+deny033('select public.habilitar_ordinaria_administrador_034('+cid033+',4510,null,\\'Ordinaria\\',\\'Referencia\\')','55000'));\n");
const runner=fileURLToPath(new URL('./.034-runner.mjs',import.meta.url));
fs.mkdirSync(fileURLToPath(new URL('../../test-results/',import.meta.url)),{recursive:true});
fs.writeFileSync(runner,source);
try {await import(pathToFileURL(runner).href);} finally {fs.unlinkSync(runner);}
