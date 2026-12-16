# Ciclo administrativo y deportivo — 033

## Causa comprobada en el código local

Había cuatro capas contradictorias:

1. `openingBlockers`, el formulario y `saveCompetition` exigían aprobación deportiva y estado `preparada` para publicar o habilitar inscripciones.
2. El aviso «requisito heredado pendiente de actualización del esquema» se generaba **solo por `tarifa_clp === null`**, sin consultar restricciones PostgreSQL. No demostraba que faltara una migración remota. El CHECK monetario histórico y el validador de inscripciones se corrigieron en 006, pero la interfaz conservaba el veto.
3. Los validadores 003/006 todavía exigían preparación para publicación/inscripción y un inicio programado obligatorio para inscribir, produciendo dependencia circular.
4. La autorización 022 reservaba cualquier modificación del control deportivo al Administrador, incluyendo el cambio de estado que necesita el Juez. No había una acción explícita de inicio real en el panel.

No se consultó el catálogo remoto: no se afirma cuáles de estas migraciones están instaladas en producción.

## Contrato vigente

| Operación | Responsable y momento |
| --- | --- |
| Crear, publicar, despublicar, plazos, habilitación de inscripciones | Administrador antes del inicio real |
| Preparación, formatos y respaldo de final | Administrador; una aprobación se corrige por reapertura auditada, sin grupos/encuentros/llaves existentes y con nueva aprobación obligatoria |
| Aceptar/rechazar inscripciones | Administrador antes del inicio; exige habilitación deportiva vigente para aceptar, sin sustituir al Juez |
| Habilitaciones individuales/masivas | Juez General; implementación anterior conservada |
| Horario e inicio real | Juez General; jornada publicada del día actual en Santiago, horario alcanzado, período de inscripción terminado y mínimo confirmado. Sin excepción de inicio anticipado |
| Grupos, partidos, árbitros, resultados y eliminatorias | Juez General y las facultades existentes del Árbitro asignado |
| Administración después del inicio | Sin escrituras; tampoco por URL, Server Action o RPC |
| Información propia, resultados públicos y ranking | Permisos anteriores conservados |

Se reutilizan `pendiente`, `preparada`, `en_curso`, `suspendida`, `finalizada` y `cancelada`. No se agrega un estado paralelo ni se cambia retrospectivamente ningún registro. El Juez no puede volver de un estado operativo a `preparada`/`pendiente`. Se preservan el actor y la fecha de aprobación administrativa cuando el Juez cambia el estado.

Publicación, habilitación de inscripciones y preparación son independientes. La solicitud conserva control de titularidad/representación, elegibilidad individual, reglamento, catálogos, jornada y período **[apertura,cierre)**. Si hay horario deportivo, también se valida su coherencia; no se exige inventarlo para inscribir. Habilitada no significa abierta fuera de plazo. Después del inicio no se crean ni modifican inscripciones por las rutas ordinarias; no se añade una excepción.

El inicio cierra la habilitación de inscripciones en la misma transacción, pero no acorta un período todavía vigente. RPC y UPDATE directo validan las mismas condiciones temporales.

### Revisión acotada de los seis pendientes

- `reabrir_preparacion_033` exige Administrador, revisión vigente, motivo y referencia. Conserva preparación, formatos y respaldo anteriores con actor, instante y transacción en `preparacion_correcciones_033`; no permite INSERT/UPDATE/DELETE de auditoría a clientes. Solo la transacción autorizada puede pasar de aprobada a pendiente. No borra participantes ni invalida grupos, encuentros o llaves: si existen, rechaza la reapertura. Luego se reutiliza el guardado y la aprobación existentes.
- El inicio exige el día local de la jornada, publicación de jornada/competencia, horario alcanzado, mínimo confirmado y cierre del período. Un UPDATE directo no puede iniciar con inscripciones habilitadas; la RPC las deshabilita atómicamente. No existe permiso para iniciar anticipadamente.
- La aceptación/rechazo y su historial son administrativos. El Juez conserva habilitaciones individuales/masivas y consulta de solicitudes, sin formulario de decisión administrativa. Aceptar con habilitación revocada se rechaza en PostgreSQL.
- Las políticas restrictivas SELECT ocultan competencias/control iniciados al Administrador. Las comprobaciones de servidor y las RPC siguen rechazando modificaciones y reapertura. Esto no afecta al Juez, a los accesos propios del Jugador/Árbitro ni a las RPC públicas.
- **Justificación de bloqueos:** el exclusivo global `(2026003,1)` de la primera 033 serializaba competencias independientes y podía invertir el orden fila/mutex con RPC. Las operaciones 033 usan el gate **compartido** de esa misma clave para coordinar catálogos heredados y un mutex por ID bigint completo (hash con namespace). TRY y NOWAIT devuelven `40001` ante contención de una escritura directa: recargar, nunca reintentar automáticamente una resolución. Se retira el exclusivo global 2 del trigger de preparación 011 reemplazado en 033: la fila de competencia ya protege la comprobación de partidos, igual que las RPC deportivas. No se alteran las funciones ni los archivos de habilitaciones masivas. PostgreSQL prueba dos competencias simultáneas y el orden inverso fila hija/mutex sin interbloqueo.
- **Dependencias:** 006 aporta el CHECK sin tarifa; 021/022/024 aportan respaldo, autorización/RLS y validación de entrega, además de las tablas deportivas existentes. La última verificación incluye 027 para proteger también sus reservas operativas. 032 no es dependencia técnica del ciclo: se comprobó instalación de 033 sin ella. No se retira ni modifica la seguridad pública de 032.

