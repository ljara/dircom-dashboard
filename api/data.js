// api/data.js — Vercel Serverless Function
// Actúa como intermediario entre el dashboard y Supabase
// Las credenciales nunca llegan al browser

import { timingSafeEqual, createHmac } from 'crypto';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY;

const headers = {
  'Content-Type':  'application/json',
  'apikey':        SUPABASE_KEY,
  'Authorization': 'Bearer ' + SUPABASE_KEY,
  'Prefer':        'return=representation'
};

async function sbGet(table, params = '') {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${params}`, { headers });
  if (!res.ok) throw new Error(`Error leyendo ${table}: ${res.statusText}`);
  return res.json();
}

async function sbPost(table, body) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
    method: 'POST', headers, body: JSON.stringify(body)
  });
  if (!res.ok) { const e = await res.json(); throw new Error(e.message || res.statusText); }
  return res.json();
}

async function sbPatch(table, id, body) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${id}`, {
    method: 'PATCH', headers, body: JSON.stringify(body)
  });
  if (!res.ok) { const e = await res.json(); throw new Error(e.message || res.statusText); }
  return res.json();
}

async function sbPatchWhere(table, where, body) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${where}`, {
    method: 'PATCH', headers, body: JSON.stringify(body)
  });
  if (!res.ok) { const e = await res.json(); throw new Error(e.message || res.statusText); }
  return res.json();
}

// Registra la fecha de término (completed_at) según el estado de la tarea:
// - al pasar a 'done' se fija ahora, solo si no tenía (editar una tarea completada no la cambia)
// - al volver a un estado pendiente se borra
// - al archivar no se toca
async function syncCompletedAt(id, status) {
  if (status === 'done') {
    await sbPatchWhere('tareas', `id=eq.${id}&completed_at=is.null`, { completed_at: new Date().toISOString() });
  } else if (status && status !== 'archivada') {
    await sbPatchWhere('tareas', `id=eq.${id}&completed_at=not.is.null`, { completed_at: null });
  }
}

async function sbDelete(table, id) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${id}`, {
    method: 'DELETE', headers
  });
  if (!res.ok) { const e = await res.json(); throw new Error(e.message || res.statusText); }
  return true;
}

