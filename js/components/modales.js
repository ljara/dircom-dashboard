// Formularios (tarea, persona, coordinaciÃ³n) y detalle de tarea

// ── Modals ─────────────────────────────────────────────────
// Botones de formato sobre la descripción: marcan el texto seleccionado al estilo WhatsApp
function barraFormatoHTML(){
  return `<div class="barra-formato">
    <button type="button" onmousedown="event.preventDefault()" onclick="marcarDesc('*')" title="Negrita: *texto*"><strong>B</strong></button>
    <button type="button" onmousedown="event.preventDefault()" onclick="marcarDesc('_')" title="Cursiva: _texto_"><em>I</em></button>
    <button type="button" onmousedown="event.preventDefault()" onclick="marcarDesc('-')" title="Lista: una línea por punto">• Lista</button>
    <span class="barra-formato-ayuda">*negrita* · _cursiva_ · línea en blanco = párrafo</span>
  </div>`;
}
function marcarDesc(marca){
  const ta = document.getElementById('f-desc'); if(!ta) return;
  const v = ta.value; let ini = ta.selectionStart, fin = ta.selectionEnd;
  if(marca === '-'){
    // Lista: agrega "- " al inicio de cada línea seleccionada (o de la línea actual)
    ini = v.lastIndexOf('\n', ini - 1) + 1;
    const corte = v.indexOf('\n', fin > ini && v[fin-1] === '\n' ? fin - 1 : fin);
    fin = corte < 0 ? v.length : corte;
    const bloque = v.slice(ini, fin).split('\n').map(l => /^\s*[-•]\s/.test(l) ? l : '- ' + l).join('\n');
    ta.value = v.slice(0, ini) + bloque + v.slice(fin);
    ta.setSelectionRange(ini, ini + bloque.length);
  } else {
    // Negrita / cursiva: sin espacios dentro de las marcas, para que el formato se reconozca
    let sel = v.slice(ini, fin);
    const izq = sel.length - sel.trimStart().length, der = sel.length - sel.trimEnd().length;
    ini += izq; fin -= der; sel = v.slice(ini, fin);
    ta.value = v.slice(0, ini) + marca + sel + marca + v.slice(fin);
    if(sel) ta.setSelectionRange(ini, fin + 2);
    else ta.setSelectionRange(ini + 1, ini + 1);
  }
  ta.focus();
}

// Campaña (macroproceso institucional): opcional, de la lista que administra la directora en Opciones.
// Si la tarea tiene una campaña que ya se quitó de la lista, se mantiene como opción para no perderla.
function campanaSelect(actual, dis){
  const opts = [...(state.opciones.campana || [])];
  if(actual && !opts.includes(actual)) opts.unshift(actual);
  return `<select id="f-campana"${dis}>
    <option value="">Sin campaña</option>
    ${opts.map(o=>`<option value="${escHtml(o)}"${String(actual)===String(o)?' selected':''}>${escHtml(o)}</option>`).join('')}
  </select>`;
}

