// Vista: Opciones de las listas desplegables

// ── Opciones ───────────────────────────────────────────────
function renderOpcionesView(){
  // Orden fijo (siempre aparecen, aunque todavía no tengan opciones); otras listas, al final
  const ORDEN = ['campana','categoria','tipo_requerimiento','producto','programa','tipo_contenido'];
  const tipos = [...ORDEN, ...Object.keys(state.opciones).filter(t=>!ORDEN.includes(t))];

  const tipoLabel = t => t==='tipo_requerimiento'?'Tipo de requerimiento':
                         t==='categoria'?'Categoría':
                         t==='campana'?'Campaña':
                         t==='producto'?'Producto':
                         t==='programa'?'Programa (UFROmedios)':
                         t==='tipo_contenido'?'Tipo de contenido (UFROmedios)':t;

  return `
    <div class="topbar">
      <div><div class="page-title">🏷 Opciones</div>
      <div class="page-sub">Listas desplegables disponibles al crear tareas</div></div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px">
      ${tipos.map(tipo=>{
        const valores = state.opciones[tipo]||[];
        return `<div class="section">
          <div class="section-header">
            <div class="section-title">📋 ${tipoLabel(tipo)}</div>
            <span style="font-size:12px;color:var(--text-muted)">${valores.length} opciones</span>
          </div>
          ${tipo==='campana'?`<div style="padding:8px 14px 0;font-size:12px;color:var(--text-muted)">Macroprocesos institucionales (ej. Admisión 2027). Es opcional en cada tarea. Si quitas una, las tareas que la tienen la conservan.</div>`:''}
          ${tipo==='producto'?`<div style="padding:8px 14px 0;font-size:12px;color:var(--text-muted)">Lo que se entrega en cada tarea (ej. nota de prensa, video, gráfica). Es opcional y se pueden elegir varios. Si quitas uno, las tareas que lo tienen lo conservan.</div>`:''}
          ${tipo==='programa'?`<div style="padding:8px 14px 0;font-size:12px;color:var(--text-muted)">Programas de UFROmedios. Se elige en cada capítulo (tareas de tipo Producción Programa). Si quitas uno, los capítulos que lo tienen lo conservan.</div>`:''}
          ${tipo==='tipo_contenido'?`<div style="padding:8px 14px 0;font-size:12px;color:var(--text-muted)">Tema de cada invitado de un capítulo (ej. Salud, Deportes). Si quitas uno, los invitados que lo tienen lo conservan.</div>`:''}
          ${esDirector()&&valores.length>1?`<div style="padding:8px 14px 0;font-size:11px;color:var(--text-faint)">Arrastra ⠿ para cambiar el orden en que aparecen al crear tareas.</div>`:''}
          <div style="padding:8px 0" data-tipo="${tipo}">
            ${valores.length===0
              ? `<div class="empty" style="padding:16px"><p>Sin opciones aún</p></div>`
              : valores.map((v,i)=>`
                <div class="op-fila" data-valor="${escHtml(v)}" style="display:flex;align-items:center;gap:10px;padding:8px 14px;border-bottom:1px solid var(--border)">
                  ${esDirector()&&valores.length>1?`<span class="op-arrastre" title="Arrastrar para ordenar" onpointerdown="iniciarArrastreOpcion(event)">⠿</span>`:''}
                  <span class="op-num" style="width:20px;height:20px;border-radius:50%;background:var(--primary-light);color:var(--primary-dark);font-size:10px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0">${i+1}</span>
                  <span style="flex:1;font-size:13px">${v}</span>
                  ${esDirector()?`<button class="btn btn-sm btn-danger" onclick="deleteOpcion('${tipo}','${v.replace(/'/g,"\\'")}')">✕</button>`:''}
                </div>`).join('')}
          </div>
          ${esDirector()?`<div style="padding:10px 14px;border-top:1px solid var(--border);display:flex;gap:8px">
            <input id="nueva-opcion-${tipo}" placeholder="Nueva opción…"
              style="flex:1;padding:7px 10px;border:1px solid var(--border-md);border-radius:var(--radius-sm);font-size:13px;font-family:inherit"
              onkeydown="if(event.key==='Enter')agregarOpcion('${tipo}')">
            <button class="btn btn-primary btn-sm" onclick="agregarOpcion('${tipo}')">＋ Agregar</button>
          </div>`:''}
        </div>`;
      }).join('')}
    </div>
    ${esDirector()?unificarSolicitantesHTML():''}`;
}

// ── Ordenar arrastrando (mouse y pantalla táctil) ──────────
// Se mueve la fila mientras se arrastra y, al soltar, se guarda el nuevo orden de toda la lista.
function iniciarArrastreOpcion(e){
  const fila = e.target.closest('.op-fila');
  const lista = fila?.parentElement;
  if(!fila || !lista) return;
  e.preventDefault();
  const ordenInicial = filasOrden(lista).join('\n');
  fila.classList.add('op-arrastrando');
  const mover = ev=>{
    const otra = [...lista.querySelectorAll('.op-fila')].find(f=>{
      if(f===fila) return false;
      const r = f.getBoundingClientRect();
      return ev.clientY > r.top && ev.clientY < r.bottom;
    });
    if(!otra) return;
    const r = otra.getBoundingClientRect();
    lista.insertBefore(fila, ev.clientY < r.top + r.height/2 ? otra : otra.nextSibling);
    lista.querySelectorAll('.op-num').forEach((n,i)=>{ n.textContent = i+1; });
  };
  const soltar = ()=>{
    document.removeEventListener('pointermove', mover);
    document.removeEventListener('pointerup', soltar);
    document.removeEventListener('pointercancel', soltar);
    fila.classList.remove('op-arrastrando');
    const valores = filasOrden(lista);
    if(valores.join('\n') !== ordenInicial) guardarOrdenOpciones(lista.dataset.tipo, valores);
  };
  document.addEventListener('pointermove', mover);
  document.addEventListener('pointerup', soltar);
  document.addEventListener('pointercancel', soltar);
}
function filasOrden(lista){ return [...lista.querySelectorAll('.op-fila')].map(f=>f.dataset.valor); }

async function guardarOrdenOpciones(tipo, valores){
  const anterior = state.opciones[tipo];
  state.opciones[tipo] = valores;
  setSyncing(true);
  try{
    await callAPI('ordenarOpciones', {tipo, valores});
    showToast('Orden guardado ✓');
  } catch(e){
    state.opciones[tipo] = anterior;
    render();
    showToast('Error al guardar el orden: '+e.message);
  }
  finally{ setSyncing(false); }
}

async function agregarOpcion(tipo){
  const input = document.getElementById(`nueva-opcion-${tipo}`);
  const valor = input.value.trim();
  if(!valor){ showToast('Escribe un valor primero'); return; }
  if((state.opciones[tipo]||[]).includes(valor)){ showToast('Esa opción ya existe'); return; }

  const orden = (state.opciones[tipo]||[]).length + 1;
  setSyncing(true);
  try{
    await callAPI('addOpcion', {tipo, valor, orden});
    if(!state.opciones[tipo]) state.opciones[tipo]=[];
    state.opciones[tipo].push(valor);
    input.value='';
    render();
    showToast('Opción agregada ✓');
  } catch(e){ showToast('Error: '+e.message); }
  finally{ setSyncing(false); }
}

async function deleteOpcion(tipo, valor){
  const nombres={tipo_requerimiento:'Tipo de requerimiento', categoria:'Categoría', campana:'Campaña', producto:'Producto', programa:'Programa', tipo_contenido:'Tipo de contenido'};
  if(!confirm(`¿Eliminar "${valor}" de ${nombres[tipo]||tipo}?`)) return;
  setSyncing(true);
  try{
    // Borrar por tipo+valor en Supabase
    await callAPI('deleteOpcion', {tipo, valor});
    state.opciones[tipo] = (state.opciones[tipo]||[]).filter(v=>v!==valor);
    render();
    showToast('Opción eliminada');
  } catch(e){ showToast('Error: '+e.message); }
  finally{ setSyncing(false); }
}