async function sbDeleteWhere(table, where) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${where}`, {
    method: 'DELETE', headers
  });
  if (!res.ok) { const e = await res.json(); throw new Error(e.message || res.statusText); }
  return true;
}

// ── Sesión con Google (cuentas @ufrontera.cl) ──────────────
// El navegador envía el token de Google una vez (acción 'login'); el servidor lo verifica,
// busca a la persona por su correo en Equipo y entrega una sesión firmada (SESION_SECRETO).
const GOOGLE_CLIENT_ID = '540830306378-ci8r51abn7f8eces34di97s20cc13hhu.apps.googleusercontent.com';
const DOMINIO = 'ufrontera.cl';
const DURACION_SESION = 30 * 24 * 60 * 60 * 1000;   // 30 días

const firmar = texto => createHmac('sha256', process.env.SESION_SECRETO).update(texto).digest('base64url');

function crearSesion(datos) {
  const cuerpo = Buffer.from(JSON.stringify({ ...datos, exp: Date.now() + DURACION_SESION })).toString('base64url');
  return cuerpo + '.' + firmar(cuerpo);
}

function leerSesion(token) {
  if (!process.env.SESION_SECRETO || typeof token !== 'string') return null;
  const [cuerpo, firma] = token.split('.');
  if (!cuerpo || !firma) return null;
  const a = Buffer.from(firma), b = Buffer.from(firmar(cuerpo));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const datos = JSON.parse(Buffer.from(cuerpo, 'base64url').toString());
    return datos.exp > Date.now() ? datos : null;
  } catch { return null; }
}

// Devuelve el correo si el token de Google es válido, de este dashboard y de @ufrontera.cl
async function verificarGoogle(credential) {
  if (typeof credential !== 'string') return null;
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential));
  if (!r.ok) return null;
  const t = await r.json();
  const correo = String(t.email || '').toLowerCase();
  if (t.aud !== GOOGLE_CLIENT_ID || String(t.email_verified) !== 'true' || !correo.endsWith('@' + DOMINIO)) return null;
  return correo;
}

// Correos con los que la directora puede entrar con Google (variable DIRECTORA_CORREO, separados por coma)
const correosDirectora = () => (process.env.DIRECTORA_CORREO || '').split(',').map(c => c.trim().toLowerCase()).filter(Boolean);

// ── Rol de quien hace la petición ──────────────────────────
// Solo con sesión de Google: directora (DIRECTORA_CORREO), gestor (gestiona_tareas),
// coordinador (es_jefe), gestorCoord (gestiona_coord) o integrante, según Equipo.
// { loginRequerido } = sin sesión; { sesionInvalida } = la sesión venció o la persona ya no está en Equipo

const yoDe = p => ({ id: p.id, nombre: p.nombre, correo: p.correo, visto: p.visto_at || null });
const CAMPOS_PERSONA = 'id,nombre,coord_id,es_jefe,gestiona_tareas,gestiona_coord,correo,visto_at';

// Dentro de una coordinación: coordinador/a, gestiona las tareas de su coordinación
// (como el coordinador/a, pero sin el cargo ni sus avisos) o integrante
const rolCoordinacion = p =>
  p.es_jefe === true || p.es_jefe === 'true' ? 'coordinador'
  : p.gestiona_coord === true ? 'gestorCoord' : 'integrante';

// Rol de una persona de Equipo según su ficha
function accesoPersona(p) {
  if (correosDirectora().includes(p.correo)) return { rol: 'directora', coord: null, yo: yoDe(p) };
  // Gestiona tareas: crea y modifica tareas de todas las coordinaciones (sin etiqueta de cargo)
  if (p.gestiona_tareas === true) return { rol: 'gestor', coord: null, yo: yoDe(p) };
  return {
    rol: rolCoordinacion(p),
    coord: String(p.coord_id || '-'),   // sin coordinación no ve tareas
    yo: yoDe(p)
  };
}

// "Ver como": solo los correos de VER_COMO_CORREO (separados por coma) pueden ver el dashboard
// como otra persona de Equipo, en solo lectura
const correosVerComo = () => (process.env.VER_COMO_CORREO || '').split(',').map(c => c.trim().toLowerCase()).filter(Boolean);

async function resolverAcceso(sesion, verComo) {
  if (sesion) {
    const s = leerSesion(sesion);
    if (s && (s.directora || s.pid)) {
      const puedeVerComo = correosVerComo().includes(s.correo);
      if (verComo && puedeVerComo) {
        const [o] = await sbGet('personas', `id=eq.${encodeURIComponent(verComo)}&select=${CAMPOS_PERSONA}`);
        if (o) return { ...accesoPersona(o), viendoComo: true, puedeVerComo };
      }
      const [p] = s.pid
        ? await sbGet('personas', `id=eq.${encodeURIComponent(s.pid)}&select=${CAMPOS_PERSONA}`)
        : [];
      // DIRECTORA_CORREO se revisa en cada petición: agregar o quitar un correo en Vercel
      // da o quita el acceso total sin volver a entrar
      if (correosDirectora().includes(s.correo))
        return { rol: 'directora', coord: null, puedeVerComo,
                 yo: p && p.correo === s.correo ? yoDe(p) : { nombre: 'Administración', correo: s.correo } };
      // Quitar a la persona de Equipo (o cambiar su correo) le corta el acceso
      if (p && p.correo === s.correo) return { ...accesoPersona(p), puedeVerComo };
    }
    return { sesionInvalida: true };
  }
  return { loginRequerido: true };
}

// ── Permisos (tabla "Quién hace qué" del manual del equipo) ─
// Devuelve el motivo si el rol no puede hacer la acción, o null si puede.
// actual = fila actual de la tarea o persona que se modifica.
const SOLO_DIRECTORA = ['addPersona', 'deletePersona', 'addCoordinacion', 'deleteCoordinacion', 'addOpcion', 'deleteOpcion', 'ordenarOpciones',
  'unificarSolicitante', 'ignorarSolicitantes', 'restaurarSolicitantes'];
const CAMPOS_INTEGRANTE = ['status', 'descripcion', 'link'];
const ESTADOS_INTEGRANTE = ['todo', 'progress', 'review'];

function denegar(acceso, action, body = {}, actual = null) {
  if (acceso.rol === 'directora') return null;
  if (SOLO_DIRECTORA.includes(action)) return 'Solo Administración puede hacer esto';
  const propia = c => String(c ?? '') === acceso.coord;
  if (acceso.rol === 'gestor')
    return action.endsWith('Tarea') ? null : 'Pídele este cambio a Administración';
  // Gestiona las tareas de su coordinación: lo mismo que el coordinador/a, pero solo tareas
  if (acceso.rol === 'gestorCoord' && !action.endsWith('Tarea')) return 'Pídele este cambio a tu coordinador/a';
  if (acceso.rol === 'coordinador' || acceso.rol === 'gestorCoord') {
    if (actual && !propia(actual.coord_id)) return 'Solo puedes modificar lo de tu coordinación';
    if (action.endsWith('Tarea') && 'coord_id' in body && !propia(body.coord_id))
      return 'Solo puedes crear o mover tareas dentro de tu coordinación';
    return null;
  }
  // Integrante: solo sus tareas abiertas; estado hasta Revisión, descripción y link
  if (action !== 'updateTarea') return 'Pídele este cambio a tu coordinador/a';
  if (!actual || actual.asignado !== acceso.yo.nombre) return 'Solo puedes modificar tus propias tareas';
  if (['done', 'archivada'].includes(actual.status)) return 'Esta tarea ya está cerrada: pídele el cambio a tu coordinador/a';
  if (Object.keys(body).some(c => !CAMPOS_INTEGRANTE.includes(c))) return 'Solo puedes cambiar el estado, la descripción y el link';
  if ('status' in body && !ESTADOS_INTEGRANTE.includes(body.status))
    return 'Cuando termines, pásala a Revisión: tu coordinador/a la da por completada';
  return null;
}

// Campos obligatorios de una tarea: todos menos descripción y link
const OBLIGATORIOS_TAREA = ['titulo', 'coord_id', 'solicitante', 'tipo_requerimiento', 'categoria',
                            'asignado', 'prioridad', 'status', 'fecha'];
const NOMBRES_CAMPOS = { titulo: 'título', coord_id: 'coordinación', solicitante: 'solicitante',
  tipo_requerimiento: 'tipo de requerimiento', categoria: 'categoría', asignado: 'persona asignada',
  prioridad: 'prioridad', status: 'estado', fecha: 'fecha límite' };
const vacio = v => v === undefined || v === null || String(v).trim() === '';
// Hora opcional de la tarea ("HH:MM", o null para quitarla). Devuelve un error o null
function limpiarHoras(body) {
  for (const c of ['hora_inicio', 'hora_fin']) {
    if (!(c in body)) continue;
    const v = String(body[c] ?? '').trim().slice(0, 5);
    if (v && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return 'Hora no válida';
    body[c] = v || null;
  }
  if ('hora_inicio' in body && 'hora_fin' in body && body.hora_fin) {
    if (!body.hora_inicio) return 'Falta la hora de inicio';
    if (body.hora_fin <= body.hora_inicio) return 'La hora de término debe ser posterior a la de inicio';
  }
  return null;
}

// Invitados de un capítulo de programa: lista limpia [{nombre, cargo, genero, ufro, tipo}] o error
function limpiarInvitados(v) {
  if (v === null || v === undefined) return { lista: null };
  if (!Array.isArray(v) || v.length > 60) return { error: 'Lista de invitados no válida' };
  const lista = v.map(i => ({
    nombre: String(i?.nombre ?? '').trim().slice(0, 150),
    cargo:  String(i?.cargo ?? '').trim().slice(0, 150),
    genero: i?.genero,
    ufro:   i?.ufro,
    tipo:   String(i?.tipo ?? '').trim().slice(0, 100)
  }));
  if (lista.some(i => !i.nombre || !['mujer', 'hombre', 'otro'].includes(i.genero) || typeof i.ufro !== 'boolean'))
    return { error: 'Cada invitado necesita nombre, género y origen (UFRO o externo)' };
  return { lista };
}

// Productos de la tarea (lista `producto` de Opciones): textos sin repetir, o null si no hay
function limpiarProductos(v) {
  if (v === null || v === undefined) return { lista: null };
  if (!Array.isArray(v) || v.length > 40) return { error: 'Lista de productos no válida' };
  const lista = [...new Set(v.map(p => String(p ?? '').trim().slice(0, 100)).filter(Boolean))];
  return { lista: lista.length ? lista : null };
}

const errorObligatorios = campos => 'Falta completar: ' + campos.map(c => NOMBRES_CAMPOS[c]).join(', ');

// La tarea va en la coordinación de la persona asignada. No se valida si la persona
// no tiene coordinación o ya no está en Equipo (tareas antiguas)
async function errorCoordAsignado(asignado, coordId) {
  if (vacio(asignado) || vacio(coordId)) return null;
  const filas = await sbGet('personas', `nombre=eq.${encodeURIComponent(asignado)}&select=coord_id`);
  if (!filas.length || filas.some(p => vacio(p.coord_id) || String(p.coord_id) === String(coordId))) return null;
  return `${asignado} pertenece a otra coordinación: la tarea debe quedar en la coordinación de la persona asignada`;
}

// Quién asignó la tarea y cuándo (para avisar a la coordinación cuando asigna la directora):
// 'directora' o 'persona:<id>'
function registroAsignacion(acceso) {
  const por = acceso.rol === 'directora' ? 'directora' : 'persona:' + acceso.yo.id;
  return { asignado_por: por, asignado_at: new Date().toISOString() };
}

// ── Avisos (🔔) ────────────────────────────────────────────
// Cada creación, reasignación, cambio de fecha límite o paso a Revisión queda en la tabla eventos.
// tipo: 'creada' | 'asignada' | 'fecha' | 'revision'; para = persona asignada (nombre)
// diferir: el correo queda en espera hasta las 8:00 del próximo día hábil (el aviso 🔔 sale al momento)
async function registrarEvento(acceso, tipo, tarea, url, diferir = false) {
  const evento = {
    tipo, tarea_id: tarea.id, coord_id: tarea.coord_id ?? null, para: tarea.asignado || null,
    actor_id: acceso.yo?.id || null, actor_rol: acceso.rol,
    actor_nombre: acceso.rol === 'directora' ? 'Administración' : acceso.yo?.nombre || null
  };
  try { await sbPost('eventos', evento); }
  catch (e) { console.error('No se pudo registrar el evento:', e); }   // el aviso no debe frenar el cambio
  if (diferir) {
    try { return await programarCorreo(evento, tarea, url); }
    catch (e) { console.error('No se pudo programar el correo; se envía ahora:', e); }
  }
  return enviarCorreos(evento, tarea, url);
}

// Quién recibe cada aviso (nunca quien hizo el cambio):
// - la persona asignada: cuando le crean o asignan una tarea, o le cambian la fecha límite
// - coordinador/a: lo que Administración o quien gestiona tareas (de todas o de su coordinación)
//   crea, asigna o cambia de fecha en su coordinación, y las tareas de su coordinación que pasan a Revisión
// - Administración: las tareas que crea otra persona
function avisoPara(acceso, e) {
  const yo = acceso.yo;
  if (e.actor_id && e.actor_id === yo.id) return false;
  if (e.tipo !== 'revision' && e.para && e.para === yo.nombre) return true;
  if (acceso.rol === 'directora') return e.tipo === 'creada' && e.actor_rol !== 'directora';
  if (acceso.rol === 'coordinador' && String(e.coord_id ?? '') === acceso.coord)
    return e.tipo === 'revision' || ['directora', 'gestor', 'gestorCoord'].includes(e.actor_rol);
  return false;
}

const DIAS_AVISOS = 7;   // sin visto guardado: avisos de la última semana
async function avisosDe(acceso) {
  if (!acceso.yo) return [];
  const desde = acceso.yo.visto || new Date(Date.now() - DIAS_AVISOS * 864e5).toISOString();
  try {
    const eventos = await sbGet('eventos',
      `created_at=gt.${encodeURIComponent(desde)}&order=created_at.desc&limit=300`);
    return eventos.filter(e => avisoPara(acceso, e));
  } catch (e) { console.error('No se pudieron leer los eventos:', e); return []; }
}

// ── Avisos por correo ──────────────────────────────────────
// Se envían al momento, con las mismas reglas que los avisos 🔔 (avisoPara).
// Requiere CORREO_USUARIO y CORREO_CLAVE (contraseña de aplicación de Google).
// CORREO_PRUEBA: si está, todos los correos van a esa dirección (para probar sin molestar al equipo).
function accesoDe(p) {
  if (correosDirectora().includes(p.correo)) return { rol: 'directora', yo: { id: p.id, nombre: p.nombre } };
  if (p.gestiona_tareas === true) return { rol: 'gestor', yo: { id: p.id, nombre: p.nombre } };
  return { rol: rolCoordinacion(p), coord: String(p.coord_id || '-'), yo: { id: p.id, nombre: p.nombre } };
}

async function destinatarios(evento) {
  const personas = await sbGet('personas', 'select=id,nombre,coord_id,es_jefe,gestiona_tareas,gestiona_coord,correo&correo=not.is.null');
  const lista = personas.filter(p => avisoPara(accesoDe(p), evento)).map(p => ({ nombre: p.nombre, correo: p.correo }));
  // Administración sin ficha en Equipo
  const conFicha = new Set(personas.map(p => p.correo));
  correosDirectora().filter(c => !conFicha.has(c))
    .forEach(c => { if (avisoPara({ rol: 'directora', yo: { nombre: 'Administración' } }, evento)) lista.push({ nombre: 'Administración', correo: c }); });
  return [...new Map(lista.map(d => [d.correo, d])).values()];
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fechaCorta = f => { const d = new Date(String(f).slice(0, 10) + 'T12:00:00'); return isNaN(d) ? '' : d.toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }); };

const horaCorreo = t => t.hora_inicio ? String(t.hora_inicio).slice(0, 5) + (t.hora_fin ? '–' + String(t.hora_fin).slice(0, 5) : '') : '';

function armarCorreo(evento, tarea, coordNombre, dest, url) {
  const por = evento.actor_nombre || 'Alguien';
  const paraTi = evento.para && evento.para === dest.nombre;
  const [asunto, frase] =
    evento.tipo === 'revision' ? ['Tarea en revisión', `${esc(por)} pasó a <strong>Revisión</strong> esta tarea. Revísala y dala por completada o devuélvela.`]
    : evento.tipo === 'fecha' ? ['Cambio en fecha de entrega', `${esc(por)} cambió la fecha límite${paraTi ? ' de tu tarea' : ''}${tarea.fecha_anterior ? ' (antes: ' + esc(fechaCorta(tarea.fecha_anterior)) + ')' : ''}.`]
    : evento.tipo === 'creada' ? ['Nueva tarea', paraTi ? `${esc(por)} te asignó una tarea nueva.` : `${esc(por)} creó una tarea nueva.`]
    : ['Tarea asignada', paraTi ? `${esc(por)} te asignó esta tarea.` : `${esc(por)} asignó esta tarea${evento.para ? ' a ' + esc(evento.para) : ''}.`];
  const fila = (k, v) => v ? `<tr><td style="padding:4px 12px 4px 0;color:#6b7280">${k}</td><td style="padding:4px 0">${esc(v)}</td></tr>` : '';
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2937;max-width:520px">
  <p>Hola ${esc(dest.nombre)},</p>
  <p>${frase}</p>
  <div style="border:1px solid #e5e7eb;border-radius:8px;padding:14px 16px;margin:16px 0">
    <div style="font-size:16px;font-weight:bold;margin-bottom:8px">${esc(tarea.titulo)}</div>
    <table style="font-size:13px;border-collapse:collapse">
      ${fila('Coordinación', coordNombre)}${fila('Solicitante', tarea.solicitante)}${fila('Asignada a', tarea.asignado)}${fila('Fecha límite', fechaCorta(tarea.fecha))}${fila('Hora', horaCorreo(tarea))}
    </table>
  </div>
  <p><a href="${url}" style="background:#00447F;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block">Ver en dashboard</a></p>
  <p style="font-size:12px;color:#6b7280;margin-top:24px">Aviso automático de DirCom — Gestión de tareas. No respondas este correo.</p>
</div>`;
  // Versión en texto plano: los correos solo HTML tienen más probabilidad de caer en spam
  const texto = [
    `Hola ${dest.nombre},`, '', frase.replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'), '',
    tarea.titulo,
    ...[['Coordinación', coordNombre], ['Solicitante', tarea.solicitante], ['Asignada a', tarea.asignado], ['Fecha límite', fechaCorta(tarea.fecha)], ['Hora', horaCorreo(tarea)]]
      .filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`),
    '', `Ver en dashboard: ${url}`, '', 'Aviso automático de DirCom — Gestión de tareas. No respondas este correo.'
  ].join('\n');
  return { asunto: `🔔 ${asunto}: ${tarea.titulo}`, html, texto };
}

// Devuelve un resumen del envío (se muestra en pantalla solo en modo prueba)
let transporte = null;
async function enviarCorreos(evento, tarea, url) {
  const usuario = process.env.CORREO_USUARIO, clave = process.env.CORREO_CLAVE;
  if (!usuario || !clave) return 'no se envió: faltan CORREO_USUARIO o CORREO_CLAVE en Vercel';
  try {
    const dest = await destinatarios(evento);
    if (!dest.length) return 'nadie a quien avisar (¿la persona asignada y su coordinador/a tienen correo en Equipo?)';
    const [coord] = tarea.coord_id ? await sbGet('coordinaciones', `id=eq.${encodeURIComponent(tarea.coord_id)}&select=nombre`) : [];
    if (!transporte) {
      const { default: nodemailer } = await import('nodemailer');
      transporte = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true,
        auth: { user: usuario, pass: clave.replace(/\s/g, '') }, connectionTimeout: 5000, socketTimeout: 5000 });
    }
    const prueba = (process.env.CORREO_PRUEBA || '').trim();
    const envios = dest.map(d => {
      const { asunto, html, texto } = armarCorreo(evento, tarea, coord?.nombre, d, url);
      return transporte.sendMail({
        from: `"DirCom" <${usuario}>`,
        to: prueba || d.correo,
        subject: prueba ? asunto.replace('🔔 ', `🔔 [Prueba → ${d.nombre}] `) : asunto,
        html, text: texto
      });
    });
    const r = await Promise.allSettled(envios);
    const fallidos = r.filter(x => x.status === 'rejected');
    fallidos.forEach(x => console.error('No se pudo enviar un correo:', x.reason));
    const nombres = dest.map(d => d.nombre).join(', ');
    return fallidos.length ? `error al enviar a ${nombres}: ${fallidos[0].reason?.message || fallidos[0].reason}`
                           : `enviado (para ${nombres})`;
  } catch (e) {   // el correo no debe frenar el cambio
    console.error('Error al enviar correos:', e);
    return 'error: ' + e.message;
  }
}

// ── Correos programados ────────────────────────────────────
// Casilla "Enviar correo a las 8:00 del próximo día hábil" del formulario de tarea: el correo queda en
// correos_pendientes y lo envía api/correos-pendientes.js, que llama pg_cron de Supabase a las 8:00 en punto
// (api/keepalive.js, el cron de Vercel, lo repite como respaldo).
const ZONA = 'America/Santiago';
const horaChile = t => +new Intl.DateTimeFormat('en-GB', { timeZone: ZONA, hour: '2-digit', hourCycle: 'h23' }).format(t);

// Las 8:00 (hora de Chile) del próximo día de lunes a viernes que aún no llega
export function proximaJornada(ahora = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(ahora).map(x => [x.type, x.value]));
  for (let i = 0; i < 8; i++) {
    const dia = new Date(Date.UTC(+p.year, +p.month - 1, +p.day + i));
    if ([0, 6].includes(dia.getUTCDay())) continue;
    // En Chile las 8:00 son las 11:00 o las 12:00 UTC, según el horario de verano o invierno
    const ocho = [11, 12].map(h => new Date(dia.getTime() + h * 36e5)).find(t => horaChile(t) === 8);
    if (ocho && ocho > ahora) return ocho;
  }
  throw new Error('No se pudo calcular la próxima jornada');
}

async function programarCorreo(evento, tarea, url) {
  const cuando = proximaJornada();
  await sbPost('correos_pendientes', {
    enviar_desde: cuando.toISOString(), tarea_id: tarea.id, evento, url,
    fecha_anterior: tarea.fecha_anterior ? String(tarea.fecha_anterior).slice(0, 10) : null
  });
  const dia = cuando.toLocaleDateString('es-CL', { timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'long' });
  return `correo programado para el ${dia} a las 8:00`;
}

// Envía los correos programados cuya hora ya llegó. Por tarea va un solo correo con sus datos de ese momento:
// - asignación: el de "nueva tarea" o "asignada" más reciente, si la persona sigue siendo la misma
//   (si la reasignaron después con aviso inmediato, ese ya le llegó); incluye cambios de fecha posteriores
// - cambio de fecha: solo si la fecha sigue distinta de la original
// - revisión: solo si la tarea sigue en Revisión
// Si la tarea se eliminó, no se envía nada.
// Las filas se borran al tomarlas (DELETE que devuelve lo borrado): si dos envíos coinciden
// (pg_cron de Supabase y el respaldo de Vercel), cada correo lo toma solo uno y no sale repetido.
export async function enviarCorreosPendientes() {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/correos_pendientes?enviar_desde=lte.${encodeURIComponent(new Date().toISOString())}`,
    { method: 'DELETE', headers });
  if (!r.ok) throw new Error(`Error tomando correos_pendientes: ${r.status} ${r.statusText}`);
  const filas = (await r.json()).sort((a, b) => a.id - b.id);
  const porTarea = new Map();
  filas.forEach(f => porTarea.set(f.tarea_id, [...(porTarea.get(f.tarea_id) || []), f]));
  const resultados = [];
  for (const [tareaId, lista] of porTarea) {
    try {
      const [tarea] = await sbGet('tareas', `id=eq.${encodeURIComponent(tareaId)}`);
      if (!tarea) resultados.push(`${tareaId}: eliminada, sin correo`);
      else {
        const actual = e => ({ ...e, para: tarea.asignado || null, coord_id: tarea.coord_id ?? null });
        const asig = lista.filter(f => ['creada', 'asignada'].includes(f.evento.tipo));
        const ultima = asig.at(-1);
        if (ultima) {
          if (String(ultima.evento.para ?? '') === String(tarea.asignado ?? '')) {
            const tipo = asig.some(f => f.evento.tipo === 'creada') ? 'creada' : 'asignada';
            resultados.push(await enviarCorreos(actual({ ...ultima.evento, tipo }), tarea, ultima.url));
          }
        } else {
          const fechas = lista.filter(f => f.evento.tipo === 'fecha');
          const anterior = fechas[0]?.fecha_anterior;
          if (fechas.length && String(anterior ?? '').slice(0, 10) !== String(tarea.fecha ?? '').slice(0, 10))
            resultados.push(await enviarCorreos(actual(fechas.at(-1).evento), { ...tarea, fecha_anterior: anterior }, fechas.at(-1).url));
        }
        const rev = lista.filter(f => f.evento.tipo === 'revision').at(-1);
        if (rev && tarea.status === 'review') resultados.push(await enviarCorreos(actual(rev.evento), tarea, rev.url));
      }
    } catch (e) {
      console.error('Error con un correo programado:', e);
      resultados.push(`${tareaId}: error ${e.message}`);
    }
  }
  return resultados;
}