La comprobación de administrabilidad permanece VOLATILE. Los bloqueos de tabla ACCESS EXCLUSIVE solo corresponden a la instalación DDL, no al funcionamiento cotidiano.

## Archivos de implementación

- [Migración 033](../supabase/migrations/033_ciclo_competencias.sql): autorización/RLS de competencias, validadores de competencia/control/inscripción, respaldo complementario, RPC de horario e inicio y compatibilidad de grupos con `en_curso`.
- [Dominio administrativo](../src/lib/competencias.ts), [acciones](../src/app/panel/administrador/competencias/actions.ts), [panel](../src/app/panel/administrador/competencias/page.tsx) y [formulario](../src/components/competition-form.tsx).
- [Preparación](../src/app/panel/juez-general/preparacion/page.tsx), [bloqueos de preparación](../src/lib/preparacion-deportiva.ts) y [resumen de jornada](../src/components/journey-overview.tsx).
- [Acceso administrativo a preparación](../src/app/panel/administrador/preparacion/page.tsx), [acciones de preparación](../src/app/panel/juez-general/preparacion/actions.ts) y [confirmación masiva](../src/components/quick-preparation-table.tsx).
- [Panel del Juez](../src/app/panel/juez-general/page.tsx), [acciones de inicio](../src/app/panel/juez-general/inicio-actions.ts) y [controles](../src/components/sports-start.tsx).
- [Pruebas administrativas](../tests/competencias.test.mjs), [preparación](../tests/preparacion-deportiva.test.mjs), [inicio](../tests/inicio-competencias.test.mjs), [inventario](../tests/migraciones-pendientes.test.mjs) y [PostgreSQL temporal](../supabase/tests/033_ciclo_competencias.test.mjs).
- Integración de inscripciones: [vista compartida](../src/components/registrations-page.tsx), [ruta administrativa](../src/app/panel/administrador/inscripciones/page.tsx), [ruta del Juez en consulta](../src/app/panel/juez-general/inscripciones/page.tsx), [acción administrativa reutilizada](../src/app/panel/juez-general/inscripciones/actions.ts) y [pruebas](../tests/inscripciones.test.mjs).

Los cambios locales previos de habilitaciones masivas y de navegación no se descartaron. No se modificaron las migraciones 001–032.

También se actualizaron [AGENTS.md](../AGENTS.md), [ESTADO_PROYECTO.md](ESTADO_PROYECTO.md) y este informe. Next.js actualizó automáticamente [next-env.d.ts](../next-env.d.ts), de referencias `.next/dev/types` a `.next/types`.

## Aplicación manual pendiente

1. Respaldar esquema y datos; revisar instalación e historial real. No ejecutar `supabase db push` global ni reaplicar archivos históricos. 030/031 están retiradas; 007 continúa reservada, no se inventa una migración para cubrir huecos.
2. Verificar las dependencias deportivas y de inscripciones, en particular 006 (CHECK de habilitación sin tarifa), 021/022/024 y 027. La 033 falla si faltan esas funciones/base o persiste el CHECK monetario. 032 es independiente; conservarla si ya está instalada. Ante deriva, detenerse y contrastar las definiciones. No se asume el estado remoto.
3. Revisar completa [033](../supabase/migrations/033_ciclo_competencias.sql). En una ventana sin operación, ejecutar **solo ese archivo**, con su BEGIN/COMMIT. No necesita DML, no elimina campos de aprobación ni altera participantes, actas, resultados o historia.
4. Verificar sin escrituras:

