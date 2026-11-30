# Dashboard DIRCOM — Dirección de Comunicaciones UFRO

Panel de gestión de tareas por coordinación. Frontend estático en HTML/CSS/JS, datos en Supabase
a través de una función serverless de Vercel (las credenciales nunca llegan al navegador).

## Estructura

```
dircom-dashboard/
├── index.html                 Estructura de la página (barra lateral, contenedores) y carga de scripts
├── manual-dircom.html         Manual de usuario
├── css/
│   └── styles.css             Estilos
├── img/
│   └── favicon.webp
├── js/
│   ├── config.js              Paleta de colores y campos del sistema
│   ├── state.js               Estado global y permisos en pantalla
│   ├── utils.js               Utilidades (fechas, colores, etiquetas, avisos)
│   ├── api.js                 Llamadas a /api/data y normalización de datos
│   ├── metricas.js            Cálculo de KPI por período (fechas, agregados, comparación)
│   ├── components/
│   │   ├── listas.js          Listas de tareas y personas
│   │   ├── modales.js         Formularios y detalle de tarea
│   │   ├── buscador.js        Buscador de la barra lateral
│   │   └── tablas.js          Indicadores y tablas de reporte (pantalla y PDF)
│   ├── views/                 Una vista por archivo
│   │   ├── dashboard.js
│   │   ├── tareas.js
│   │   ├── personas.js
│   │   ├── coordinaciones.js
│   │   ├── calendario.js
│   │   ├── reportes.js
│   │   ├── opciones.js
│   │   └── papelera.js
│   ├── reporte.js             Reporte de gestión imprimible / PDF
│   ├── exportar.js            Exportación a Excel (CSV)
│   ├── acciones.js            Crear, editar, cambiar estado y eliminar
│   ├── app.js                 Navegación y render principal
│   └── main.js                Arranque y actualización automática
├── api/
│   ├── data.js                Función serverless de Vercel (intermediario con Supabase)
│   └── keepalive.js           Cron diario que consulta Supabase para que no se pause
└── vercel.json
```

Los archivos de `js/` son scripts clásicos (no módulos ES): comparten el ámbito global para que los
`onclick="..."` del HTML generado encuentren las funciones. **El orden de los `<script>` en
`index.html` importa**: `main.js` va al final porque es el que arranca la aplicación.

## Configuración (Vercel)

Variables de entorno necesarias para `api/data.js`:

| Variable               | Descripción                               |
|------------------------|-------------------------------------------|
| `SUPABASE_URL`         | URL del proyecto Supabase                 |
| `SUPABASE_SERVICE_KEY` | Service role key de Supabase (secreta)    |
| `SESION_SECRETO`       | Firma las sesiones de Google (secreta). Sin ella no se puede entrar con Google |
| `DIRECTORA_CORREO`     | Correos @ufrontera.cl con acceso total (Administración), separados por coma. Se revisa en cada petición |
| `CRON_SECRET`          | Protege `/api/keepalive` y `/api/correos-pendientes` para que solo los llamen el cron de Vercel y pg_cron de Supabase. Debe ser el mismo valor guardado en Vault de Supabase (ver "Correos a las 8:00") |
| `CORREO_USUARIO`       | Opcional: cuenta @ufrontera.cl que envía los avisos por correo (Gmail SMTP). Sin ella y `CORREO_CLAVE` no se envían correos |
| `CORREO_CLAVE`         | Contraseña de aplicación de Google de esa cuenta (secreta) |
| `VER_COMO_CORREO`      | Opcional: correos que pueden usar "👁 Ver como…" (ver el dashboard como otra persona de Equipo, en solo lectura), separados por coma |
| `CORREO_PRUEBA`        | Opcional, solo para probar: todos los correos van a esta dirección y la app muestra el resultado del envío. No usar en Production |

El plan gratuito de Supabase pausa el proyecto tras 7 días sin actividad. Para evitarlo,
`vercel.json` programa un cron diario (12:00 UTC) que llama a `/api/keepalive`, que hace una
consulta mínima a `coordinaciones`. Los crons solo corren en el despliegue de producción (`main`).

Tablas usadas en Supabase: `coordinaciones`, `personas`, `tareas`, `opciones`.

Desde v2.3.0 la tabla `tareas` necesita la columna `completed_at` (fecha de término), que
`api/data.js` fija al marcar una tarea como completada y borra si se reabre:

```sql
alter table tareas add column if not exists completed_at timestamptz;
```