// Modo prueba: el resultado del envío vuelve al navegador para mostrarlo
const resumenCorreo = r => (process.env.CORREO_PRUEBA || '').trim() && r ? { correo: r } : {};

// Correo de la persona (para entrar con Google): solo la directora lo ve y lo modifica.
// Devuelve el body sin correo, con el correo normalizado (null si viene vacío) o un error.
function prepararCorreo(body, acceso) {
  const { correo, ...resto } = body;
  if (correo === undefined || acceso.rol !== 'directora') return { body: resto };
  const limpio = String(correo ?? '').trim().toLowerCase();
  if (limpio && !/^[^@\s]+@ufrontera\.cl$/.test(limpio)) return { error: 'El correo debe ser @ufrontera.cl' };
  return { body: { ...resto, correo: limpio || null } };
}

export default async function handler(req, res) {
  // CORS — solo permite origen del dashboard
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const { action, data, sesion, verComo } = req.method === 'GET'
      ? { action: req.query.action, data: req.query.data ? JSON.parse(req.query.data) : null,
          sesion: req.query.sesion }
      : req.body;

    // Entrar con Google: no requiere sesión previa
    if (action === 'login') {
      if (!process.env.SESION_SECRETO) return res.status(500).json({ error: 'Falta configurar SESION_SECRETO en Vercel' });
      const correo = await verificarGoogle(data?.credential);
      if (!correo) return res.status(403).json({ error: 'Solo se puede entrar con una cuenta @' + DOMINIO });
      const [p] = await sbGet('personas', `correo=eq.${encodeURIComponent(correo)}&select=id,nombre`);
      if (!p && correosDirectora().includes(correo))
        return res.json({ sesion: crearSesion({ directora: true, correo }), nombre: 'Administración' });
      if (!p) return res.status(403).json({ error: `Tu correo ${correo} no está registrado en Equipo. Pídele a Administración que lo agregue.` });
      return res.json({ sesion: crearSesion({ pid: p.id, correo }), nombre: p.nombre });
    }

    // Dirección del dashboard para el botón de los correos (producción o vista previa)
    const urlApp = 'https://' + (req.headers?.['x-forwarded-host'] || req.headers?.host || 'dircom-dashboard.vercel.app');

    const acceso = await resolverAcceso(sesion, verComo);
    if (acceso.sesionInvalida) return res.status(401).json({ error: 'Tu sesión venció: vuelve a entrar con Google', sesionInvalida: true });
    if (acceso.loginRequerido) return res.status(401).json({ error: 'Entra con tu cuenta @' + DOMINIO, loginRequerido: true });
    // Viendo como otra persona no se cambia nada (ni se envían avisos a su nombre)
    if (acceso.viendoComo && action !== 'getAll')
      return res.status(403).json({ error: `Estás viendo como ${acceso.yo.nombre}: es solo lectura. Sal de "Ver como" para hacer cambios.` });

    switch (action) {

      case 'getAll': {
        // Una coordinación solo recibe sus propias tareas
        const filtroTareas = acceso.coord ? `coord_id=eq.${encodeURIComponent(acceso.coord)}&` : '';
        // El coordinador ve en el calendario las tareas con fecha de toda la Dirección (solo lectura)
        const [coords, personas, tareas, opcRows, avisos, calendario, solRows, ignorados] = await Promise.all([
          sbGet('coordinaciones', 'order=created_at'),
          sbGet('personas',       'order=nombre'),
          sbGet('tareas',         filtroTareas + 'order=created_at.desc'),
          sbGet('opciones',       'order=tipo,orden'),
          avisosDe(acceso),
          acceso.rol === 'coordinador'
            ? sbGet('tareas', `coord_id=neq.${encodeURIComponent(acceso.coord)}&fecha=not.is.null&status=neq.archivada&order=fecha`)
            : null,
          // Solicitantes de toda la Dirección (para sugerir al escribir y agrupar en reportes)
          sbGet('tareas', 'select=solicitante&solicitante=not.is.null'),
          acceso.rol === 'directora' ? sbGet('solicitantes_distintos', 'select=clave') : null
        ]);
        const cuenta = {};
        // Se envía tal como está escrito (con espacios de más) para poder unificarlo después
        solRows.forEach(({ solicitante: s }) => { s = String(s ?? ''); if (s.trim()) cuenta[s] = (cuenta[s] || 0) + 1; });
        const solicitantes = Object.entries(cuenta).map(([nombre, n]) => ({ nombre, n }));
        const opciones = {};
        opcRows.forEach(o => {
          if (!opciones[o.tipo]) opciones[o.tipo] = [];
          opciones[o.tipo].push(o.valor);
        });
        personas.forEach(p => { delete p.visto_at; if (acceso.rol !== 'directora') delete p.correo; });
        return res.json({
          rol: acceso.rol, coordinaciones: coords, personas, tareas, opciones,
          calendario: calendario || undefined,
          solicitantes,
          solicitantesIgnorados: ignorados ? ignorados.map(r => r.clave) : undefined,
          puedeVerComo: acceso.puedeVerComo || undefined,
          viendoComo: acceso.viendoComo ? acceso.yo.nombre : undefined,
          yo: acceso.yo ? { nombre: acceso.yo.nombre, correo: acceso.yo.correo } : null,
          coord: acceso.yo ? acceso.coord : undefined,
          avisos,
          // Sin ficha en Equipo, el "visto" se guarda solo en el navegador
          visto: acceso.yo?.id ? acceso.yo.visto : undefined
        });
      }

      case 'addTarea': {
        const id = 't' + Date.now();
        // completed_at y asignado_* los gestiona el servidor
        const { completed_at, asignado_por, asignado_at, diferirCorreo, ...body } = data;
        const motivo = denegar(acceso, action, body);
        if (motivo) return res.status(403).json({ error: motivo });
        const faltan = OBLIGATORIOS_TAREA.filter(c => vacio(body[c]));
        if (faltan.length) return res.status(400).json({ error: errorObligatorios(faltan) });
        const errorCoord = await errorCoordAsignado(body.asignado, body.coord_id);
        if (errorCoord) return res.status(400).json({ error: errorCoord });
        const errorHora = limpiarHoras(body);
        if (errorHora) return res.status(400).json({ error: errorHora });
        if ('invitados' in body) {
          const inv = limpiarInvitados(body.invitados);
          if (inv.error) return res.status(400).json({ error: inv.error });
          body.invitados = inv.lista;
        }
        if ('programa' in body) body.programa = String(body.programa ?? '').trim().slice(0, 100) || null;
        if ('productos' in body) {
          const prod = limpiarProductos(body.productos);
          if (prod.error) return res.status(400).json({ error: prod.error });
          body.productos = prod.lista;
        }
        if (body.status === 'done') body.completed_at = new Date().toISOString();
        Object.assign(body, registroAsignacion(acceso));
        const result = await sbPost('tareas', { id, ...body });
        const correo = await registrarEvento(acceso, 'creada', { id, ...body }, urlApp, diferirCorreo === true);
        return res.json({ ok: true, id, data: result, ...resumenCorreo(correo) });
      }

      case 'updateTarea': {
        const { id, completed_at, asignado_por, asignado_at, diferirCorreo, ...body } = data;
        const diferir = diferirCorreo === true;
        // Campos obligatorios que vienen vacíos: solo se rechaza si la tarea ya tenía valor
        // (las tareas antiguas incompletas se pueden seguir editando)
        const vacios = OBLIGATORIOS_TAREA.filter(c => c in body && vacio(body[c]));
        const campos = [...new Set(['coord_id', 'asignado', 'status', 'titulo', 'fecha', 'solicitante', ...vacios])].join(',');
        const [actual] = await sbGet('tareas', `id=eq.${encodeURIComponent(id)}&select=${campos}`);
        if (!actual) return res.status(404).json({ error: 'La tarea ya no existe' });
        const motivo = denegar(acceso, action, body, actual);
        if (motivo) return res.status(403).json({ error: motivo });
        const quitados = vacios.filter(c => !vacio(actual[c]));
        if (quitados.length) return res.status(400).json({ error: errorObligatorios(quitados) });
        const errorHora = limpiarHoras(body);
        if (errorHora) return res.status(400).json({ error: errorHora });
        if ('invitados' in body) {
          const inv = limpiarInvitados(body.invitados);
          if (inv.error) return res.status(400).json({ error: inv.error });
          body.invitados = inv.lista;
        }
        if ('programa' in body) body.programa = String(body.programa ?? '').trim().slice(0, 100) || null;
        if ('productos' in body) {
          const prod = limpiarProductos(body.productos);
          if (prod.error) return res.status(400).json({ error: prod.error });
          body.productos = prod.lista;
        }
        // Si cambia la coordinación o la persona asignada, queda registrado quién lo hizo
        const cambio =
          ('coord_id' in body && String(body.coord_id ?? '') !== String(actual.coord_id ?? '')) ||
          ('asignado' in body && String(body.asignado ?? '') !== String(actual.asignado ?? ''));
        if (cambio) {
          const errorCoord = await errorCoordAsignado(
            'asignado' in body ? body.asignado : actual.asignado,
            'coord_id' in body ? body.coord_id : actual.coord_id);
          if (errorCoord) return res.status(400).json({ error: errorCoord });
          Object.assign(body, registroAsignacion(acceso));
        }
        await sbPatch('tareas', id, body);
        await syncCompletedAt(id, body.status);
        const tarea = { id, ...actual, ...body };
        const correos = [];
        if (cambio) correos.push(await registrarEvento(acceso, 'asignada', tarea, urlApp, diferir));
        // Cambio de fecha límite (si además se reasignó, basta el aviso de asignación, que trae la fecha)
        else if ('fecha' in body && String(body.fecha ?? '').slice(0, 10) !== String(actual.fecha ?? '').slice(0, 10))
          correos.push(await registrarEvento(acceso, 'fecha', { ...tarea, fecha_anterior: actual.fecha }, urlApp, diferir));
        if (body.status === 'review' && actual.status !== 'review') correos.push(await registrarEvento(acceso, 'revision', tarea, urlApp, diferir));
        return res.json({ ok: true, ...resumenCorreo(correos.join(' · ')) });
      }

      // Marca los avisos como vistos hasta la fecha del más reciente (reloj del servidor)
      case 'marcarVisto': {
        const hasta = new Date(data?.hasta);
        if (isNaN(hasta) || hasta > new Date()) return res.status(400).json({ error: 'Fecha no válida' });
        if (!acceso.yo?.id) return res.json({ ok: true });
        await sbPatch('personas', acceso.yo.id, { visto_at: hasta.toISOString() });
        return res.json({ ok: true });
      }

      case 'deleteTarea': {
        const [actual] = await sbGet('tareas', `id=eq.${encodeURIComponent(data.id)}&select=coord_id,asignado,status`);
        if (!actual) return res.json({ ok: true });
        const motivo = denegar(acceso, action, {}, actual);
        if (motivo) return res.status(403).json({ error: motivo });
        await sbDelete('tareas', data.id);
        return res.json({ ok: true });
      }

      case 'addPersona': {
        const id = 'p' + Date.now();
        const motivo = denegar(acceso, action);
        if (motivo) return res.status(403).json({ error: motivo });
        const p = prepararCorreo(data, acceso);
        if (p.error) return res.status(400).json({ error: p.error });
        const result = await sbPost('personas', { id, ...p.body });
        return res.json({ ok: true, id, data: result });
      }

      case 'updatePersona': {
        const { id, ...resto } = data;
        const [actual] = await sbGet('personas', `id=eq.${encodeURIComponent(id)}&select=coord_id`);
        if (!actual) return res.status(404).json({ error: 'La persona ya no existe' });
        const motivo = denegar(acceso, action, resto, actual);
        if (motivo) return res.status(403).json({ error: motivo });
        const p = prepararCorreo(resto, acceso);
        if (p.error) return res.status(400).json({ error: p.error });
        // Coordinación y rol de coordinador/a definen permisos: solo los cambia la directora
        if (acceso.rol !== 'directora') { delete p.body.coord_id; delete p.body.es_jefe; delete p.body.gestiona_tareas; delete p.body.gestiona_coord; }
        await sbPatch('personas', id, p.body);
        return res.json({ ok: true });
      }

      case 'deletePersona': {
        const motivo = denegar(acceso, action);
        if (motivo) return res.status(403).json({ error: motivo });
        await sbDelete('personas', data.id);
        return res.json({ ok: true });
      }

      case 'addCoordinacion': {
        const motivo = denegar(acceso, action);
        if (motivo) return res.status(403).json({ error: motivo });
        const result = await sbPost('coordinaciones', data);
        return res.json({ ok: true, data: result });
      }

      case 'deleteCoordinacion': {
        const motivo = denegar(acceso, action);
        if (motivo) return res.status(403).json({ error: motivo });
        await sbDelete('coordinaciones', data.id);
        return res.json({ ok: true });
      }

      // Administración: cambia el solicitante de todas las tareas escritas de otra forma
      case 'unificarSolicitante': {
        const motivo = denegar(acceso, action);
        if (motivo) return res.status(403).json({ error: motivo });
        const a = String(data?.a || '').trim();
        const de = [...new Set((Array.isArray(data?.de) ? data.de : []).map(String))].filter(d => d !== a);
        if (!a || !de.length || de.length > 50) return res.status(400).json({ error: 'Datos incompletos para unificar' });
        const lista = de.map(d => '"' + d.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"').join(',');
        const cambiadas = await sbPatchWhere('tareas', `solicitante=in.(${encodeURIComponent(lista)})`, { solicitante: a });
        return res.json({ ok: true, cambiadas: cambiadas.length });
      }

      // Administración: un grupo de nombres parecidos que no son la misma persona (no se vuelve a sugerir)
      case 'ignorarSolicitantes': {
        const motivo = denegar(acceso, action);
        if (motivo) return res.status(403).json({ error: motivo });
        const clave = String(data?.clave || '').trim();
        if (!clave) return res.status(400).json({ error: 'Falta el grupo' });
        await fetch(`${SUPABASE_URL}/rest/v1/solicitantes_distintos`, {
          method: 'POST', headers: { ...headers, Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify({ clave })
        }).then(async r => { if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.message || r.statusText); } });
        return res.json({ ok: true });
      }

      // Administración: un grupo descartado vuelve a sugerirse
      case 'restaurarSolicitantes': {
        const motivo = denegar(acceso, action);
        if (motivo) return res.status(403).json({ error: motivo });
        const clave = String(data?.clave || '').trim();
        if (!clave) return res.status(400).json({ error: 'Falta el grupo' });
        await sbDeleteWhere('solicitantes_distintos', `clave=eq.${encodeURIComponent(clave)}`);
        return res.json({ ok: true });
      }

      case 'addOpcion': {
        const motivo = denegar(acceso, action);
        if (motivo) return res.status(403).json({ error: motivo });
        const result = await sbPost('opciones', data);
        return res.json({ ok: true, data: result });
      }

      // Nuevo orden de una lista de Opciones (arrastrando): orden 1, 2, 3… según la posición
      case 'ordenarOpciones': {
        const motivo = denegar(acceso, action);
        if (motivo) return res.status(403).json({ error: motivo });
        const { tipo, valores } = data || {};
        if (vacio(tipo) || !Array.isArray(valores) || valores.length > 200 || valores.some(v => typeof v !== 'string'))
          return res.status(400).json({ error: 'Orden no válido' });
        await Promise.all(valores.map((valor, i) => sbPatchWhere('opciones',
          `tipo=eq.${encodeURIComponent(tipo)}&valor=eq.${encodeURIComponent(valor)}`, { orden: i + 1 })));
        return res.json({ ok: true });
      }

      case 'deleteOpcion': {
        const motivo = denegar(acceso, action);
        if (motivo) return res.status(403).json({ error: motivo });
        await sbDeleteWhere('opciones',
          `tipo=eq.${encodeURIComponent(data.tipo)}&valor=eq.${encodeURIComponent(data.valor)}`
        );
        return res.json({ ok: true });
      }

      default:
        return res.status(400).json({ error: 'Acción no reconocida: ' + action });
    }

  } catch (err) {
    console.error('API Error:', err);
    return res.status(500).json({ error: err.message });
  }
}