// Productos (opcional, varios por tarea): desplegable con casillas, de la lista `producto` que administra
// la directora en Opciones. Si la tarea tiene un producto que ya se quitó de la lista, se mantiene marcado.
function productosSelect(actuales, dis){
  actuales = actuales || [];
  if(dis) return `<div style="font-size:13px;padding:8px 0">${actuales.length ? actuales.map(escHtml).join(', ') : '<span style="color:var(--text-faint)">—</span>'}</div>`;
  const opts = [...(state.opciones.producto || [])];
  actuales.forEach(p=>{ if(!opts.includes(p)) opts.unshift(p); });
  if(!opts.length) return `<div style="font-size:12px;color:var(--text-faint);padding:8px 0">Aún no hay productos: Administración los agrega en 🏷 Opciones.</div>`;
  return `<details class="multi-check" id="f-productos">
    <summary>${resumenProductos(actuales)}</summary>
    <div class="mc-lista">
      ${opts.map(o=>`<label class="mc-op"><input type="checkbox" value="${escHtml(o)}"${actuales.includes(o)?' checked':''} onchange="actualizarResumenProductos()"> ${escHtml(o)}</label>`).join('')}
    </div>
  </details>`;
}
function resumenProductos(lista){
  return lista.length ? `<span class="mc-texto">${escHtml(lista.join(', '))}</span>` : '<span class="mc-texto" style="color:var(--text-faint)">Seleccionar productos…</span>';
}
function leerProductos(){
  return [...document.querySelectorAll('#f-productos input:checked')].map(i=>i.value);
}
function actualizarResumenProductos(){
  const s = document.querySelector('#f-productos summary');
  if(s) s.innerHTML = resumenProductos(leerProductos());
}
// El desplegable de productos se cierra al hacer clic fuera de él
document.addEventListener('click', e=>{
  document.querySelectorAll('details.multi-check[open]').forEach(d=>{ if(!d.contains(e.target)) d.open=false; });
});

// Fuera del horario laboral (hora de Chile: de 18:00 a 8:00 y fines de semana) la casilla
// "Enviar correo a las 8:00 del próximo día hábil" aparece marcada
function fueraDeHorario(){
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone:'America/Santiago', weekday:'short', hour:'2-digit', hourCycle:'h23' })
    .formatToParts(new Date()).map(x=>[x.type, x.value]));
  return ['Sat','Sun'].includes(p.weekday) || +p.hour >= 18 || +p.hour < 8;
}