Desde v2.6.0 también necesita `asignado_por` y `asignado_at`: el servidor registra quién creó o
reasignó cada tarea (`directora`, `coord:<id>` o `general`) y cuándo. Con eso, el enlace de cada
coordinación muestra las tareas que la directora le creó o asignó desde la última visita:

```sql
alter table tareas add column if not exists asignado_por text;
alter table tareas add column if not exists asignado_at timestamptz;
```

Desde v2.7.0 (login con Google) la tabla `personas` necesita el correo de cada persona y el permiso
"Gestiona tareas". `asignado_por` puede valer además `persona:<id>`:

```sql
alter table personas add column if not exists correo text;
create unique index if not exists personas_correo_unico on personas (lower(correo));
alter table personas add column if not exists gestiona_tareas boolean not null default false;
```

Desde v2.8.0 los avisos 🔔 salen de la tabla `eventos` (creada, asignada, fecha, revision), que llena el
servidor; el "visto" de cada persona queda en `personas.visto_at`:

```sql
create table eventos (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  tipo text not null, tarea_id text not null, coord_id text, para text,
  actor_id text, actor_rol text, actor_nombre text
);
create index eventos_created_at on eventos (created_at desc);
alter table eventos enable row level security;
alter table personas add column visto_at timestamptz;
```

Desde v2.12.0 el permiso "Gestiona tareas de su coordinación":

```sql
alter table personas add column if not exists gestiona_coord boolean not null default false;
```

Desde v2.13.0 cada tarea puede llevar una **Campaña** (macroproceso institucional, como "Admisión 2027").
Es opcional, una por tarea, y la lista la administra solo Administración en 🏷 Opciones (tipo `campana`):

```sql
alter table tareas add column if not exists campana text;
```

Desde v2.15.0 "Unificar solicitantes" (🏷 Opciones, solo Administración) recuerda los grupos de nombres
parecidos que no son la misma persona:

```sql
create table if not exists solicitantes_distintos (
  clave text primary key,            -- nombres del grupo, normalizados y ordenados, separados por |
  created_at timestamptz default now()
);
alter table solicitantes_distintos enable row level security;
```

Desde v2.16.0 las tareas de tipo "Producción Programa" (UFROmedios) registran los invitados de cada capítulo
(`[{nombre, cargo, genero: mujer|hombre|otro, ufro: true|false}]`):

```sql
alter table tareas add column if not exists invitados jsonb;
```

Desde v2.17.0 cada capítulo tiene **programa** (`tareas.programa`, lista `programa` en Opciones) y cada invitado
su **tipo de contenido** (`tipo`, lista `tipo_contenido` en Opciones):

```sql
alter table tareas add column if not exists programa text;
```

### Hora de la tarea

Desde v2.20.0 la tarea puede llevar una **hora opcional** junto a la fecha límite: inicio y, si se quiere, término
(ej. a qué hora sale y vuelve a la oficina un audiovisualista con equipos). Se ve en la tarjeta, el detalle, el
calendario (antes del título, ordenadas por hora), el correo de aviso y el Excel. El servidor valida el formato
y que la de término sea posterior a la de inicio:

```sql
alter table tareas add column if not exists hora_inicio time;
alter table tareas add column if not exists hora_fin time;
```

### Productos de la tarea

Desde v2.22.0 cada tarea puede llevar uno o varios **productos** (lo que se entrega: nota de prensa, video, gráfica…).
Es opcional; se eligen en un desplegable con casillas del formulario, de la lista `producto` que administra
Administración en 🏷 Opciones. Los editan quienes editan el resto de la tarea (no integrantes). Se ven en el
detalle y en Reportes y el PDF ("Por producto": una tarea con varios productos cuenta en cada uno). Si un producto
se quita de la lista, las tareas lo conservan:

```sql
alter table tareas add column if not exists productos jsonb;
```

### Correos a las 8:00 del próximo día hábil

Desde v2.21.0 el formulario de tarea tiene la casilla **Enviar correo a las 8:00 del próximo día hábil**
(siempre visible, para todos; aparece marcada sola de 18:00 a 8:00 y los fines de semana, hora de Chile).
Si va marcada, el aviso 🔔 se registra al momento, pero el correo queda en `correos_pendientes` hasta las 8:00
del próximo día de lunes a viernes. Por tarea va un solo correo con sus datos del momento; si se eliminó,
no va ninguno. Si falta la tabla, el correo se envía al momento, como antes:

```sql
create table correos_pendientes (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  enviar_desde timestamptz not null,
  tarea_id text not null,
  evento jsonb not null,
  url text,
  fecha_anterior text
);
create index correos_pendientes_enviar on correos_pendientes (enviar_desde);
alter table correos_pendientes enable row level security;
```

**Envío a las 8:00 en punto.** El cron de Vercel (plan Hobby) corre en cualquier minuto de la hora programada,
así que el envío lo dispara **pg_cron de Supabase**, que es exacto: llama a `/api/correos-pendientes` de lunes a
viernes a las 11:00 y 12:00 UTC (las 8:00 de Chile con horario de verano y de invierno; cada llamada envía solo
lo que ya cumplió su hora). Como respaldo, `/api/keepalive` (cron de Vercel, 12:00 UTC) también envía lo pendiente.
Las filas se borran al tomarlas, así que un correo nunca sale dos veces aunque coincidan.

1. En Vercel, definir `CRON_SECRET` (una clave larga al azar) y volver a desplegar producción.
2. En Supabase → Database → Extensions, activar `pg_cron` y `pg_net`.
3. En el SQL Editor (reemplazando `LA_CLAVE` por el mismo valor de `CRON_SECRET`):

```sql
-- La clave queda cifrada en Vault, no a la vista en la tarea programada
select vault.create_secret('LA_CLAVE', 'cron_secret');

select cron.schedule('correos-8am', '0 11,12 * * 1-5', $$
  select net.http_get(
    url := 'https://dircom-dashboard.vercel.app/api/correos-pendientes',
    headers := jsonb_build_object('Authorization', 'Bearer ' ||
      (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    timeout_milliseconds := 30000
  );
$$);
```

Para revisar: `select * from cron.job_run_details order by start_time desc limit 10;` (que la tarea corrió) y
`select status_code, content from net._http_response order by created desc limit 10;` (qué respondió el endpoint).
Para quitarla: `select cron.unschedule('correos-8am');`. Si se cambia `CRON_SECRET` en Vercel, actualizarla en Vault:
`select vault.update_secret((select id from vault.secrets where name = 'cron_secret'), 'NUEVA_CLAVE');`.

## Reportes

Vista **📈 Reportes**: período configurable (atajos o fechas desde/hasta), filtro por coordinación
y comparación con el período anterior de igual duración.

| Indicador | Cálculo |
|---|---|
| Creadas / Completadas | Tareas cuya fecha de creación / de término cae en el período |
| Pendientes / Vencidas al cierre | Estado al último día del período |
| Tiempo de resolución | Días entre creación y término (promedio y mediana) |
| Cumplimiento de plazos | Completadas en o antes de su fecha límite ÷ completadas con fecha límite |

Desglose por persona, coordinación, campaña, tipo de requerimiento, categoría y solicitante.
**Invitados en programas**: de los capítulos de "Producción Programa" completados en el período, invitados por género
(Mujer, Hombre, Otro) y origen (UFRO, externo), con totales; también en el PDF y en columnas del Excel.
En el desglose por solicitante, las formas que solo difieren en mayúsculas, tildes o espacios cuentan como
una sola (se muestra la más usada); el Excel conserva el nombre tal como se escribió.
Salidas: **PDF** (ventana de impresión) y **Excel (CSV)** con el detalle de cada tarea y columnas
Sí/No para filtrar o armar tablas dinámicas. Las tareas en la papelera no se consideran.

## Desarrollo local

La interfaz se puede abrir directamente, pero los datos vienen de `/api/data`, que solo existe
cuando corre Vercel. Para probar con datos reales:

```
npm i -g vercel
vercel link        # vincular con el proyecto existente
vercel env pull    # descargar las variables de entorno
vercel dev         # http://localhost:3000
```

## Vistas por rol

**Login con Google** (`https://<dominio>/` → "Iniciar sesión con Google", solo cuentas @ufrontera.cl).
`api/data.js` verifica el token de Google, busca a la persona por `personas.correo` y entrega una
sesión firmada de 30 días. El rol se vuelve a calcular en cada petición:

| Rol | Cómo se define | Puede |
|---|---|---|
| Administración (`directora`) | Correo en `DIRECTORA_CORREO` | Todo |
| Gestiona tareas (`gestor`) | `personas.gestiona_tareas` | Crear y modificar tareas de todas las coordinaciones |
| Coordinador/a (`coordinador`) | `personas.es_jefe` | Todo con las tareas de su coordinación; nombre y cargo de su equipo |
| Gestiona tareas de su coordinación (`gestorCoord`) | `personas.gestiona_coord` | Crear y modificar tareas de su coordinación (como el coordinador/a, sin editar personas ni recibir los avisos de Revisión) |
| Integrante (`integrante`) | Resto | En sus tareas abiertas: estado hasta Revisión, descripción y link |

