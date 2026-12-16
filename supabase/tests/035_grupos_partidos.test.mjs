// Solo PostgreSQL efímero local. Amplía el runner existente sin editarlo.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL,fileURLToPath} from 'node:url';
const original=new URL('./033_ciclo_competencias.test.mjs',import.meta.url);
let source=fs.readFileSync(original,'utf8');
// El runner 023 hereda consultas globales: acotarlas a SU competencia para que
// no capture los nuevos partidos de la fixture 035 (sin editar el runner original).
const sessionMarker="const marker = '  const session = suffix =>';";
assert.equal(source.split(sessionMarker).length,2);
source=source.replace(sessionMarker,()=>"source=source.replaceAll('from public.partidos where jugador_a_id=4004 or jugador_b_id=4004','from public.partidos where competencia_id=4004 and (jugador_a_id=4004 or jugador_b_id=4004)').replaceAll('from public.partidos where jugador_a_id<>4004 and jugador_b_id<>4004','from public.partidos where competencia_id=4004 and jugador_a_id<>4004 and jugador_b_id<>4004').replaceAll('from public.partidos p where id<>','from public.partidos p where competencia_id=4004 and id<>');\n"+sessionMarker);
const marker="  const admin033 = judge.replace('000000000002','000000000001');";
assert.equal(source.split(marker).length,2);
source=source.replace(marker,()=>"  sql(file('supabase/migrations/035_confirmar_grupos_generar_partidos.sql'));\n"+marker);
const begin=source.indexOf('  // La operación de grupos sigue funcionando después del inicio.');
const end=source.indexOf("  sql(judge+'select public.iniciar_competencia_033(4004);');",begin);
assert.ok(begin>0 && end>begin);
source=source.slice(0,begin)+fs.readFileSync(new URL('./fixtures/035_assertions.mjs.txt',import.meta.url),'utf8').replaceAll('$',()=> '$$')+'\n'+source.slice(end);
const runner=fileURLToPath(new URL('./.035-runner.mjs',import.meta.url));
fs.writeFileSync(runner,source);
try{await import(pathToFileURL(runner).href);}finally{fs.unlinkSync(runner);}
