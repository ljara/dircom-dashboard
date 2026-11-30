// ComunicaciÃ³n con /api/data (Vercel) y normalizaciÃ³n de datos de Supabase

// ── API — llama a Vercel Function (credenciales protegidas en servidor) ──
// v2.0.0 — 2026-09-29
const API_BASE = '/api/data';

async function callAPI(action, data) {
  setSyncing(true);
  try {
    const res = await fetch(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, data, sesion: sesionGuardada(), verComo: verComoGuardado() || undefined })
    });
    const json = await res.json().catch(() => ({}));
    // Sesión vencida o persona quitada de Equipo: se borra y se vuelve a cargar sin ella
    if (json.sesionInvalida) { cerrarSesion(); return new Promise(() => {}); }
    if (json.loginRequerido) throw Object.assign(new Error(json.error), { loginRequerido: true });
    if (!res.ok) throw new Error(json.error || 'HTTP ' + res.status);
    if (json.error) throw new Error(json.error);
    // Solo en modo prueba de correos (CORREO_PRUEBA en Vercel): resultado del envío
    if (json.correo) setTimeout(() => alert('Prueba de correo: ' + json.correo), 300);
    return json;
  } finally { setSyncing(false); }
}

// sb* functions replaced by callAPI

// Normalizar campos de Supabase (snake_case → camelCase que usa el dashboard)
function normalizeTarea(t){
  return {
    id:                 t.id,
    titulo:             t.titulo,
    descripcion:        t.descripcion||'',
    coordId:            t.coord_id,
    asignado:           t.asignado||'',
    solicitante:        t.solicitante||'',
    tipo_requerimiento: t.tipo_requerimiento||'',
    categoria:          t.categoria||'',
    campana:            t.campana||'',
    programa:           t.programa||'',
    productos:          Array.isArray(t.productos) ? t.productos : [],
    invitados:          Array.isArray(t.invitados) ? t.invitados : [],
    status:             t.status||'todo',
    prioridad:          t.prioridad||'media',
    fecha:              t.fecha||'',
    horaInicio:         String(t.hora_inicio||'').slice(0,5),
    horaFin:            String(t.hora_fin||'').slice(0,5),
    link:               t.link||'',
    created:            t.created_at||'',
    completado:         t.completed_at||'',
    asignadoPor:        t.asignado_por||'',
    asignadoAt:         t.asignado_at||''
  };
}

function normalizePersona(p){
  return {
    id:       p.id,
    nombre:   p.nombre,
    rol:      p.rol||'',
    coordId:  p.coord_id,
    esJefe:   p.es_jefe===true||p.es_jefe==='true'?'true':'false',
    gestiona: p.gestiona_tareas===true,   // crea y modifica tareas de todas las coordinaciones
    gestionaCoord: p.gestiona_coord===true,   // crea y modifica tareas de su coordinación
    correo:   p.correo||''   // solo llega a la directora
  };
}

function normalizeCoord(c){
  return { id:c.id, nombre:c.nombre, icon:c.icon||'📁' };
}

function setSyncing(val){
  const dot=document.getElementById('sync-dot');
  const txt=document.getElementById('sync-text');
  if(dot) dot.className='sync-dot'+(val?' syncing':'');
  if(txt) txt.textContent=val?'Guardando…':'Sincronizado';
}

// ── loadData via API segura (v2.0.0) ─────────────────────
async function loadData(){
  try{
    const data = await callAPI('getAll');
    const primeraCarga   = !state.rol;
    state.rol            = data.rol;
    state.yo             = data.yo || null;
    state.avisos         = data.avisos || [];
    state.puedeVerComo   = !!data.puedeVerComo;
    state.viendoComo     = data.viendoComo || null;
    if(!state.viendoComo && verComoGuardado()) verComo(null, false);   // el servidor no lo aceptó
    // visto === undefined: sin ficha en Equipo, se recuerda en este navegador
    state.vistoLocal     = data.visto === undefined;
    if(!state.vistoLocal) state.visto = data.visto;
    else if(primeraCarga) state.visto = null;    // Con Google: la persona ve su coordinación, como con el enlace ?coord= (la primera vez abre Tareas)
    // Quien gestiona tareas ve todas las coordinaciones (sin coordinación fija)
    if(esPersona()){
      if(primeraCarga){
        state.view = 'tareas';
        if(state.rol==='integrante') state.filterPersona = state.yo.nombre;
      }
      state.urlCoord = data.coord || null;
    }
    aplicarPermisos();
    state.coordinaciones = (data.coordinaciones||[]).map(normalizeCoord);
    state.personas       = (data.personas||[]).map(normalizePersona);
    state.tareas         = (data.tareas||[]).map(normalizeTarea);
    state.tareasOtrasCoords = (data.calendario||[]).map(normalizeTarea);   // solo para el calendario del coordinador
    state.opciones       = data.opciones || {};
    state.solicitantes   = data.solicitantes || [];
    state.solicitantesIgnorados = data.solicitantesIgnorados || [];
    state.tareasHeaders  = ['id','titulo','descripcion','coordId','asignado','solicitante','tipo_requerimiento','categoria','campana','programa','status','prioridad','fecha','link','created'];
    state.personasHeaders= ['id','nombre','rol','coordId','esJefe'];
    renderSidebarCoords();
  } catch(e){
    document.getElementById('loading').style.display='none';
    if(e.loginRequerido){ mostrarPantallaLogin(); return; }
    console.error('loadData error:', e);
    // Mostrar el motivo en pantalla en vez de un tablero vacío
    document.getElementById('main-content').innerHTML =
      `<div class="section" style="margin:40px auto;max-width:480px;text-align:center">
        <div class="page-title">No se pudieron cargar los datos</div>
        <div class="page-sub" style="margin-top:8px">${escHtml(e.message)}</div>
      </div>`;
    return;
  }
  document.getElementById('loading').style.display='none';
  render();
}