Personas, permisos, correos, coordinaciones y opciones solo los modifica Administración. Los
permisos se comprueban en el servidor (`denegar()`); la interfaz solo oculta los botones.

Sin sesión, la API responde 401 y no entrega datos: la app muestra la pantalla de login sobre un
tablero de muestra desenfocado. Desde v2.10.0 no hay otra forma de entrar (se retiraron el enlace
`?k=` y los enlaces por coordinación `?coord=`).

## Historial de versiones

- **v2.23.0** (2026-11-30) — 🏷 Opciones: Administración ordena cada lista arrastrando desde ⠿ (mouse o pantalla táctil); el orden (`opciones.orden`) se guarda al soltar con la acción `ordenarOpciones` y es el de los desplegables
- **v2.22.0** (2026-11-30) — Productos de la tarea: varios por tarea, opcionales, en un desplegable con casillas (lista `producto` en 🏷 Opciones, solo Administración). Se ven en el detalle y en el bloque "Por producto" de Reportes y el PDF (`tareas.productos`, jsonb). Formulario de tarea más ancho
- **v2.21.0** (2026-11-30) — Casilla "Enviar correo a las 8:00 del próximo día hábil" en el formulario de tarea, siempre visible y marcada sola de 18:00 a 8:00 y los fines de semana. El correo espera en `correos_pendientes` y sale a las 8:00 en punto (pg_cron de Supabase, con el cron de Vercel de respaldo): un solo correo por tarea, con sus datos finales; el aviso 🔔 sale al momento
- **v2.20.0** (2026-11-27) — Hora opcional en la tarea (inicio y término, ambos opcionales) junto a la fecha límite. Se ve en la tarjeta, el detalle, el calendario (ordenado por hora), el correo de aviso y el Excel
- **v2.19.0** (2026-11-23) — Al elegir la persona asignada, la tarea toma su coordinación y ese campo queda bloqueado mientras coincidan. Coordinador/a y "Gestiona tareas de su coordinación" asignan solo a su equipo. El servidor rechaza combinaciones nuevas de persona y coordinación que no coincidan; las tareas antiguas se pueden seguir editando
- **v2.18.0** (2026-11-20) — Banner rojo fijo de tareas vencidas en Dashboard y Tareas: no se puede cerrar y desaparece cuando ya no quedan vencidas. Integrante ve las suyas; coordinador/a y "Gestiona tareas de su coordinación", las de su coordinación; Administración y "Gestiona tareas", las de toda la Dirección. Clic: listado de esas vencidas
- **v2.17.1** (2026-11-19) — Reportes y PDF: los bloques de UFROmedios (invitados en programas, por programa y por tipo de contenido) van al final. Programas y tipos de contenido con mayúscula inicial (programas sin puntos suspensivos). Opciones en orden fijo: Campaña, Categoría, Tipo de requerimiento, Programa, Tipo de contenido
- **v2.17.0** (2026-11-19) — Programas UFROmedios: cada capítulo elige su **programa** y cada invitado su **tipo de contenido** (listas en Opciones, administradas por la directora). Reportes y PDF: invitados por programa y por tipo de contenido. Nuevo botón "⬇ Invitados (CSV)": una fila por invitado, con las columnas de la planilla antigua más el origen. Sin importar el historial de la planilla: se parte desde noviembre 2026
- **v2.16.0** (2026-11-18) — Invitados de programas (UFROmedios): cuando el tipo de requerimiento es "Producción Programa", la tarea (un capítulo) registra cada invitado con nombre, cargo o institución, género (Mujer, Hombre, Otro) y origen (UFRO o externo). Lo llenan quienes pueden editar la tarea (no integrantes). Totales en el detalle y la lista; bloque "Invitados en programas" en Reportes y el PDF; columnas en el Excel (`tareas.invitados`, jsonb)
- **v2.15.1** (2026-11-18) — Unificar solicitantes: "✋ Unificar a mano" (cualquier combinación de nombres, con buscador), "🚫 Grupos descartados" con "Volver a mostrar", y la detección ignora el orden de las palabras y los títulos (Sr., Sra., Dr., Dra., Prof., etc.)
- **v2.15.0** (2026-11-18) — Solicitantes: sugerencias al escribir (por cualquier palabra, sin importar tildes); los reportes juntan las formas que solo difieren en mayúsculas, tildes o espacios; "Unificar solicitantes" en 🏷 Opciones detecta nombres parecidos (errores de tipeo, uno o dos apellidos, iniciales) y corrige todas sus tareas, o los marca como personas distintas (`solicitantes_distintos`)
- **v2.14.0** (2026-11-18) — Descripción con formato simple al estilo WhatsApp: botones **B**, *I* y • Lista sobre el cuadro; el detalle muestra párrafos, saltos de línea, `*negrita*`, `_cursiva_`, listas `- ` y enlaces clicables. El texto se sigue guardando plano (se escapa antes de dar formato)
- **v2.13.0** (2026-11-18) — Campaña: etiqueta opcional (una por tarea) para agrupar tareas de un macroproceso institucional. Lista en 🏷 Opciones (solo Administración); se ve como etiqueta 📣 en la tarea, se filtra y se busca en Tareas, y aparece en Reportes, el PDF y el Excel. Si se quita de la lista, las tareas la conservan
- **v2.12.1** (2026-10-28) — Imagen y Diseño y Marketing intercambian su color; se quita el aviso de tareas sin fecha de término (las tareas anteriores al lanzamiento se borraron)
- **v2.12.0** (2026-10-28) — Permiso "Gestiona tareas de su coordinación" (`personas.gestiona_coord`, rol `gestorCoord`): crea, edita, completa y archiva tareas solo de su coordinación; su coordinador/a recibe aviso 🔔 y correo de lo que crea, asigna o cambia de fecha
- **v2.11.0** (2026-10-27) — Calendario de toda la Dirección para coordinadores/as: `getAll` les entrega aparte (`calendario`) las tareas con fecha de las demás coordinaciones, solo para el calendario y sin poder editarlas; integrantes ven solo su calendario. "👁 Ver como…" para los correos de `VER_COMO_CORREO`: el servidor arma la vista de otra persona y rechaza cualquier cambio mientras está activo
- **v2.10.0** (2026-10-23) — Solo se entra con Google: se retiran el enlace de Administración `?k=` (`DIRECTORA_KEY`), los enlaces antiguos y las variables `ENLACES_SOLO_LECTURA` y `SOLO_CON_GOOGLE`
- **v2.9.0** (2026-10-23) — Avisos por correo con las mismas reglas que los avisos 🔔 (botón "Ver en dashboard", modo prueba con `CORREO_PRUEBA`); aviso cuando cambia la fecha límite; la fecha límite ya no se muestra un día antes ni vence antes de tiempo
- **v2.8.0** (2026-10-22) — Avisos 🔔 por persona: asignaciones (a la persona asignada y, si viene de Administración o de quien gestiona tareas, a su coordinador/a), tareas que pasan a Revisión (al coordinador/a) y tareas creadas por otras personas (a Administración); el "visto" se guarda en el servidor
- **v2.7.0** (2026-10-21) — Login con Google (@ufrontera.cl) y permisos por persona aplicados en el servidor (Integrante, Gestiona tareas, Coordinador/a, Administración); pantalla de login sobre un tablero desenfocado (`SOLO_CON_GOOGLE`); la vista de la directora pasa a llamarse Administración; nombre "DirCom"
- **v2.6.0** (2026-10-19) — Avisos para cada coordinación: tareas creadas o asignadas por la directora desde la última visita (aviso, etiqueta "Nueva" y contador en la pestaña); Equipo con tareas por persona
- v2.4.0 — Vista de la directora protegida con clave; Reportes solo para la directora; cada coordinación recibe solo sus tareas
- v2.3.0 — Vista Reportes: período configurable, KPI, comparación, PDF y exportación a Excel; registro de fecha de término
- v2.2.0 — Código separado en archivos (`css/`, `js/`, `img/`), sin cambios de funcionalidad
- v2.1.2 — Celdas del calendario con tamaño fijo
- v2.1.1 — Favicon
- v2.1.0 — Vista de calendario
- v2.0.0 — Migración a Supabase + Vercel serverless
- v1.5.0 — Buscador, ordenamiento, vista Opciones
- v1.4.0 — Papelera/archivado, URLs por coordinación
- v1.3.0 — Migración Google Sheets → Supabase
- v1.0.0 — MVP con Google Sheets + Apps Script