function openModal(type, item){
  const modal=document.getElementById('modal');
  modal.style.display='flex';
  modal.dataset.fijo='1';   // formulario: un clic fuera no lo cierra (se perdería lo escrito); solo ✕ o Cancelar
  const inner=document.getElementById('modal-inner');
  inner.classList.toggle('modal-ancho', type==='tarea');   // el formulario de tarea es más largo: va más ancho
  const isEdit = item !== null;

  if(type==='tarea'){
    const extras = extraFields(state.tareasHeaders, SYSTEM_FIELDS_TAREA);
    // Integrante: solo cambia estado (hasta Revisión), descripción y link; el resto se ve bloqueado
    const limitado = isEdit && !puedeEditarTarea(item);
    const dis = limitado ? ' disabled' : '';
    // Helper: genera select de opciones desde la pestaña opciones
    const opSelect = (fieldKey, currentVal, placeholder) => {
      const opts = state.opciones[fieldKey] || [];
      if(!opts.length) return `<input id="f-${fieldKey}"${dis} oninput="toggleInvitados()" value="${isEdit?escHtml(String(item[fieldKey]||'')):''}" placeholder="${placeholder}">`;
      return `<select id="f-${fieldKey}"${dis} onchange="toggleInvitados()">
        <option value="">${placeholder}</option>
        ${opts.map(o=>`<option value="${escHtml(o)}"${isEdit&&String(item[fieldKey])===String(o)?' selected':''}>${escHtml(o)}</option>`).join('')}
      </select>`;
    };
    inner.innerHTML=`
      <div class="modal-header">
        <h2>${isEdit?'Editar tarea':'Nueva tarea'}</h2>
        <button class="btn btn-ghost btn-sm" onclick="closeModal()">✕</button>
      </div>
      <div class="modal-body">
        ${limitado?`<div class="aviso-limitado">Puedes cambiar el estado (hasta Revisión), la descripción y el link. Para lo demás, habla con tu coordinador/a.</div>`:''}
        <div class="form-group"><label>Título *</label><input id="f-titulo"${dis} value="${isEdit?escHtml(item.titulo||''):''}" placeholder="Nombre de la tarea"></div>
        <div class="form-group"><label>Descripción</label>${barraFormatoHTML()}<textarea id="f-desc" rows="5">${isEdit?escHtml(item.descripcion||''):''}</textarea></div>
        <div class="form-group"><label>Asignado a *</label>
          <select id="f-asig"${dis} onchange="coordDeAsignado(true)"><option value="">Seleccionar persona…</option>${personasAsignables(isEdit?item:null).map(p=>`<option value="${p.nombre}"${isEdit&&item.asignado===p.nombre?' selected':''}>${p.nombre}</option>`).join('')}</select>
        </div>
        <div class="form-group"><label>Coordinación *</label>
          <select id="f-coord"${dis} onchange="coordDeAsignado(false)">${coordsFormTarea(isEdit?item:null).map(c=>{const m=getCoordMeta(c.id);return`<option value="${c.id}"${isEdit&&String(item.coordId)===String(c.id)?' selected':(!isEdit&&String(state.filterCoord||state.urlCoord)===String(c.id)?' selected':'')}>${m.icon} ${m.name}</option>`;}).join('')}</select>
          <div style="font-size:11px;color:var(--text-faint);margin-top:4px">Se completa con la coordinación de la persona asignada.</div>
        </div>
        <div class="form-group"><label>Solicitante *</label>${campoSolicitanteHTML(isEdit?item.solicitante:'', dis)}</div>
        <div class="form-group"><label>Tipo de requerimiento *</label>${opSelect('tipo_requerimiento', isEdit?item.tipo_requerimiento:'', 'Seleccionar tipo…')}</div>
        <div class="form-group"><label>Categoría *</label>${opSelect('categoria', isEdit?item.categoria:'', 'Seleccionar categoría…')}</div>
        <div class="form-group"><label>Campaña</label>${campanaSelect(isEdit?item.campana:'', dis)}</div>
        <div class="form-group"><label>Productos</label>${productosSelect(isEdit?item.productos:[], dis)}</div>
        <div class="form-group"><label>Prioridad *</label>
          <select id="f-prior"${dis}>
            <option value="baja"${isEdit&&item.prioridad==='baja'?' selected':''}>Baja</option>
            <option value="media"${!isEdit||item.prioridad==='media'?' selected':''}>Media</option>
            <option value="alta"${isEdit&&item.prioridad==='alta'?' selected':''}>Alta</option>
          </select>
        </div>
        <div class="form-group"><label>Estado *</label>
          <select id="f-status">
            ${(isEdit?estadosPermitidos(item):['todo','progress','review','done']).map(s=>`<option value="${s}"${isEdit&&item.status===s?' selected':(!isEdit&&s==='todo'?' selected':'')}>${statusLabel(s)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <div class="fila-fecha-hora">
            <div><label>Fecha límite *</label><input type="date" id="f-fecha"${dis} required value="${isEdit?(item.fecha||''):''}"></div>
            <div><label>Hora (opcional)</label>
              <div style="display:flex;align-items:center;gap:8px">
                <input type="time" id="f-hora-ini"${dis} value="${isEdit?(item.horaInicio||''):''}" aria-label="Hora de inicio" style="flex:1">
                <span style="color:var(--text-muted);font-size:13px">a</span>
                <input type="time" id="f-hora-fin"${dis} value="${isEdit?(item.horaFin||''):''}" aria-label="Hora de término (opcional)" style="flex:1">
              </div>
            </div>
          </div>
          <div style="font-size:11px;color:var(--text-faint);margin-top:4px">Hora: por ejemplo, a qué hora sale y vuelve a la oficina. La hora de término también es opcional.</div>
        </div>
        <div class="form-group"><label>Link</label><input id="f-link" type="url" value="${isEdit?escHtml(item.link||''):''}" placeholder="https://"></div>
        ${seccionInvitadosHTML(isEdit?item:null, dis)}
        ${extras.length?`<div style="font-size:11px;color:var(--text-faint);margin-bottom:8px;margin-top:4px;text-transform:uppercase;letter-spacing:.05em">Campos adicionales</div>`:''}
        ${extras.map(f=>`<div class="form-group field-extra"><label>${f}</label><input id="f-extra-${f}"${dis} value="${isEdit?escHtml(String(item[f]||'')):''}" placeholder="${f}"></div>`).join('')}
      </div>
      <div class="modal-footer">
        <label class="diferir-correo" title="El aviso 🔔 del dashboard sale igual al momento; solo el correo espera. Viernes en la noche y fin de semana: el lunes a las 8:00.">
          <input type="checkbox" id="f-diferir"${fueraDeHorario()?' checked':''}> Enviar correo a las 8:00 del próximo día hábil
        </label>
        <button class="btn" onclick="closeModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="submitTarea(${isEdit?`'${item.id}'`:'null'})">${isEdit?'Guardar cambios':'Agregar tarea'}</button>
      </div>`;
    coordDeAsignado(false);

  } else if(type==='persona'){
    const extras = extraFields(state.personasHeaders, SYSTEM_FIELDS_PERSONA);
    inner.innerHTML=`
      <div class="modal-header">
        <h2>${isEdit?'Editar persona':'Agregar persona'}</h2>
        <button class="btn btn-ghost btn-sm" onclick="closeModal()">✕</button>
      </div>
      <div class="modal-body">
        <div class="form-group"><label>Nombre completo *</label><input id="p-nombre" value="${isEdit?escHtml(item.nombre||''):''}" placeholder="Nombre Apellido"></div>
        <div class="form-group"><label>Cargo / Rol</label><input id="p-rol" value="${isEdit?escHtml(item.rol||''):''}" placeholder="Ej: Diseñador/a, Periodista…"></div>
        <div class="form-group"><label>Coordinación *</label>
          <select id="p-coord"${esDirector()?'':' disabled'}>${state.coordinaciones.map(c=>{const m=getCoordMeta(c.id);return`<option value="${c.id}"${isEdit&&String(item.coordId)===String(c.id)?' selected':''}>${m.icon} ${m.name}</option>`;}).join('')}</select>
        </div>
        ${esDirector()?`<div class="form-group"><label>Correo @ufrontera.cl</label><input id="p-correo" type="email" value="${isEdit?escHtml(item.correo||''):''}" placeholder="nombre.apellido@ufrontera.cl"></div>`:''}
        <div class="form-group"><label>Permisos</label>
          <select id="p-permisos"${esDirector()?'':' disabled'}>
            ${[['integrante','Integrante — actualiza sus tareas'],
               ['gestiona','Gestiona tareas — crea y modifica tareas de todas las coordinaciones'],
               ['gestionaCoord','Gestiona tareas de su coordinación — crea y modifica tareas de su coordinación'],
               ['coordinador','Coordinador/a — todo en su coordinación']]
              .map(([v,l])=>`<option value="${v}"${permisoPersona(isEdit?item:null)===v?' selected':''}>${l}</option>`).join('')}
          </select>
        </div>
        ${extras.length?`<div style="font-size:11px;color:var(--text-faint);margin-bottom:8px;text-transform:uppercase;letter-spacing:.05em">Campos adicionales del Sheet</div>`:''}
        ${extras.map(f=>`<div class="form-group field-extra"><label>${f}</label><input id="p-extra-${f}" value="${isEdit?escHtml(String(item[f]||'')):''}" placeholder="${f}"></div>`).join('')}
      </div>
      <div class="modal-footer">
        <button class="btn" onclick="closeModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="submitPersona(${isEdit?`'${item.id}'`:'null'})">${isEdit?'Guardar cambios':'Agregar'}</button>
      </div>`;

  } else if(type==='coordinacion'){
    inner.innerHTML=`
      <div class="modal-header"><h2>Nueva coordinación</h2><button class="btn btn-ghost btn-sm" onclick="closeModal()">✕</button></div>
      <div class="modal-body">
        <div class="form-group"><label>ID único *</label><input id="c-id" placeholder="Ej: radio, prensa, digital (sin espacios)"></div>
        <div class="form-group"><label>Nombre *</label><input id="c-nombre" placeholder="Ej: UFRO Radio"></div>
        <div class="form-group"><label>Ícono (emoji)</label><input id="c-icon" placeholder="📻" maxlength="4"></div>
      </div>
      <div class="modal-footer">
        <button class="btn" onclick="closeModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="submitCoord()">Agregar coordinación</button>
      </div>`;
  }
}

function closeModal(){
  const modal=document.getElementById('modal');
  modal.style.display='none';
  delete modal.dataset.fijo;
  document.getElementById('modal-inner').classList.remove('modal-ancho');
}

// Permiso de una persona en el formulario: 'integrante' | 'gestiona' | 'gestionaCoord' | 'coordinador'
function permisoPersona(p){
  if(!p) return 'integrante';
  if(p.gestiona) return 'gestiona';
  if(p.esJefe==='true'||p.esJefe===true) return 'coordinador';
  return p.gestionaCoord ? 'gestionaCoord' : 'integrante';
}

// Coordinaciones que se pueden elegir en una tarea: el coordinador/a (y quien gestiona su coordinación) solo la suya
function coordsFormTarea(item){
  if(!gestionaSuCoord()) return state.coordinaciones;
  return state.coordinaciones.filter(c=>String(c.id)===String(state.urlCoord) || (item && String(c.id)===String(item.coordId)));
}

// Personas que se pueden asignar: el coordinador/a (y quien gestiona su coordinación) solo a su equipo.
// Se mantiene la persona actual de una tarea antigua, aunque sea de otra coordinación
function personasAsignables(item){
  if(!gestionaSuCoord()) return state.personas;
  return state.personas.filter(p=>String(p.coordId)===String(state.urlCoord) || (item && p.nombre===item.asignado));
}

// La coordinación de la tarea es la de la persona asignada y queda bloqueada mientras coincidan.
// Si no coinciden (tarea antigua) o la persona no tiene coordinación, se puede elegir a mano
function coordDeAsignado(autocompletar){
  const asig=document.getElementById('f-asig'), coord=document.getElementById('f-coord');
  if(!asig || !coord || asig.disabled) return;
  const persona=state.personas.find(p=>p.nombre===asig.value);
  const suya=persona?.coordId ? String(persona.coordId) : '';
  if(autocompletar && suya && [...coord.options].some(o=>o.value===suya)) coord.value=suya;
  coord.disabled = !!suya && coord.value===suya;
}

// ── Vista detallada de tarea ───────────────────────────────
function viewTask(t){
  const m = getCoordMeta(t.coordId);
  const extras = extraFields(state.tareasHeaders, SYSTEM_FIELDS_TAREA);

  const statusColors = {
    todo:     {bg:'var(--gray-light)',    color:'#444'},
    progress: {bg:'rgba(55,138,221,.13)',color:'#0C447C'},
    review:   {bg:'var(--amber-light)',   color:'#633806'},
    done:     {bg:'var(--green-light)',   color:'#27500A'}
  };
  const sc = statusColors[t.status] || statusColors.todo;

  const formatDate = (d) => {
    if(!d) return '<span style="color:var(--text-faint)">—</span>';
    try{ return new Date(d).toLocaleDateString('es-CL',{day:'2-digit',month:'long',year:'numeric'}); }
    catch(e){ return escHtml(String(d)); }
  };

  const field = (label, value) => `
    <div class="detail-field">
      <div class="d-label">${label}</div>
      <div class="d-value">${value}</div>
    </div>`;

  const extrasHTML = extras
    .filter(f => t[f] !== undefined && String(t[f]).trim() !== '')
    .map(f => field(f, escHtml(String(t[f]))))
    .join('');

  document.getElementById('modal').style.display='flex';
  document.getElementById('modal-inner').classList.add('modal-ancho');   // mismo ancho que el formulario de tarea
  document.getElementById('modal-inner').innerHTML = `
    <div class="modal-header">
      <h2>Detalle de tarea</h2>
      <button class="btn btn-ghost btn-sm" onclick="closeModal()">✕</button>
    </div>
    <div class="modal-body">
      <div class="task-detail-header">
        <div class="task-detail-icon" style="background:${m.bg}">${m.icon}</div>
        <div>
          <div class="task-detail-title">${escHtml(t.titulo||'Sin título')}</div>
          <div class="task-detail-coord">${m.name}</div>
        </div>
      </div>
      <div class="detail-grid">
        ${field('Estado', `<span style="display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:4px;background:${sc.bg};color:${sc.color};font-size:12px;font-weight:500"><span style="width:7px;height:7px;border-radius:50%;background:${sc.color};display:inline-block"></span>${statusLabel(t.status)}</span>`)}
        ${field('Prioridad', `<span class="badge badge-${t.prioridad}">${priorLabel(t.prioridad)}</span>`)}
        ${field('Solicitante', t.solicitante ? escHtml(String(t.solicitante)) : '<span style="color:var(--text-faint)">—</span>')}
        ${field('Tipo de requerimiento', t.tipo_requerimiento ? escHtml(String(t.tipo_requerimiento)) : '<span style="color:var(--text-faint)">—</span>')}
        ${field('Categoría', t.categoria ? escHtml(String(t.categoria)) : '<span style="color:var(--text-faint)">—</span>')}
        ${field('Campaña', t.campana ? `<span class="badge badge-campana">📣 ${escHtml(String(t.campana))}</span>` : '<span style="color:var(--text-faint)">—</span>')}
        ${field('Productos', (t.productos||[]).length ? t.productos.map(p=>`<span class="badge badge-producto">${escHtml(p)}</span>`).join(' ') : '<span style="color:var(--text-faint)">—</span>')}
        ${field('Fecha de creación', formatDate(t.created))}
        ${field('Fecha límite', t.fecha ? `📅 ${formatFecha(t.fecha)}${horaTexto(t)?` · 🕙 ${horaTexto(t)}`:''}` : '<span style="color:var(--text-faint)">Sin fecha</span>')}
        ${t.status==='done' ? field('Fecha de término', t.completado ? formatDate(t.completado) : '<span style="color:var(--text-faint)">No registrada</span>') : ''}
        ${field('Asignado a', t.asignado
          ? `<span style="display:flex;align-items:center;gap:6px"><span style="width:22px;height:22px;border-radius:50%;background:${avatarColor(t.asignado)}22;color:${avatarColor(t.asignado)};display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:600">${getInitials(t.asignado)}</span>${escHtml(t.asignado)}</span>`
          : '<span style="color:var(--text-faint)">Sin asignar</span>')}
      </div>
      ${t.descripcion ? `<div class="detail-desc"><div class="d-label">Descripción</div><div class="d-value texto-formato">${formatoTexto(t.descripcion)}</div></div>` : ''}
      ${detalleInvitadosHTML(t)}
      ${t.link ? `<div class="detail-desc"><div class="d-label">Link</div><div class="d-value"><a href="${escHtml(String(t.link))}" target="_blank" rel="noopener" style="color:var(--blue);text-decoration:underline;word-break:break-all">${escHtml(String(t.link))}</a></div></div>` : ''}
      ${extrasHTML ? `<div class="detail-grid" style="margin-top:10px">${extrasHTML}</div>` : ''}
    </div>
    <div class="modal-footer">
      <button class="btn" onclick="closeModal()">Cerrar</button>
      ${puedeAvanzarTarea(t)?`<button class="btn btn-edit" onclick='closeModal();openModal("tarea",${jsonAttr(t)})'>✏ Editar tarea</button>`:''}
    </div>`;
}