```sql
select to_regprocedure('public.iniciar_competencia_033(bigint)'),
       to_regprocedure('public.programar_inicio_competencia_033(bigint,timestamp with time zone)');
select p.proname,p.prosecdef,p.provolatile,p.proconfig
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in
  ('administrable_033','iniciar_competencia_033','programar_inicio_competencia_033');
select policyname,permissive,cmd from pg_policies
where schemaname='public' and tablename='competencias';
```

5. En un entorno de pruebas con cuentas reales de prueba, comprobar Administrador crea/publica/configura plazos/habilita/prepara; Juez consulta/confirma nómina/programa/inicia; Administrador ya no ve gestión activa y sus solicitudes antiguas se rechazan. Comprobar Árbitro asignado, Jugador y consultas públicas. No usar la competencia real ID 13 para ensayos ni modificar sus datos.
6. Aplicar código y esquema de manera coordinada. Hasta instalar 033, los controles antiguos del backend pueden seguir rechazando operaciones; ocultar mensajes no sustituye la instalación. No se realizó push ni despliegue.

## Cobertura de aceptación

- Creación/configuración/publicación/plazos/habilitación sin aprobación: pruebas Node y PostgreSQL con rol authenticated.
- Fuera de plazo y elegibilidad: validador real y rechazo de solicitud futura.
- Preparación publicada y lectura del Juez: PostgreSQL más renderizado de página.
- Inicio exclusivo, mínimo y programación: RPC real y Server Actions.
- URL directa, Server Actions, RLS, RPC y reversión de estado: pruebas de denegación y ausencia de escrituras.
- Carrera inicio/guardado: dos conexiones reales; intento administrativo antes del COMMIT del inicio no despublica.
- Habilitaciones masivas: suite Node existente conservada.
- Árbitro/Jugador, grupos y final: regresión PostgreSQL 023 ejecutada con 033 instalada.
- Historia, resultados públicos y ranking: comparación exacta antes/después de instalar 033; sin DML de migración.

Los resultados finales de ejecución se registran también en [Estado del proyecto](ESTADO_PROYECTO.md). La comprobación visual autenticada y el catálogo productivo quedan pendientes de instalación manual; no se simulan como aprobados.

### Resultado de la ejecución local

| Comprobación | Resultado |
| --- | --- |
| Suite Node completa de la revisión | 625/625, 45 archivos; se conservan los 619 casos previos y se agregan seis |
| Focalizadas de la revisión: preparación, inicio, inscripciones y navegación | 113/113 |
| PostgreSQL temporal 033 y regresión 023 | Aprobado: dependencia sin 032 y rechazo de deriva 006/022; reapertura/auditoría; jornada/horario/cierre; admisión administrativa/elegibilidad; RLS; competencias simultáneas y orden inverso sin interbloqueo; grupos, finales, cuentas y arbitraje |
| Historia, resultados públicos y ranking | Igualdad exacta antes/después de instalar 033; regresión operativa posterior aprobada |
| `npm run typecheck` | Aprobado |
| `npm run lint` | Cero errores, cuatro advertencias preexistentes |
| `npm run build` | Ejecución anterior aprobada fuera del sandbox; no repetido en esta revisión acotada |
| Diagnósticos del editor | Sin errores |

No se ejecutó SQL remoto, no se hizo push y no se desplegó en Vercel.

## Última verificación antes de aplicar

Se reprodujeron y corrigieron tres huecos concretos:

- La desaparición de competencias iniciadas por RLS hacía reaparecer «Crear». La RPC administrativa `categorias_creables_033` devuelve solo categorías realmente libres, sin revelar competencias ocultas; se usa tanto en listado/URL como en opciones del formulario. Si falla, la pantalla se bloquea.
- `preparada` permitía operar antes del traspaso. La nómina y los borradores siguen siendo preparación, pero los triggers 033 exigen `en_curso` para confirmar grupos, generar/asignar encuentros, registrar/confirmar actas, aprobar clasificación, gestionar llaves/cuadros y reservas operativas. No se inicia automáticamente ningún registro histórico. Los accesos de consulta se conservan; las operaciones deportivas heredadas en estado `preparada` requieren inicio explícito válido.
- Las consultas directas seguían mostrando inscripciones/historial al Administrador después del inicio. Se agregaron políticas SELECT restrictivas sobre ambas tablas, verificadas también con agregados de antecedentes. Juez y titular mantienen sus permisos originales.

Resultado final: **57/57 focalizadas, 626/626 Node** (625 anteriores conservadas), PostgreSQL temporal completo con operación después del inicio explícito y regresión 023 aprobado. **`npm run build` aprobado con los últimos cambios**, incluida compilación, TypeScript y generación de páginas. Migraciones anteriores intactas, sin 034 ni SQL remoto.
