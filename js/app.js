import { api } from './api.js';
import { toast, loadingHtml, emptyStateHtml, esc, safeRun } from './ui.js';
import { generateRadarSVG, generateEvolucionSVG, generateComparativoSVG } from './charts.js';
import { descargarInforme } from './xlsx-export.js';

const root = document.getElementById('view-root');
const nav = document.getElementById('app-nav');

const TIPO_LABEL = { planta: 'Planta', panol: 'Pañol', oficina: 'Oficina' };
const AUDIT_ESTADO_LABEL = { en_progreso: 'En progreso', cerrada: 'Cerrada' };
const SCORES = [0, 1, 3, 5];

let catalogosCache = null;
async function getCatalogos() {
  if (!catalogosCache) catalogosCache = await api.catalogos();
  return catalogosCache;
}

function hoyISO() {
  return new Date().toISOString().slice(0, 10);
}

// Arma las <option> de Sector para una UET puntual: primero los sectores que
// cuelgan directo de la UET, después uno o más <optgroup> por cada grupo
// intermedio (ej. "Soldadura" dentro de UET 4, "Pintura"/"Prensa" dentro de
// UET 5) — así una UET grande no se ve como una lista plana de 7 sectores
// sin ningún criterio.
function renderSectorOptionsHtml(sectoresDeUet, gruposDeUet, selectedId) {
  const directos = sectoresDeUet.filter((s) => !s.grupo_id).sort((a, b) => a.orden - b.orden);
  const opt = (s) => `<option value="${s.id}" ${s.id === selectedId ? 'selected' : ''}>${esc(s.nombre)}</option>`;
  let html = directos.map(opt).join('');
  const grupos = [...gruposDeUet].sort((a, b) => a.orden - b.orden);
  for (const g of grupos) {
    const sectoresGrupo = sectoresDeUet.filter((s) => s.grupo_id === g.id).sort((a, b) => a.orden - b.orden);
    if (!sectoresGrupo.length) continue;
    html += `<optgroup label="${esc(g.nombre)}">${sectoresGrupo.map(opt).join('')}</optgroup>`;
  }
  return html;
}

function setNav(crumbs) {
  nav.innerHTML = crumbs.map((c, i) => {
    const isLast = i === crumbs.length - 1;
    if (isLast) return `<span class="crumb current">${esc(c.label)}</span>`;
    return `<a href="#${c.href}">${esc(c.label)}</a><span class="sep">/</span>`;
  }).join('');
}

// Filtros de "mismo sector" para buscar acciones pendientes de auditorías
// anteriores — misma combinación planta+sector (Planta) o área+sector
// (Pañol/Oficina) que la auditoría dada.
function filtrosSector(audit) {
  return audit.audit_type === 'planta'
    ? { audit_type: 'planta', planta_id: audit.planta_id, uet_sector_id: audit.uet_sector_id }
    : { audit_type: audit.audit_type, area_id: audit.area_id, sector_id: audit.sector_id };
}

async function accionesPendientesDelSector(audit) {
  const filtros = filtrosSector(audit);
  if (audit.audit_type === 'planta' && !filtros.uet_sector_id) return [];
  if (audit.audit_type !== 'planta' && !filtros.sector_id) return [];
  return api.listarPlanAccion({ ...filtros, pendientes: '1', exclude_audit_id: audit.id });
}

function resolveNombres(audit, catalogos) {
  const planta = catalogos.plantas.find((p) => p.id === audit.planta_id);
  const uet = planta && planta.uets.find((u) => u.id === audit.uet_id);
  const uetSector = planta && planta.uet_sectores.find((s) => s.id === audit.uet_sector_id);
  const area = catalogos.areas.find((a) => a.id === audit.area_id);
  const sector = area && area.sectores.find((s) => s.id === audit.sector_id);
  return {
    ...audit,
    planta_nombre: planta ? planta.nombre : '',
    uet_nombre: uet ? uet.nombre : '',
    uet_sector_nombre: uetSector ? uetSector.nombre : '',
    area_nombre: area ? area.nombre : '',
    sector_nombre: sector ? sector.nombre : '',
  };
}

// ===========================================================================
// Router
// ===========================================================================
async function router() {
  const raw = window.location.hash.slice(1) || '/';
  const [hashPath, hashQuery] = raw.split('?');
  const parts = (hashPath || '/').split('/').filter(Boolean);
  const routeParams = new URLSearchParams(hashQuery || '');

  try {
    if (parts.length === 0) return viewInicio();
    if (parts[0] === 'auditorias') return viewSeleccion();
    if (parts[0] === 'dashboard') return viewDashboard();
    if (parts[0] === 'competencia') return viewCompetencia(routeParams);
    if (parts[0] === 'layouts') return viewLayouts(routeParams);
    if (parts[0] === 'historial') return viewHistorial(routeParams);
    if (parts[0] === 'plan-accion') return viewPlanAccion(routeParams);
    if (parts[0] === 'auditoria' && parts[2] === 'revision') return viewRevision(parts[1]);
    if (parts[0] === 'auditoria' && parts[2] === 'formulario') return viewFormulario(parts[1]);
    if (parts[0] === 'auditoria' && parts[2] === 'evaluacion') return viewEvaluacion(parts[1]);
    if (parts[0] === 'auditoria' && parts[2] === 'informe') return viewInforme(parts[1]);
    return viewInicio();
  } catch (err) {
    console.error(err);
    root.innerHTML = emptyStateHtml('⚠️', 'No se pudo cargar', esc(err.message));
  }
}
window.addEventListener('hashchange', router);

// ===========================================================================
// Screen 0 · Inicio (portada) — pantalla "/", antes de entrar a Selección.
// Hero de bienvenida con el logo del SPE + el de la metodología 5S y
// accesos directos a las pantallas más usadas. Sólo navegación, no trae
// datos del API.
// ===========================================================================
async function viewInicio() {
  setNav([{ label: 'Auditorías 5S', href: '/' }]);
  root.innerHTML = `
    <div class="home-hero">
      <div class="home-hero-grid-bg"></div>
      <div class="home-hero-inner">
        <div class="home-hero-main">
          <div class="home-hero-top">
            <img class="s5-logo" src="assets/logo_5s_metodologia.png" alt="Metodología de las 5S">
            <div class="home-hero-eyebrow">Clasificar · Ordenar · Limpieza · Estandarizar · Disciplina</div>
          </div>
          <h1 class="home-hero-title">
            <span class="line-1">Auditorías</span>
            <span class="line-2">5S<span class="dot">.</span></span>
          </h1>
          <p class="home-hero-sub">Gestión visual del Sistema de Producción Escorial: se audita, se puntúa y se corrige sector por sector, en planta y en pañol/oficinas.</p>

          <div class="home-quicknav">
            <a class="home-nav-btn is-primary" href="#/auditorias"><span class="ic">📝</span> Nueva auditoría</a>
            <a class="home-nav-btn" href="#/dashboard"><span class="ic">📊</span> Dashboard</a>
            <a class="home-nav-btn" href="#/layouts"><span class="ic">🗺</span> Layout</a>
            <a class="home-nav-btn" href="#/plan-accion"><span class="ic">📋</span> Plan de Acción</a>
          </div>

          <div class="home-stats">
            <div class="stat"><div class="stat-num">2</div><div class="stat-label">Plantas industriales</div></div>
            <div class="stat"><div class="stat-num">44</div><div class="stat-label">Sectores auditados</div></div>
            <div class="stat"><div class="stat-num">99</div><div class="stat-label">Auditorías registradas</div></div>
          </div>
        </div>

        <div class="home-hero-visual">
          <div class="home-carousel" id="home-carousel">
            <div class="home-carousel-slide is-active" data-idx="0">
              <img src="assets/layout_suipacha.png" alt="Layout — Planta Suipacha">
              <span class="home-carousel-caption">Planta Suipacha</span>
            </div>
            <div class="home-carousel-slide" data-idx="1">
              <img src="assets/layout_25demayo.png" alt="Layout — Planta 25 de Mayo">
              <span class="home-carousel-caption">Planta 25 de Mayo</span>
            </div>
            <button type="button" class="home-carousel-arrow prev" id="hc-prev" aria-label="Planta anterior">&#8249;</button>
            <button type="button" class="home-carousel-arrow next" id="hc-next" aria-label="Planta siguiente">&#8250;</button>
            <div class="home-carousel-dots">
              <button type="button" class="dot is-active" data-idx="0" aria-label="Ver Planta Suipacha"></button>
              <button type="button" class="dot" data-idx="1" aria-label="Ver Planta 25 de Mayo"></button>
            </div>
          </div>
        </div>
      </div>

      <div class="home-hero-ticker">
        <span class="t">Planta Suipacha</span><span class="sep">·</span>
        <span class="t">Planta 25 de Mayo</span><span class="sep">·</span>
        <span class="t">Pañol</span><span class="sep">·</span>
        <span class="t">Oficinas</span><span class="sep">·</span>
        <span class="t">UET 1&ndash;5</span>
      </div>
    </div>
  `;

  // --- Carrusel de layouts (Suipacha / 25 de Mayo) ---
  const hcSlides = Array.from(document.querySelectorAll('#home-carousel .home-carousel-slide'));
  const hcDots = Array.from(document.querySelectorAll('#home-carousel .dot'));
  let hcIndex = 0;
  let hcTimer = null;

  function hcShow(i) {
    hcIndex = (i + hcSlides.length) % hcSlides.length;
    hcSlides.forEach((s, idx) => s.classList.toggle('is-active', idx === hcIndex));
    hcDots.forEach((d, idx) => d.classList.toggle('is-active', idx === hcIndex));
  }
  function hcRestartAuto() {
    if (hcTimer) clearInterval(hcTimer);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    hcTimer = setInterval(() => hcShow(hcIndex + 1), 6000);
  }
  document.getElementById('hc-prev').addEventListener('click', () => { hcShow(hcIndex - 1); hcRestartAuto(); });
  document.getElementById('hc-next').addEventListener('click', () => { hcShow(hcIndex + 1); hcRestartAuto(); });
  hcDots.forEach((d) => d.addEventListener('click', () => { hcShow(Number(d.dataset.idx)); hcRestartAuto(); }));
  hcRestartAuto();
}

// ===========================================================================
// Screen 1 · Selección de auditoría
// ===========================================================================
async function viewSeleccion() {
  setNav([{ label: 'Auditorías 5S', href: '/' }, { label: 'Nuevo registro', href: '/auditorias' }]);
  root.innerHTML = loadingHtml();

  const [catalogos, recientes] = await Promise.all([getCatalogos(), api.listarAuditorias({ limit: '10' })]);

  const state = {
    tipo: 'planta', areaId: null, sectorId: null, plantaId: null, uetId: null, uetSectorId: null,
    // Modalidad: 'normal' | 'competencia' | 'diagnostico'.
    // Competencia anual: mismo puntaje/rúbrica, pero el encabezado de
    // ubicación se completa a mano (incluye subsectores fuera del catálogo).
    // Diagnóstico: auditoría de práctica (para entrenarse en cómo auditar) —
    // usa el catálogo real igual que una normal, pero no cuenta para el
    // promedio del Dashboard ni de Layouts 5S.
    modalidad: 'normal', compPlanta: '', compUet: '', compSector: '', compSubsector: '',
  };
  const plantaSuipacha = catalogos.plantas.find((p) => p.nombre === 'Suipacha') || catalogos.plantas[0];
  if (plantaSuipacha) state.plantaId = plantaSuipacha.id;

  function render() {
    root.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h2>Nuevo registro</h2>
          <div class="sub">Elegí el tipo de auditoría y dónde se realiza</div>
        </div>
        <div class="card-body">
          <div class="tipo-block" style="margin-top:0;">
            <div class="tipo-block-head"><label>Tipo de auditoría</label></div>
            <div class="tipo-toggle" id="tipo-toggle">
              ${['panol', 'planta', 'oficina'].map((t) => `<button data-tipo="${t}" class="${state.tipo === t ? 'on' : 'off'}">${TIPO_LABEL[t]}</button>`).join('')}
            </div>
          </div>

          <div class="tipo-block">
            <div class="tipo-block-head">
              <label>Modalidad</label>
              <div class="hint">Competencia: anual entre sectores, encabezado a mano · Diagnóstico: auditoría de práctica, no cuenta para el promedio</div>
            </div>
            <div class="tipo-toggle" id="modo-toggle">
              <button data-modo="normal" class="${state.modalidad === 'normal' ? 'on' : 'off'}">Auditoría normal</button>
              <button data-modo="competencia" class="${state.modalidad === 'competencia' ? 'on' : 'off'}">🏆 Competencia</button>
              <button data-modo="diagnostico" class="${state.modalidad === 'diagnostico' ? 'on' : 'off'}">📝 Diagnóstico</button>
            </div>
          </div>

          ${state.modalidad === 'competencia' ? `
            <div class="form-grid" style="margin-top:16px;">
              <div class="field"><label>Planta</label><input type="text" id="comp-planta" value="${esc(state.compPlanta)}" placeholder="Ej: Suipacha"></div>
              <div class="field"><label>UET</label><input type="text" id="comp-uet" value="${esc(state.compUet)}" placeholder="Ej: UET 3"></div>
              <div class="field"><label>Sector</label><input type="text" id="comp-sector" value="${esc(state.compSector)}" placeholder="Ej: Armado"></div>
              <div class="field"><label>Subsector</label><input type="text" id="comp-subsector" value="${esc(state.compSubsector)}" placeholder="Ej: Armado Gas - Línea A"></div>
            </div>
          ` : state.tipo === 'planta' ? `
            <div class="form-grid" style="margin-top:16px;">
              <div class="field">
                <label>Planta</label>
                <select id="sel-planta">
                  ${catalogos.plantas.map((p) => `<option value="${p.id}" ${p.id === state.plantaId ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label>UET</label>
                <select id="sel-uet">
                  <option value="">Seleccionar</option>
                  ${(catalogos.plantas.find((p) => p.id === state.plantaId)?.uets || []).map((u) => `<option value="${u.id}" ${u.id === state.uetId ? 'selected' : ''}>${esc(u.nombre)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label>Sector</label>
                <select id="sel-uet-sector" ${state.uetId ? '' : 'disabled'}>
                  <option value="">${state.uetId ? 'Seleccionar' : 'Elegí primero la UET'}</option>
                  ${state.uetId ? renderSectorOptionsHtml(
                    (catalogos.plantas.find((p) => p.id === state.plantaId)?.uet_sectores || []).filter((s) => s.uet_id === state.uetId),
                    catalogos.plantas.find((p) => p.id === state.plantaId)?.uets.find((u) => u.id === state.uetId)?.grupos || [],
                    state.uetSectorId
                  ) : ''}
                </select>
              </div>
            </div>
          ` : `
            <div class="area-grid">
              ${catalogos.areas.map((area) => `
                <div class="area-card ${state.areaId === area.id ? 'sel' : ''}" data-area="${area.id}">
                  <h3>${esc(area.nombre)}</h3>
                  <div class="sectores">
                    ${area.sectores.map((s) => `<span class="sector-chip ${state.sectorId === s.id ? 'sel' : ''}" data-area="${area.id}" data-sector="${s.id}">${esc(s.nombre)}</span>`).join('')}
                  </div>
                </div>
              `).join('')}
            </div>
          `}

          <div class="new-record-row">
            <button class="new-record-btn" id="btn-nuevo">+ Nuevo registro</button>
            <div class="hint" id="nuevo-hint">${state.modalidad === 'competencia'
              ? 'Completá planta, UET, sector y subsector para habilitar'
              : `Elegí ${state.tipo === 'planta' ? 'planta, UET y sector' : 'un área y un sector'} para habilitar`}</div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2>Auditorías recientes</h2>
            <div class="sub">Últimas 10 — para ver todas, con filtros, abrí el historial completo</div>
          </div>
          <div class="btn-row">
            <a href="#/historial" class="btn btn-secondary" style="text-decoration:none;">🗓 Historial completo</a>
            <a href="#/plan-accion" class="btn btn-secondary" style="text-decoration:none;">📋 Plan de Acción</a>
            <a href="#/competencia" class="btn btn-secondary" style="text-decoration:none;">🏆 Indicadores de Competencia</a>
            <a href="#/layouts" class="btn btn-secondary" style="text-decoration:none;">🗺 Layouts 5S</a>
            <a href="#/dashboard" class="btn btn-secondary" style="text-decoration:none;">Ver Dashboard →</a>
          </div>
        </div>
        <div class="card-body" style="padding:0;">
          ${recientes.length ? `
            <table class="history-table">
              <thead><tr><th>Fecha</th><th>Tipo</th><th>Ubicación</th><th>Puntaje</th><th>Estado</th><th></th></tr></thead>
              <tbody>
                ${recientes.map((a) => renderHistRow(a, catalogos)).join('')}
              </tbody>
            </table>
          ` : `<div style="padding:22px;">${emptyStateHtml('📋', 'Todavía no hay auditorías cargadas', 'Creá la primera arriba.')}</div>`}
        </div>
      </div>
    `;

    document.querySelectorAll('.history-table tr[data-id]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const id = tr.dataset.id;
        const estado = tr.dataset.estado;
        window.location.hash = estado === 'cerrada' ? `#/auditoria/${id}/informe` : `#/auditoria/${id}/evaluacion`;
      });
    });

    document.querySelectorAll('.btn-borrar-auditoria').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = Number(btn.dataset.id);
        const fecha = btn.dataset.fecha;
        if (!window.confirm(`¿Borrar la auditoría del ${fecha}? Esta acción no se puede deshacer (se pierden sus puntajes, fotos y acciones asociadas).`)) return;
        await safeRun(async () => {
          await api.borrarAuditoria(id);
          toast('Auditoría borrada');
          viewSeleccion();
        }, 'No se pudo borrar la auditoría');
      });
    });

    // Editar puntajes de una auditoría ya existente (incluye las cerradas,
    // p.ej. las cargadas en bloque desde una planilla manual sin detalle por
    // ítem): entra directo a la Evaluación sin pasar por el ruteo normal de
    // la fila (que a una auditoría cerrada la manda al Informe de solo
    // lectura). Cada puntaje que se guarde ahí recalcula el puntaje_total
    // real sumando los ítems (recalcPuntajeTotal en el backend).
    document.querySelectorAll('.btn-editar-auditoria').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.location.hash = `#/auditoria/${btn.dataset.id}/evaluacion`;
      });
    });

    document.querySelectorAll('#tipo-toggle button').forEach((btn) => {
      btn.addEventListener('click', () => { state.tipo = btn.dataset.tipo; render(); });
    });
    document.querySelectorAll('#modo-toggle button').forEach((btn) => {
      btn.addEventListener('click', () => { state.modalidad = btn.dataset.modo; render(); });
    });

    if (state.modalidad === 'competencia') {
      const map = { 'comp-planta': 'compPlanta', 'comp-uet': 'compUet', 'comp-sector': 'compSector', 'comp-subsector': 'compSubsector' };
      Object.entries(map).forEach(([id, key]) => {
        document.getElementById(id).addEventListener('input', (e) => { state[key] = e.target.value; });
      });
    } else if (state.tipo === 'planta') {
      document.getElementById('sel-planta').addEventListener('change', (e) => {
        state.plantaId = Number(e.target.value); state.uetId = null; state.uetSectorId = null; render();
      });
      document.getElementById('sel-uet').addEventListener('change', (e) => {
        state.uetId = Number(e.target.value) || null; state.uetSectorId = null; render();
      });
      document.getElementById('sel-uet-sector').addEventListener('change', (e) => { state.uetSectorId = Number(e.target.value) || null; });
    } else {
      document.querySelectorAll('.area-card').forEach((card) => {
        card.addEventListener('click', (e) => {
          if (e.target.classList.contains('sector-chip')) return;
          state.areaId = Number(card.dataset.area);
          const first = card.querySelector('.sector-chip');
          if (first) state.sectorId = Number(first.dataset.sector);
          render();
        });
      });
      document.querySelectorAll('.sector-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          state.areaId = Number(chip.dataset.area);
          state.sectorId = Number(chip.dataset.sector);
          render();
        });
      });
    }

    document.getElementById('btn-nuevo').addEventListener('click', () => crearRegistro(state));
  }

  render();
}

function renderHistRow(a, catalogos) {
  let ubicacion = '—';
  if (a.audit_type === 'planta') {
    const planta = catalogos.plantas.find((p) => p.id === a.planta_id);
    const sector = planta && planta.uet_sectores.find((s) => s.id === a.uet_sector_id);
    ubicacion = [planta?.nombre, sector?.nombre].filter(Boolean).join(' · ') || '—';
  } else {
    const area = catalogos.areas.find((ar) => ar.id === a.area_id);
    const sector = area && area.sectores.find((s) => s.id === a.sector_id);
    ubicacion = [area?.nombre, sector?.nombre].filter(Boolean).join(' · ') || '—';
  }
  const estadoLbl = a.estado === 'cerrada' ? 'Cerrada' : 'En progreso';
  return `<tr data-id="${a.id}" data-estado="${a.estado}">
    <td>${a.fecha}</td>
    <td>${TIPO_LABEL[a.audit_type]}${a.es_diagnostico ? ' · 📝' : ''}</td>
    <td>${esc(ubicacion)}</td>
    <td>${a.puntaje_total ?? '—'}${a.puntaje_objetivo ? ` / obj. ${a.puntaje_objetivo}` : ''}</td>
    <td>${estadoLbl}</td>
    <td>
      <div style="display:flex; gap:6px;">
        <button class="btn-icon btn-editar-auditoria" data-id="${a.id}" title="Editar puntajes de esta auditoría">✏️</button>
        <button class="btn-icon btn-borrar-auditoria" data-id="${a.id}" data-fecha="${a.fecha}" title="Borrar esta auditoría">🗑</button>
      </div>
    </td>
  </tr>`;
}

// ===========================================================================
// Historial completo — todas las auditorías, con filtros (no solo las
// últimas 10 que se ven en Selección)
// ===========================================================================
async function viewHistorial(routeParams) {
  setNav([{ label: 'Auditorías 5S', href: '/' }, { label: 'Historial', href: '/historial' }]);
  root.innerHTML = loadingHtml();

  const catalogos = await getCatalogos();
  const state = {
    tipo: routeParams.get('tipo') || '',
    estado: routeParams.get('estado') || '',
    plantaId: routeParams.get('planta_id') || '',
    uetId: routeParams.get('uet_id') || '',
    uetSectorId: routeParams.get('uet_sector_id') || '',
    areaId: routeParams.get('area_id') || '',
    sectorId: routeParams.get('sector_id') || '',
    desde: routeParams.get('desde') || '',
    hasta: routeParams.get('hasta') || '',
    anio: routeParams.get('anio') || '',
    mes: routeParams.get('mes') || '',
  };

  async function render() {
    const params = {
      limit: '500',
      ...(state.tipo ? { audit_type: state.tipo } : {}),
      ...(state.estado ? { estado: state.estado } : {}),
      ...(state.plantaId ? { planta_id: state.plantaId } : {}),
      ...(state.uetId ? { uet_id: state.uetId } : {}),
      ...(state.uetSectorId ? { uet_sector_id: state.uetSectorId } : {}),
      ...(state.areaId ? { area_id: state.areaId } : {}),
      ...(state.sectorId ? { sector_id: state.sectorId } : {}),
      ...(state.desde ? { desde: state.desde } : {}),
      ...(state.hasta ? { hasta: state.hasta } : {}),
      ...(state.anio ? { anio: state.anio } : {}),
      ...(state.mes ? { mes: state.mes } : {}),
    };
    const lista = await api.listarAuditorias(params);
    const plantaSel = catalogos.plantas.find((p) => String(p.id) === state.plantaId);
    const uetSel = plantaSel?.uets.find((u) => String(u.id) === state.uetId);
    const areaSel = catalogos.areas.find((ar) => String(ar.id) === state.areaId);
    const anioActual = new Date().getFullYear();
    const aniosHistorial = [anioActual, anioActual - 1, anioActual - 2, anioActual - 3];

    root.innerHTML = `
      <div class="card">
        <div class="card-head">
          <div>
            <h2>Historial de auditorías</h2>
            <div class="sub">Todas las auditorías cargadas, con filtros</div>
          </div>
        </div>
        <div class="card-body">
          <div class="plan-filters">
            <div class="field">
              <label>Tipo</label>
              <select id="hf-tipo">
                <option value="">Todos</option>
                ${['planta', 'panol', 'oficina'].map((t) => `<option value="${t}" ${state.tipo === t ? 'selected' : ''}>${TIPO_LABEL[t]}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Estado</label>
              <select id="hf-estado">
                <option value="">Todos</option>
                ${Object.entries(AUDIT_ESTADO_LABEL).map(([v, l]) => `<option value="${v}" ${state.estado === v ? 'selected' : ''}>${l}</option>`).join('')}
              </select>
            </div>
            ${state.tipo !== 'panol' && state.tipo !== 'oficina' ? `
              <div class="field">
                <label>Planta</label>
                <select id="hf-planta">
                  <option value="">Todas</option>
                  ${catalogos.plantas.map((p) => `<option value="${p.id}" ${state.plantaId === String(p.id) ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label>UET</label>
                <select id="hf-uet" ${state.plantaId ? '' : 'disabled'}>
                  <option value="">${state.plantaId ? 'Todas' : 'Elegí primero la planta'}</option>
                  ${(plantaSel?.uets || []).map((u) => `<option value="${u.id}" ${state.uetId === String(u.id) ? 'selected' : ''}>${esc(u.nombre)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label>Sector</label>
                <select id="hf-sector" ${state.uetId ? '' : 'disabled'}>
                  <option value="">${state.uetId ? 'Todos' : 'Elegí primero la UET'}</option>
                  ${state.uetId ? renderSectorOptionsHtml(
                    (plantaSel?.uet_sectores || []).filter((s) => s.uet_id === Number(state.uetId)),
                    uetSel?.grupos || [],
                    state.uetSectorId ? Number(state.uetSectorId) : null
                  ) : ''}
                </select>
              </div>
            ` : ''}
            ${(state.tipo === 'panol' || state.tipo === 'oficina') ? `
              <div class="field">
                <label>Área</label>
                <select id="hf-area">
                  <option value="">Todas</option>
                  ${catalogos.areas.map((ar) => `<option value="${ar.id}" ${state.areaId === String(ar.id) ? 'selected' : ''}>${esc(ar.nombre)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label>Sector</label>
                <select id="hf-area-sector" ${state.areaId ? '' : 'disabled'}>
                  <option value="">${state.areaId ? 'Todos' : 'Elegí primero el área'}</option>
                  ${(areaSel?.sectores || []).map((s) => `<option value="${s.id}" ${state.sectorId === String(s.id) ? 'selected' : ''}>${esc(s.nombre)}</option>`).join('')}
                </select>
              </div>
            ` : ''}
            <div class="field">
              <label>Año</label>
              <select id="hf-anio">
                <option value="">Todos</option>
                ${aniosHistorial.map((a) => `<option value="${a}" ${state.anio === String(a) ? 'selected' : ''}>${a}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Mes</label>
              <select id="hf-mes">
                <option value="">Todos</option>
                ${MES_LABEL.map((m, idx) => `<option value="${idx + 1}" ${state.mes === String(idx + 1) ? 'selected' : ''}>${m}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Desde</label>
              <input type="date" id="hf-desde" value="${state.desde}">
            </div>
            <div class="field">
              <label>Hasta</label>
              <input type="date" id="hf-hasta" value="${state.hasta}">
            </div>
          </div>

          <div class="plan-count">
            ${lista.length} ${lista.length === 1 ? 'auditoría' : 'auditorías'}${lista.length === 500 ? ' — hay más; acotá por fecha u otro filtro para ver el resto' : ''}
          </div>

          ${lista.length ? `
            <div style="overflow-x:auto;">
              <table class="history-table">
                <thead><tr><th>Fecha</th><th>Tipo</th><th>Ubicación</th><th>Puntaje</th><th>Estado</th><th></th></tr></thead>
                <tbody>
                  ${lista.map((a) => renderHistRow(a, catalogos)).join('')}
                </tbody>
              </table>
            </div>
          ` : emptyStateHtml('📋', 'No hay auditorías con estos filtros', 'Probá ampliando el rango de fechas o sacando algún filtro.')}
        </div>
      </div>
    `;

    document.querySelectorAll('.history-table tr[data-id]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const id = tr.dataset.id;
        const estado = tr.dataset.estado;
        window.location.hash = estado === 'cerrada' ? `#/auditoria/${id}/informe` : `#/auditoria/${id}/evaluacion`;
      });
    });
    document.querySelectorAll('.btn-borrar-auditoria').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = Number(btn.dataset.id);
        const fecha = btn.dataset.fecha;
        if (!window.confirm(`¿Borrar la auditoría del ${fecha}? Esta acción no se puede deshacer (se pierden sus puntajes, fotos y acciones asociadas).`)) return;
        await safeRun(async () => {
          await api.borrarAuditoria(id);
          toast('Auditoría borrada');
          render();
        }, 'No se pudo borrar la auditoría');
      });
    });
    document.querySelectorAll('.btn-editar-auditoria').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.location.hash = `#/auditoria/${btn.dataset.id}/evaluacion`;
      });
    });

    document.getElementById('hf-tipo').addEventListener('change', (e) => {
      state.tipo = e.target.value;
      state.plantaId = ''; state.uetId = ''; state.uetSectorId = ''; state.areaId = ''; state.sectorId = '';
      render();
    });
    document.getElementById('hf-estado').addEventListener('change', (e) => { state.estado = e.target.value; render(); });
    const hfPlanta = document.getElementById('hf-planta');
    if (hfPlanta) hfPlanta.addEventListener('change', (e) => { state.plantaId = e.target.value; state.uetId = ''; state.uetSectorId = ''; render(); });
    const hfUet = document.getElementById('hf-uet');
    if (hfUet) hfUet.addEventListener('change', (e) => { state.uetId = e.target.value; state.uetSectorId = ''; render(); });
    const hfSector = document.getElementById('hf-sector');
    if (hfSector) hfSector.addEventListener('change', (e) => { state.uetSectorId = e.target.value; render(); });
    const hfArea = document.getElementById('hf-area');
    if (hfArea) hfArea.addEventListener('change', (e) => { state.areaId = e.target.value; state.sectorId = ''; render(); });
    const hfAreaSector = document.getElementById('hf-area-sector');
    if (hfAreaSector) hfAreaSector.addEventListener('change', (e) => { state.sectorId = e.target.value; render(); });
    document.getElementById('hf-desde').addEventListener('change', (e) => { state.desde = e.target.value; render(); });
    document.getElementById('hf-hasta').addEventListener('change', (e) => { state.hasta = e.target.value; render(); });
    document.getElementById('hf-anio').addEventListener('change', (e) => { state.anio = e.target.value; render(); });
    document.getElementById('hf-mes').addEventListener('change', (e) => { state.mes = e.target.value; render(); });
  }

  await render();
}

async function crearRegistro(state) {
  if (state.modalidad === 'competencia') {
    // Competencia anual: el encabezado entero se completa a mano (incluye
    // subsectores que el catálogo general no tiene cargados).
    if (!state.compPlanta || !state.compUet || !state.compSector || !state.compSubsector) {
      toast('Completá planta, UET, sector y subsector antes de crear el registro de competencia', 'error');
      return;
    }
  } else {
    // Normal y Diagnóstico usan el mismo catálogo real: todo sector
    // productivo cuelga de una UET (Matricería y Mantenimiento son UET
    // también), así que planta + UET + sector son los tres obligatorios
    // para una auditoría de tipo "planta".
    const faltaPlanta = state.tipo === 'planta' && (!state.plantaId || !state.uetId || !state.uetSectorId);
    const faltaArea = state.tipo !== 'planta' && (!state.areaId || !state.sectorId);
    if (faltaPlanta || faltaArea) {
      toast('Completá la ubicación antes de crear el registro', 'error');
      return;
    }
  }
  const evaluador = window.prompt('Nombre del evaluador:', '');
  if (!evaluador) return;

  await safeRun(async () => {
    const audit = await api.crearAuditoria({
      audit_type: state.tipo,
      fecha: hoyISO(),
      evaluador,
      responsable: evaluador,
      ...(state.modalidad === 'competencia' ? {
        es_competencia: true,
        comp_planta: state.compPlanta,
        comp_uet: state.compUet,
        comp_sector: state.compSector,
        comp_subsector: state.compSubsector,
      } : {
        ...(state.modalidad === 'diagnostico' ? { es_diagnostico: true } : {}),
        planta_id: state.plantaId,
        uet_id: state.uetId,
        uet_sector_id: state.uetSectorId,
        area_id: state.areaId,
        sector_id: state.sectorId,
      }),
    });
    toast(
      state.modalidad === 'competencia' ? 'Registro de competencia creado'
      : state.modalidad === 'diagnostico' ? 'Registro de diagnóstico creado'
      : 'Registro creado'
    );
    // Si este sector ya tuvo acciones correctivas pendientes en auditorías
    // anteriores, primero se revisan (y se puede puntuar el ítem ahí mismo)
    // antes de pasar a la auditoría en sí. Una competencia no usa el
    // catálogo (planta_id/uet_sector_id quedan NULL), así que nunca tiene
    // plan de acción pendiente que revisar de entrada.
    const pendientes = state.modalidad === 'competencia' ? [] : await accionesPendientesDelSector(audit).catch(() => []);
    window.location.hash = pendientes.length
      ? `#/auditoria/${audit.id}/revision`
      : `#/auditoria/${audit.id}/formulario`;
  }, 'No se pudo crear el registro');
}

// ===========================================================================
// Screen 2 · Formulario
// ===========================================================================
async function viewFormulario(auditId) {
  setNav([{ label: 'Auditorías 5S', href: '/' }, { label: 'Formulario', href: `/auditoria/${auditId}/formulario` }]);
  root.innerHTML = loadingHtml();

  const [audit, catalogos] = await Promise.all([api.obtenerAuditoria(auditId), getCatalogos()]);

  root.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h2>Formulario</h2>
        <div class="sub">${TIPO_LABEL[audit.audit_type]}${audit.es_competencia ? ' · 🏆 Competencia anual' : ''}${audit.es_diagnostico ? ' · 📝 Diagnóstico' : ''} · encabezado de la auditoría</div>
        ${!audit.es_competencia ? `<a href="#/auditoria/${auditId}/revision" class="btn btn-secondary" style="text-decoration:none;">📋 Revisar plan de acción anterior</a>` : ''}
      </div>
      <div class="card-body">
        ${audit.es_competencia ? `
          <div class="form-grid">
            <div class="field"><label>Planta</label><input type="text" id="f-comp-planta" value="${esc(audit.comp_planta || '')}"></div>
            <div class="field"><label>UET</label><input type="text" id="f-comp-uet" value="${esc(audit.comp_uet || '')}"></div>
            <div class="field"><label>Sector</label><input type="text" id="f-comp-sector" value="${esc(audit.comp_sector || '')}"></div>
            <div class="field"><label>Subsector</label><input type="text" id="f-comp-subsector" value="${esc(audit.comp_subsector || '')}"></div>
          </div>
        ` : ''}
        <div class="form-grid" style="${audit.es_competencia ? 'margin-top:14px;' : ''}">
          <div class="field"><label>Fecha</label><input type="date" id="f-fecha" value="${(audit.fecha || '').slice(0, 10)}"></div>
          <div class="field"><label>Turno</label>
            <select id="f-turno">
              ${['Mañana', 'Tarde', 'Noche'].map((t) => `<option ${audit.turno === t ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Evaluador</label><input type="text" id="f-evaluador" value="${esc(audit.evaluador || '')}"></div>
          <div class="field"><label>Supervisor / Líder</label><input type="text" id="f-supervisor" value="${esc(audit.supervisor_lider || '')}"></div>
          <div class="field"><label>Jefe / Gerente</label><input type="text" id="f-jefe" value="${esc(audit.jefe_gerente || '')}"></div>
          <div class="field"><label>Responsable (informe)</label><input type="text" id="f-responsable" value="${esc(audit.responsable || '')}"></div>
        </div>
        <div class="btn-row" style="margin-top:22px;">
          <button class="btn btn-primary" id="btn-guardar">Guardar</button>
          <button class="btn btn-secondary" id="btn-continuar">Continuar a Evaluación →</button>
        </div>
      </div>
    </div>
  `;

  async function guardar() {
    return safeRun(() => api.actualizarAuditoria(auditId, {
      fecha: document.getElementById('f-fecha').value,
      turno: document.getElementById('f-turno').value,
      evaluador: document.getElementById('f-evaluador').value,
      supervisor_lider: document.getElementById('f-supervisor').value,
      jefe_gerente: document.getElementById('f-jefe').value,
      responsable: document.getElementById('f-responsable').value,
      ...(audit.es_competencia ? {
        comp_planta: document.getElementById('f-comp-planta').value,
        comp_uet: document.getElementById('f-comp-uet').value,
        comp_sector: document.getElementById('f-comp-sector').value,
        comp_subsector: document.getElementById('f-comp-subsector').value,
      } : {}),
    }), 'No se pudo guardar el formulario');
  }

  document.getElementById('btn-guardar').addEventListener('click', async () => { await guardar(); toast('Guardado'); });
  document.getElementById('btn-continuar').addEventListener('click', async () => {
    await guardar();
    window.location.hash = `#/auditoria/${auditId}/evaluacion`;
  });
}

// ===========================================================================
// Screen · Revisión de Plan de Acción (al abrir una auditoría nueva sobre
// un sector que ya tuvo acciones correctivas pendientes)
// ===========================================================================
async function viewRevision(auditId) {
  setNav([{ label: 'Auditorías 5S', href: '/' }, { label: 'Revisión', href: `/auditoria/${auditId}/revision` }]);
  root.innerHTML = loadingHtml();

  const audit = await api.obtenerAuditoria(auditId);
  const pendientes = await accionesPendientesDelSector(audit);

  function findItem(itemId) {
    for (const cat of audit.categorias) {
      const item = cat.items.find((i) => i.rubric_item_id === itemId);
      if (item) return item;
    }
    return null;
  }
  function catTag(itemId) {
    for (const cat of audit.categorias) {
      if (cat.items.some((i) => i.rubric_item_id === itemId)) return cat.tag;
    }
    return '';
  }

  // Agrupa las acciones pendientes por ítem de rúbrica: varias auditorías
  // anteriores pueden haber dejado más de una acción sobre el mismo ítem.
  const grupos = new Map();
  const sinItem = [];
  for (const a of pendientes) {
    if (!a.rubric_item_id) { sinItem.push(a); continue; }
    if (!grupos.has(a.rubric_item_id)) grupos.set(a.rubric_item_id, { rubric_item_id: a.rubric_item_id, item_nombre: a.item_nombre, acciones: [] });
    grupos.get(a.rubric_item_id).acciones.push(a);
  }

  function renderAccionChipRevision(a) {
    const origenLabel = a.origen === 'ia' ? '🤖 IA' : '✋ Manual';
    return `
      <div class="accion-chip ${a.estado}" data-accion="${a.id}">
        <span class="accion-origen ${a.origen}">${origenLabel}</span>
        <div class="accion-body">
          <div class="accion-desc">${esc(a.descripcion)}</div>
          <div class="accion-meta">
            <span>🗓 auditoría del ${a.audit_fecha}</span>
            ${a.responsable ? `<span>👤 ${esc(a.responsable)}</span>` : ''}
            ${a.fecha_compromiso ? `<span>📅 vencía ${a.fecha_compromiso}</span>` : ''}
          </div>
        </div>
        <div class="accion-controls">
          ${a.estado === 'cerrada'
            ? `<span class="status-pill good">✔ Cumplida</span>`
            : `<button class="btn btn-secondary btn-cumplida" data-accion="${a.id}">✓ Marcar cumplida</button>`}
        </div>
      </div>
    `;
  }

  function renderGrupo(g) {
    const item = findItem(g.rubric_item_id);
    const tag = catTag(g.rubric_item_id);
    return `
      <div class="s-block">
        <div class="s-block-head">
          ${tag ? `<span class="s-tag">${tag}</span>` : ''}
          <span class="name">${esc(g.item_nombre || item?.nombre || 'Ítem')}</span>
        </div>
        <div class="revision-body">
          <div class="acciones-block" style="border-top:none; padding-top:0;">
            ${g.acciones.map(renderAccionChipRevision).join('')}
          </div>
          ${item ? `
            <div class="revision-score">
              <span class="lbl">Puntaje de hoy para este ítem</span>
              <div class="scale">
                ${SCORES.map((s) => `<button data-item="${item.rubric_item_id}" data-score="${s}" class="${item.score === s ? 'sel' : ''}">${s}</button>`).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  function render() {
    const gruposArr = Array.from(grupos.values());
    const sinAcciones = gruposArr.length === 0 && sinItem.length === 0;
    root.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h2>Revisión de Plan de Acción</h2>
          <div class="sub">${TIPO_LABEL[audit.audit_type]}${audit.es_diagnostico ? ' · 📝 Diagnóstico' : ''} · antes de auditar de nuevo, revisá si se cumplieron las acciones de la vez pasada</div>
        </div>
        <div class="card-body">
          ${sinAcciones ? emptyStateHtml('✅', 'No hay acciones pendientes de auditorías anteriores en este sector', 'Podés pasar directo al formulario.') : `
            <div class="lead" style="margin-bottom:18px;">Si la acción ya se cumplió, marcala como <b>Cumplida</b> y aprovechá para puntuar el ítem acá mismo — ese puntaje queda cargado en la auditoría de hoy.</div>
            ${gruposArr.map(renderGrupo).join('')}
            ${sinItem.length ? `
              <div class="s-block">
                <div class="s-block-head"><span class="name">Otras acciones pendientes (sin ítem asociado)</span></div>
                <div class="revision-body">
                  <div class="acciones-block" style="border-top:none; padding-top:0;">
                    ${sinItem.map(renderAccionChipRevision).join('')}
                  </div>
                </div>
              </div>
            ` : ''}
          `}
          <div class="btn-row" style="margin-top:18px;">
            <button class="btn btn-secondary" id="btn-volver">← Auditorías 5S</button>
            <button class="btn btn-primary" id="btn-continuar">Continuar al Formulario →</button>
          </div>
        </div>
      </div>
    `;
    wireHandlers();
  }

  function wireHandlers() {
    document.querySelectorAll('.btn-cumplida').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const accionId = Number(btn.dataset.accion);
        await safeRun(async () => {
          const actualizada = await api.actualizarAccion(accionId, { estado: 'cerrada', fecha_cierre: hoyISO() });
          for (const g of grupos.values()) {
            const idx = g.acciones.findIndex((a) => a.id === accionId);
            if (idx >= 0) g.acciones[idx] = actualizada;
          }
          const idxSin = sinItem.findIndex((a) => a.id === accionId);
          if (idxSin >= 0) sinItem[idxSin] = actualizada;
          toast('Acción marcada como cumplida');
          render();
        }, 'No se pudo actualizar la acción');
      });
    });

    document.querySelectorAll('.revision-score .scale button').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const itemId = Number(btn.dataset.item);
        const score = Number(btn.dataset.score);
        const item = findItem(itemId);
        await safeRun(async () => {
          await api.guardarPuntaje(auditId, itemId, { score, comentario: item.comentario || null });
          item.score = score;
          toast('Puntaje guardado');
          render();
        }, 'No se pudo guardar el puntaje');
      });
    });

    document.getElementById('btn-volver').addEventListener('click', () => { window.location.hash = '/auditorias'; });
    document.getElementById('btn-continuar').addEventListener('click', () => {
      window.location.hash = `#/auditoria/${auditId}/formulario`;
    });
  }

  await safeRun(render, 'No se pudo cargar la revisión del plan de acción');
}

// ===========================================================================
// Screen 3 · Evaluación
// ===========================================================================
async function viewEvaluacion(auditId) {
  setNav([{ label: 'Auditorías 5S', href: '/' }, { label: 'Evaluación', href: `/auditoria/${auditId}/evaluacion` }]);
  root.innerHTML = loadingHtml();

  const audit = await api.obtenerAuditoria(auditId);
  // Qué ítems tienen desplegados los 4 criterios (0/1/3/5) — solo estado de
  // pantalla, no se guarda en el servidor. Por defecto colapsado para no
  // alargar la lista, pero el auditor puede abrirlo para ver qué distingue
  // a cada puntaje antes de elegir uno.
  const criteriosAbiertos = new Set();

  function subtotal(cat) {
    return cat.items.reduce((s, it) => s + (it.score ?? 0), 0);
  }
  function totalActual() {
    return audit.categorias.reduce((s, c) => s + subtotal(c), 0);
  }

  function updateAccionLocal(accion) {
    for (const cat of audit.categorias) {
      for (const item of cat.items) {
        const idx = (item.acciones || []).findIndex((a) => a.id === accion.id);
        if (idx >= 0) { item.acciones[idx] = accion; return; }
      }
    }
  }

  function render() {
    root.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h2>Evaluación</h2>
          <div class="sub">${TIPO_LABEL[audit.audit_type]}${audit.es_competencia ? ' · 🏆 Competencia' : ''}${audit.es_diagnostico ? ' · 📝 Diagnóstico' : ''} · ${audit.fecha} · Puntaje actual: <b>${totalActual()}</b>${audit.puntaje_objetivo ? ` / objetivo ${audit.puntaje_objetivo}` : ''}</div>
          <a href="#/plan-accion?audit_id=${auditId}" class="btn btn-secondary" style="text-decoration:none;">📋 Plan de Acción de esta auditoría</a>
        </div>
        <div class="card-body">
          ${audit.categorias.map((cat) => `
            <div class="s-block">
              <div class="s-block-head">
                <span class="s-tag">${cat.tag}</span>
                <span class="name">${esc(cat.label)}</span>
                <span class="desc">${esc(cat.sub)}</span>
                <span class="subtotal">Sub-total <b>${subtotal(cat)}</b> / ${cat.items.length * 5}</span>
              </div>
              ${cat.items.map((item) => renderItemRow(item)).join('')}
            </div>
          `).join('')}
          <div class="btn-row" style="margin-top:10px;">
            <button class="btn btn-secondary" id="btn-volver">← Formulario</button>
            <button class="btn btn-primary" id="btn-finalizar">Finalizar y ver Informe →</button>
          </div>
        </div>
      </div>
    `;

    document.querySelectorAll('.toggle-criterios').forEach((btn) => {
      btn.addEventListener('click', () => {
        const itemId = Number(btn.dataset.item);
        if (criteriosAbiertos.has(itemId)) criteriosAbiertos.delete(itemId);
        else criteriosAbiertos.add(itemId);
        render();
      });
    });

    document.querySelectorAll('.scale button').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const itemId = Number(btn.dataset.item);
        const score = Number(btn.dataset.score);
        const item = findItem(itemId);
        await safeRun(async () => {
          const res = await api.guardarPuntaje(auditId, itemId, { score, comentario: item.comentario || null });
          item.score = score;
          item.score_id = res.score.id;
          audit.puntaje_total = res.puntaje_total;
          // Si el puntaje quedó en 0 o 1, el backend ya generó (o reutilizó)
          // la sugerencia de la IA — se sincroniza acá para mostrarla al toque.
          if (res.accion_sugerida) {
            item.acciones = item.acciones || [];
            const idx = item.acciones.findIndex((a) => a.origen === 'ia');
            if (idx >= 0) item.acciones[idx] = res.accion_sugerida;
            else item.acciones.push(res.accion_sugerida);
          }
          render();
        }, 'No se pudo guardar el puntaje');
      });
    });

    document.querySelectorAll('.accion-estado').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const accionId = Number(sel.dataset.accion);
        const estado = sel.value;
        await safeRun(async () => {
          const body = { estado };
          if (estado === 'cerrada') body.fecha_cierre = hoyISO();
          const actualizada = await api.actualizarAccion(accionId, body);
          updateAccionLocal(actualizada);
          render();
        }, 'No se pudo actualizar la acción');
      });
    });

    document.querySelectorAll('.regen-accion').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const accionId = Number(btn.dataset.accion);
        await safeRun(async () => {
          const actualizada = await api.regenerarAccion(accionId);
          updateAccionLocal(actualizada);
          toast('Sugerencia regenerada');
          render();
        }, 'No se pudo regenerar la sugerencia');
      });
    });

    document.querySelectorAll('.add-accion').forEach((btn) => {
      btn.addEventListener('click', () => {
        const form = document.querySelector(`.accion-form[data-item="${btn.dataset.item}"]`);
        if (form) form.hidden = !form.hidden;
      });
    });

    document.querySelectorAll('.af-guardar').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const itemId = Number(btn.dataset.item);
        const form = document.querySelector(`.accion-form[data-item="${itemId}"]`);
        const descripcion = form.querySelector('.af-desc').value.trim();
        if (!descripcion) { toast('Escribí una descripción para la acción', 'error'); return; }
        const responsable = form.querySelector('.af-resp').value.trim();
        const fechaCompromiso = form.querySelector('.af-fecha').value || null;
        const item = findItem(itemId);
        await safeRun(async () => {
          const creada = await api.crearAccion({
            audit_id: auditId,
            rubric_item_id: itemId,
            audit_score_id: item.score_id || null,
            descripcion,
            responsable: responsable || null,
            fecha_compromiso: fechaCompromiso,
          });
          item.acciones = item.acciones || [];
          item.acciones.push(creada);
          render();
        }, 'No se pudo crear la acción');
      });
    });

    document.querySelectorAll('.item-comentario').forEach((ta) => {
      ta.addEventListener('blur', async () => {
        const itemId = Number(ta.dataset.item);
        const item = findItem(itemId);
        if (item.score === null || item.score === undefined) return; // necesita puntaje primero
        await safeRun(() => api.guardarPuntaje(auditId, itemId, { score: item.score, comentario: ta.value }), 'No se pudo guardar el comentario');
        item.comentario = ta.value;
      });
    });

    document.querySelectorAll('.photo-chip input[type="file"]').forEach((input) => {
      input.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const itemId = Number(input.dataset.item);
        const item = findItem(itemId);
        if (item.score === null || item.score === undefined) {
          toast('Elegí un puntaje antes de agregar una foto', 'error');
          return;
        }
        await safeRun(async () => {
          const foto = await api.subirFoto(auditId, itemId, file);
          item.fotos = item.fotos || [];
          item.fotos.push(foto);
          render();
        }, 'No se pudo subir la foto');
      });
    });

    document.querySelectorAll('.photo-thumb .rm').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const fotoId = Number(btn.dataset.foto);
        const itemId = Number(btn.dataset.item);
        await safeRun(async () => {
          await api.borrarFoto(fotoId);
          const item = findItem(itemId);
          item.fotos = (item.fotos || []).filter((f) => f.id !== fotoId);
          render();
        }, 'No se pudo borrar la foto');
      });
    });

    document.getElementById('btn-volver').addEventListener('click', () => { window.location.hash = `#/auditoria/${auditId}/formulario`; });
    document.getElementById('btn-finalizar').addEventListener('click', async () => {
      await safeRun(() => api.actualizarAuditoria(auditId, { estado: 'cerrada' }), 'No se pudo finalizar');
      window.location.hash = `#/auditoria/${auditId}/informe`;
    });
  }

  function findItem(itemId) {
    for (const cat of audit.categorias) {
      const item = cat.items.find((i) => i.rubric_item_id === itemId);
      if (item) return item;
    }
    return null;
  }

  function renderAccionChip(a) {
    const origenLabel = a.origen === 'ia' ? '🤖 IA' : '✋ Manual';
    return `
      <div class="accion-chip ${a.estado}" data-accion="${a.id}">
        <span class="accion-origen ${a.origen}">${origenLabel}</span>
        <div class="accion-body">
          <div class="accion-desc">${esc(a.descripcion)}</div>
          <div class="accion-meta">
            ${a.responsable ? `<span>👤 ${esc(a.responsable)}</span>` : ''}
            ${a.fecha_compromiso ? `<span>📅 vence ${a.fecha_compromiso}</span>` : ''}
            ${a.fecha_cierre ? `<span>✔ cerrada ${a.fecha_cierre}</span>` : ''}
          </div>
        </div>
        <div class="accion-controls">
          <select class="accion-estado" data-accion="${a.id}">
            <option value="abierta" ${a.estado === 'abierta' ? 'selected' : ''}>Abierta</option>
            <option value="en_proceso" ${a.estado === 'en_proceso' ? 'selected' : ''}>En proceso</option>
            <option value="cerrada" ${a.estado === 'cerrada' ? 'selected' : ''}>Cerrada</option>
          </select>
          ${a.origen === 'ia' ? `<button class="btn-icon regen-accion" data-accion="${a.id}" title="Regenerar sugerencia de la IA">↻</button>` : ''}
        </div>
      </div>
    `;
  }

  function renderAccionesBlock(item) {
    const acciones = item.acciones || [];
    const mostrar = item.score === 0 || item.score === 1 || acciones.length > 0;
    if (!mostrar) return '';
    return `
      <div class="acciones-block" data-item="${item.rubric_item_id}">
        ${acciones.map(renderAccionChip).join('')}
        <button class="btn-link add-accion" data-item="${item.rubric_item_id}">+ Agregar acción manual</button>
        <div class="accion-form" data-item="${item.rubric_item_id}" hidden>
          <div class="field"><label>Descripción</label><textarea class="af-desc" rows="1" placeholder="¿Qué hay que hacer?"></textarea></div>
          <div class="field"><label>Responsable</label><input type="text" class="af-resp"></div>
          <div class="field"><label>Vence</label><input type="date" class="af-fecha"></div>
          <button class="btn btn-primary af-guardar" data-item="${item.rubric_item_id}">Guardar</button>
        </div>
      </div>
    `;
  }

  function renderCriteriosBlock(item) {
    if (!criteriosAbiertos.has(item.rubric_item_id)) return '';
    const filas = [
      [0, item.criterio_0], [1, item.criterio_1], [3, item.criterio_3], [5, item.criterio_5],
    ];
    return `
      <div class="criterios-block" style="grid-column:1/-1;">
        ${filas.map(([s, texto]) => `
          <div class="criterio-fila ${item.score === s ? 'sel' : ''}">
            <span class="criterio-score">${s}</span>
            <span class="criterio-texto">${esc(texto || '(sin descripción)')}</span>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderItemRow(item) {
    const fotos = item.fotos || [];
    const abierto = criteriosAbiertos.has(item.rubric_item_id);
    return `
      <div class="item-row">
        <div class="item-name">
          <button class="btn-icon toggle-criterios" data-item="${item.rubric_item_id}" title="${abierto ? 'Ocultar' : 'Ver'} qué distingue a cada puntaje">${abierto ? '▾' : 'ℹ'}</button>
          ${esc(item.nombre)}
          <textarea class="item-comentario" data-item="${item.rubric_item_id}" placeholder="Comentario (opcional)" rows="1">${esc(item.comentario || '')}</textarea>
        </div>
        <div class="scale">
          ${SCORES.map((s) => `<button data-item="${item.rubric_item_id}" data-score="${s}" class="${item.score === s ? 'sel' : ''}">${s}</button>`).join('')}
        </div>
        <label class="photo-chip">📷 foto<input type="file" accept="image/*" capture="environment" data-item="${item.rubric_item_id}"></label>
        ${renderCriteriosBlock(item)}
        ${fotos.length ? `<div class="photo-thumb-row" style="grid-column:1/-1;">
          ${fotos.map((f) => `<div class="photo-thumb"><img src="${api.urlFoto(f.url)}" alt=""><button class="rm" data-foto="${f.id}" data-item="${item.rubric_item_id}">×</button></div>`).join('')}
        </div>` : ''}
        ${renderAccionesBlock(item)}
      </div>
    `;
  }

  render();
}

// ===========================================================================
// Screen 4 · Dashboard
// ===========================================================================
const MES_LABEL = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

async function viewDashboard() {
  setNav([{ label: 'Auditorías 5S', href: '/' }, { label: 'Dashboard', href: '/dashboard' }]);
  root.innerHTML = loadingHtml();

  const catalogos = await getCatalogos();
  const state = { tipo: 'planta', plantaId: '', uetId: '', uetSectorId: '', anio: 'todos', mes: 'todos' };

  async function render() {
    const dash = await api.dashboard({
      tipo: state.tipo,
      ...(state.plantaId ? { planta_id: state.plantaId } : {}),
      ...(state.uetId ? { uet_id: state.uetId } : {}),
      ...(state.uetSectorId ? { uet_sector_id: state.uetSectorId } : {}),
      ...(state.anio !== 'todos' ? { anio: state.anio } : {}),
      ...(state.mes !== 'todos' ? { mes: state.mes } : {}),
    });

    const plantaSel = catalogos.plantas.find((p) => p.id === Number(state.plantaId));
    const uetSel = plantaSel?.uets.find((u) => u.id === Number(state.uetId));
    const sectoresDeUet = (plantaSel?.uet_sectores || []).filter((s) => s.uet_id === Number(state.uetId));

    const segmentadorTxt = [
      plantaSel?.nombre,
      uetSel?.nombre,
      sectoresDeUet.find((s) => s.id === Number(state.uetSectorId))?.nombre,
      state.anio !== 'todos' ? state.anio : null,
      state.mes !== 'todos' ? MES_LABEL[Number(state.mes) - 1] : null,
    ].filter(Boolean).join(' · ') || 'todas las plantas, fechas y años';

    root.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h2>Dashboard</h2>
          <div class="sub">Radar, evolución y comparativo por sector, UET y planta</div>
          <div class="btn-row">
            <a href="#/plan-accion" class="btn btn-secondary" style="text-decoration:none;">📋 Plan de Acción</a>
            <a href="#/competencia" class="btn btn-secondary" style="text-decoration:none;">🏆 Indicadores de Competencia</a>
            <a href="#/layouts" class="btn btn-secondary" style="text-decoration:none;">🗺 Layouts 5S</a>
          </div>
        </div>
        <div class="card-body">
          <div class="dash-filters">
            <div class="field">
              <label>Tipo</label>
              <select id="d-tipo">
                ${['planta', 'panol', 'oficina'].map((t) => `<option value="${t}" ${state.tipo === t ? 'selected' : ''}>${TIPO_LABEL[t]}</option>`).join('')}
              </select>
            </div>
            ${state.tipo === 'planta' ? `
              <div class="field">
                <label>Planta</label>
                <select id="d-planta">
                  <option value="">Todas</option>
                  ${catalogos.plantas.map((p) => `<option value="${p.id}" ${String(p.id) === state.plantaId ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label>UET</label>
                <select id="d-uet" ${plantaSel ? '' : 'disabled'}>
                  <option value="">Todas</option>
                  ${(plantaSel?.uets || []).map((u) => `<option value="${u.id}" ${String(u.id) === state.uetId ? 'selected' : ''}>${esc(u.nombre)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label>Sector</label>
                <select id="d-sector" ${state.uetId ? '' : 'disabled'}>
                  <option value="">Todos</option>
                  ${state.uetId ? renderSectorOptionsHtml(sectoresDeUet, uetSel?.grupos || [], Number(state.uetSectorId) || null) : ''}
                </select>
              </div>
            ` : ''}
            <div class="field">
              <label>Año</label>
              <select id="d-anio">
                <option value="todos" ${state.anio === 'todos' ? 'selected' : ''}>Todos</option>
                ${(dash.anios_disponibles || []).map((a) => `<option value="${a}" ${String(a) === String(state.anio) ? 'selected' : ''}>${a}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Mes</label>
              <select id="d-mes">
                <option value="todos" ${state.mes === 'todos' ? 'selected' : ''}>Todos</option>
                ${MES_LABEL.map((m, idx) => `<option value="${idx + 1}" ${String(idx + 1) === String(state.mes) ? 'selected' : ''}>${m}</option>`).join('')}
              </select>
            </div>
          </div>

          ${!dash.puntaje ? `
            <div class="dash-empty">
              <div class="ico">📊</div>
              <div class="msg">Todavía no hay auditorías de tipo ${TIPO_LABEL[state.tipo]} para ${esc(segmentadorTxt)}</div>
              <div class="sub">En cuanto se cargue la primera, este panel se completa solo.</div>
            </div>
          ` : `
            <div class="dash-grid">
              <div class="dash-card">
                <h3>Radar 5S</h3>
                <div class="cap">Promedio de ${dash.puntaje.n} auditoría${dash.puntaje.n === 1 ? '' : 's'} · % por categoría</div>
                ${generateRadarSVG(dash.radar)}
              </div>
              <div class="dash-card">
                <h3>Puntaje total</h3>
                <div class="cap">Promedio vs. objetivo del mes actual</div>
                <div style="display:flex; align-items:baseline; gap:10px; margin-top:18px;">
                  <div style="font-family:'Inter'; font-weight:800; font-size:64px; color:var(--brand);">${dash.puntaje.promedio.toFixed(1)}</div>
                  <div style="color:var(--ink-muted); font-size:15px;">/ 100</div>
                </div>
                ${dash.puntaje.objetivo_mes_actual !== null ? statusPill(dash.puntaje.promedio, dash.puntaje.objetivo_mes_actual) : ''}
                <div style="margin-top:22px; display:flex; flex-direction:column; gap:10px;">
                  <div style="display:flex; justify-content:space-between; font-size:13px;"><span style="color:var(--ink-muted)">Auditorías promediadas</span><b>${dash.puntaje.n}</b></div>
                  <div style="display:flex; justify-content:space-between; font-size:13px;"><span style="color:var(--ink-muted)">Período</span><b>${dash.puntaje.desde === dash.puntaje.hasta ? dash.puntaje.desde : `${dash.puntaje.desde} → ${dash.puntaje.hasta}`}</b></div>
                  ${dash.puntaje.ultima ? `
                    <div style="border-top:1px solid var(--border); margin-top:4px; padding-top:10px; display:flex; flex-direction:column; gap:6px;">
                      <div style="display:flex; justify-content:space-between; font-size:12.5px;"><span style="color:var(--ink-muted)">Última auditoría (${dash.puntaje.ultima.fecha})</span><b>${dash.puntaje.ultima.puntaje}</b></div>
                      <div style="display:flex; justify-content:space-between; font-size:12.5px;"><span style="color:var(--ink-muted)">Responsable</span><b>${esc(dash.puntaje.ultima.responsable || '—')}</b></div>
                    </div>
                  ` : ''}
                </div>
              </div>
              <div class="dash-card full">
                <h3>Evolución — Objetivo vs. Auditado</h3>
                <div class="cap">Año ${dash.anio_evolucion}${state.anio === 'todos' ? ' (año más reciente con datos — elegí un año puntual para ver otro)' : ''}</div>
                ${dash.evolucion.every((m) => m.objetivo === null) ? emptyStateHtml('📈', 'Sin objetivo mensual definido', 'Cargá los objetivos en monthly_targets para este tipo.') : generateEvolucionSVG(dash.evolucion)}
                <div class="legend">
                  <span class="sw"><span class="ln" style="background:var(--brand);"></span> Auditado</span>
                  <span class="sw"><span class="ln" style="background:var(--ink-muted); border-top:2px dashed var(--ink-muted); height:0;"></span> Objetivo del mes</span>
                </div>
              </div>
              ${state.tipo === 'planta' ? `
                <div class="dash-card full">
                  <h3>Comparativo por sector</h3>
                  <div class="cap">Promedio de cada sector${dash.objetivo_mes_actual !== null ? ` vs. objetivo (${dash.objetivo_mes_actual})` : ''}</div>
                  ${dash.comparativo.length ? generateComparativoSVG(dash.comparativo, dash.objetivo_mes_actual) : emptyStateHtml('📊', 'Sin datos por sector todavía', '')}
                  <div class="legend">
                    <span class="sw"><span class="dot" style="background:var(--good);"></span> Cumple objetivo</span>
                    <span class="sw"><span class="dot" style="background:var(--warning);"></span> Cerca (dentro de 10 pts)</span>
                    <span class="sw"><span class="dot" style="background:var(--critical);"></span> Atención</span>
                  </div>
                </div>
                <div class="dash-card full">
                  <h3>Comparativo por UET</h3>
                  <div class="cap">Promedio de cada UET${dash.objetivo_mes_actual !== null ? ` vs. objetivo (${dash.objetivo_mes_actual})` : ''}</div>
                  ${dash.comparativo_uet.length ? generateComparativoSVG(dash.comparativo_uet, dash.objetivo_mes_actual) : emptyStateHtml('📊', 'Sin datos por UET todavía', '')}
                </div>
                <div class="dash-card full">
                  <h3>Comparativo por planta</h3>
                  <div class="cap">Promedio de cada planta${dash.objetivo_mes_actual !== null ? ` vs. objetivo (${dash.objetivo_mes_actual})` : ''}</div>
                  ${dash.comparativo_planta.length ? generateComparativoSVG(dash.comparativo_planta, dash.objetivo_mes_actual) : emptyStateHtml('📊', 'Sin datos por planta todavía', '')}
                </div>
              ` : ''}
            </div>
          `}
        </div>
      </div>
    `;

    document.getElementById('d-tipo').addEventListener('change', (e) => {
      state.tipo = e.target.value; state.plantaId = ''; state.uetId = ''; state.uetSectorId = ''; render();
    });
    const dPlanta = document.getElementById('d-planta');
    if (dPlanta) dPlanta.addEventListener('change', (e) => { state.plantaId = e.target.value; state.uetId = ''; state.uetSectorId = ''; render(); });
    const dUet = document.getElementById('d-uet');
    if (dUet) dUet.addEventListener('change', (e) => { state.uetId = e.target.value; state.uetSectorId = ''; render(); });
    const dSector = document.getElementById('d-sector');
    if (dSector) dSector.addEventListener('change', (e) => { state.uetSectorId = e.target.value; render(); });
    document.getElementById('d-anio').addEventListener('change', (e) => { state.anio = e.target.value; render(); });
    document.getElementById('d-mes').addEventListener('change', (e) => { state.mes = e.target.value; render(); });
  }

  function statusPill(actual, objetivo) {
    const diff = actual - objetivo;
    const cls = diff >= 0 ? 'good' : diff >= -10 ? 'warning' : 'critical';
    const txt = diff >= 0 ? `cumple objetivo (${objetivo})` : diff >= -10 ? `cerca del objetivo (${objetivo})` : `lejos del objetivo (${objetivo})`;
    return `<span class="status-pill ${cls}" style="margin-top:6px;">● ${txt}</span>`;
  }

  await safeRun(render, 'No se pudo cargar el dashboard');
}

// ===========================================================================
// Screen · Indicadores de Competencia (competencia anual entre sectores y
// subsectores — totalmente aparte del Dashboard habitual, ver GET /competencia.
// Se cargan ~3 auditorías por año, eligiendo "🏆 Competencia" en Selección.)
// ===========================================================================
async function viewCompetencia(routeParams) {
  setNav([{ label: 'Auditorías 5S', href: '/' }, { label: 'Competencia', href: '/competencia' }]);
  root.innerHTML = loadingHtml();

  const state = {
    tipo: routeParams.get('tipo') || 'planta',
    anio: routeParams.get('anio') || 'todos',
    subsector: routeParams.get('subsector') || '',
  };

  async function render() {
    const ind = await api.competencia({
      tipo: state.tipo,
      ...(state.anio !== 'todos' ? { anio: state.anio } : {}),
      ...(state.subsector ? { subsector: state.subsector } : {}),
    });

    const segmentadorTxt = [
      state.anio !== 'todos' ? state.anio : null,
      state.subsector || null,
    ].filter(Boolean).join(' · ') || 'todos los años y subsectores';

    root.innerHTML = `
      <div class="card">
        <div class="card-head">
          <div>
            <h2>🏆 Indicadores de Competencia</h2>
            <div class="sub">Competencia anual entre sectores y subsectores — no se mezcla con el Dashboard habitual</div>
          </div>
          <div class="btn-row no-print">
            <button class="btn btn-secondary" id="btn-imprimir-indicadores">🖨 Imprimir indicadores</button>
          </div>
        </div>
        <div class="card-body">
          <div class="dash-filters no-print">
            <div class="field">
              <label>Tipo</label>
              <select id="c-tipo">
                ${['planta', 'panol', 'oficina'].map((t) => `<option value="${t}" ${state.tipo === t ? 'selected' : ''}>${TIPO_LABEL[t]}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Año</label>
              <select id="c-anio">
                <option value="todos" ${state.anio === 'todos' ? 'selected' : ''}>Todos</option>
                ${(ind.anios_disponibles || []).map((a) => `<option value="${a}" ${String(a) === String(state.anio) ? 'selected' : ''}>${a}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Subsector</label>
              <select id="c-subsector">
                <option value="">Todos</option>
                ${(ind.subsectores_disponibles || []).map((s) => `<option value="${esc(s)}" ${state.subsector === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="print-title" style="display:none;">
            <h2 style="margin-bottom:2px;">Indicadores de Competencia — ${TIPO_LABEL[state.tipo]}</h2>
            <div class="sub" style="margin-bottom:16px;">${esc(segmentadorTxt)}</div>
          </div>

          ${!ind.puntaje ? `
            <div class="dash-empty">
              <div class="ico">🏆</div>
              <div class="msg">Todavía no hay auditorías de competencia para ${esc(segmentadorTxt)}</div>
              <div class="sub">Se cargan igual que una auditoría normal, eligiendo "🏆 Competencia" en Selección.</div>
            </div>
          ` : `
            <div class="dash-grid">
              <div class="dash-card">
                <h3>Radar 5S</h3>
                <div class="cap">Promedio de ${ind.puntaje.n} auditoría${ind.puntaje.n === 1 ? '' : 's'} de competencia · % por categoría</div>
                ${generateRadarSVG(ind.radar)}
              </div>
              <div class="dash-card">
                <h3>Puntaje total</h3>
                <div class="cap">Promedio entre las auditorías de competencia filtradas</div>
                <div style="display:flex; align-items:baseline; gap:10px; margin-top:18px;">
                  <div style="font-family:'Inter'; font-weight:800; font-size:64px; color:var(--brand);">${ind.puntaje.promedio.toFixed(1)}</div>
                  <div style="color:var(--ink-muted); font-size:15px;">/ 100</div>
                </div>
                <div style="margin-top:22px; display:flex; flex-direction:column; gap:10px;">
                  <div style="display:flex; justify-content:space-between; font-size:13px;"><span style="color:var(--ink-muted)">Auditorías promediadas</span><b>${ind.puntaje.n}</b></div>
                  <div style="display:flex; justify-content:space-between; font-size:13px;"><span style="color:var(--ink-muted)">Período</span><b>${ind.puntaje.desde === ind.puntaje.hasta ? ind.puntaje.desde : `${ind.puntaje.desde} → ${ind.puntaje.hasta}`}</b></div>
                </div>
              </div>
              <div class="dash-card full">
                <h3>Comparativo por subsector</h3>
                <div class="cap">Promedio de puntaje total de cada subsector en competencia</div>
                ${ind.comparativo_subsector.length ? generateComparativoSVG(ind.comparativo_subsector, null) : emptyStateHtml('📊', 'Sin datos por subsector todavía', '')}
              </div>
            </div>
          `}
        </div>
      </div>
    `;

    document.getElementById('c-tipo').addEventListener('change', (e) => { state.tipo = e.target.value; state.subsector = ''; render(); });
    document.getElementById('c-anio').addEventListener('change', (e) => { state.anio = e.target.value; render(); });
    document.getElementById('c-subsector').addEventListener('change', (e) => { state.subsector = e.target.value; render(); });
    document.getElementById('btn-imprimir-indicadores').addEventListener('click', () => {
      // Vista de impresión del navegador: se muestra un título fijo (con el
      // segmentador elegido) solo durante la impresión, y el resto de la UI
      // (nav, filtros, botones) se oculta vía CSS (@media print / .no-print).
      const titulo = document.querySelector('.print-title');
      titulo.style.display = 'block';
      window.print();
      titulo.style.display = 'none';
    });
  }

  await safeRun(render, 'No se pudieron cargar los indicadores de competencia');
}

// ===========================================================================
// Screen · Layouts 5S (recordatorio visual mensual por sector — ver GET
// /layouts). Arma un tablero zonificado por UET/grupo a partir del mismo
// catálogo real que ya usan las auditorías de planta: cada sector es un
// mosaico coloreado según el resultado del mes elegido (verde/amarillo/rojo
// contra el objetivo, igual que el Dashboard) o gris rayado si todavía no
// tiene auditoría cargada ese mes — el recordatorio pedido. No traza el
// plano en píxeles como el PDF de referencia, pero agrupa y colorea cada
// sector/UET/subgrupo tal como está cargado hoy en la base, así que se
// actualiza solo si el catálogo cambia (sin tocar código).
// ===========================================================================
async function viewLayouts(routeParams) {
  setNav([{ label: 'Auditorías 5S', href: '/' }, { label: 'Layouts 5S', href: '/layouts' }]);
  root.innerHTML = loadingHtml();

  const catalogos = await getCatalogos();
  const plantas = catalogos.plantas || [];
  const hoy = new Date();

  const state = {
    plantaId: routeParams.get('planta_id') || String((plantas[0] || {}).id || ''),
    anio: Number(routeParams.get('anio')) || hoy.getFullYear(),
    mes: Number(routeParams.get('mes')) || hoy.getMonth() + 1,
  };

  async function render() {
    if (!state.plantaId) {
      root.innerHTML = `<div class="card"><div class="card-body">${emptyStateHtml('🗺', 'No hay plantas cargadas', 'Cargá al menos una planta en el catálogo para usar esta pantalla.')}</div></div>`;
      return;
    }

    const planta = plantas.find((p) => String(p.id) === String(state.plantaId));
    const data = await api.layouts({ planta_id: state.plantaId, anio: state.anio, mes: state.mes });
    // Si todavía no se cargó el objetivo del mes en monthly_targets, se usa
    // 75/100 como referencia (el mismo valor fijo que trae el plano en papel).
    const objetivo = data.objetivo ?? 75;
    const porSector = new Map((data.sectores || []).map((s) => [String(s.uet_sector_id), s]));
    const todosLosSectores = planta.uet_sectores || [];

    function estadoDe(sectorId) {
      const row = porSector.get(String(sectorId));
      if (!row || !row.cantidad) return { cls: 'pendiente', txt: 'Sin auditar este mes' };
      const diff = row.promedio - objetivo;
      const cls = diff >= 0 ? 'good' : diff >= -10 ? 'warning' : 'critical';
      const extra = row.cantidad > 1 ? ` (prom. de ${row.cantidad})` : '';
      return { cls, txt: `${row.promedio.toFixed(1)} / ${objetivo}${extra}` };
    }

    const pendientes = todosLosSectores.filter((s) => {
      const row = porSector.get(String(s.id));
      return !row || !row.cantidad;
    });

    function tileHtml(sector) {
      const estado = estadoDe(sector.id);
      const href = `#/historial?tipo=planta&planta_id=${planta.id}&uet_sector_id=${sector.id}`;
      return `<a class="layout-sector-tile status-${estado.cls}" href="${href}" title="Ver historial de ${esc(sector.nombre)}">
        <span class="nombre">${esc(sector.nombre)}</span>
        <span class="dato">${esc(estado.txt)}</span>
      </a>`;
    }

    function panelHtml(uet) {
      const sectoresDeUet = todosLosSectores.filter((s) => s.uet_id === uet.id);
      if (!sectoresDeUet.length) return '';
      const sinGrupo = sectoresDeUet.filter((s) => !s.grupo_id);
      const clusters = (uet.grupos || [])
        .map((g) => ({ g, sectores: sectoresDeUet.filter((s) => s.grupo_id === g.id) }))
        .filter((c) => c.sectores.length);
      return `
        <div class="layout-uet-panel">
          <div class="uet-head">${esc(uet.nombre)}</div>
          <div class="uet-body">
            ${clusters.map((c) => `
              <div class="layout-grupo">
                <div class="grupo-label">${esc(c.g.nombre)}</div>
                <div class="tiles">${c.sectores.map(tileHtml).join('')}</div>
              </div>
            `).join('')}
            ${sinGrupo.length ? `<div class="layout-sueltos"><div class="tiles">${sinGrupo.map(tileHtml).join('')}</div></div>` : ''}
          </div>
        </div>
      `;
    }

    const uets = (planta.uets || []).slice().sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));

    root.innerHTML = `
      <div class="card">
        <div class="card-head">
          <div>
            <h2>🗺 Layouts 5S</h2>
            <div class="sub">Plano zonificado por UET y sector, coloreado según el resultado del mes — para detectar de un vistazo qué sectores todavía no se auditaron</div>
          </div>
          <div class="btn-row">
            <a href="#/dashboard" class="btn btn-secondary" style="text-decoration:none;">Ver Dashboard →</a>
          </div>
        </div>
        <div class="card-body">
          <div class="dash-filters">
            <div class="field">
              <label>Planta</label>
              <select id="ly-planta">
                ${plantas.map((p) => `<option value="${p.id}" ${String(p.id) === String(state.plantaId) ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Año</label>
              <select id="ly-anio">
                ${[hoy.getFullYear(), hoy.getFullYear() - 1, hoy.getFullYear() - 2].map((a) => `<option value="${a}" ${a === state.anio ? 'selected' : ''}>${a}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Mes</label>
              <select id="ly-mes">
                ${MES_LABEL.map((m, idx) => `<option value="${idx + 1}" ${idx + 1 === state.mes ? 'selected' : ''}>${m}</option>`).join('')}
              </select>
            </div>
            <div class="hint">Objetivo del mes: <b>${objetivo}</b>/100${data.objetivo === null ? ' (sin objetivo cargado — se usa 75 de referencia)' : ''}</div>
          </div>

          ${pendientes.length ? `
            <div class="layout-resumen pendiente">⚠ ${pendientes.length} de ${todosLosSectores.length} sectores todavía sin auditar en ${MES_LABEL[state.mes - 1]} ${state.anio}</div>
          ` : `
            <div class="layout-resumen ok">✅ Todos los sectores de ${esc(planta.nombre)} ya tienen auditoría cargada en ${MES_LABEL[state.mes - 1]} ${state.anio}</div>
          `}

          <div class="layout-plan">
            ${uets.map(panelHtml).join('') || emptyStateHtml('🗺', 'Sin UET cargadas para esta planta', '')}
          </div>

          <div class="layout-legend">
            <span class="sw"><span class="dot" style="background:var(--good);"></span> Cumple objetivo</span>
            <span class="sw"><span class="dot" style="background:var(--warning);"></span> Cerca (dentro de 10 pts)</span>
            <span class="sw"><span class="dot" style="background:var(--critical);"></span> Por debajo del objetivo</span>
            <span class="sw"><span class="dot" style="background:var(--surface-sunken); border:1px solid var(--border);"></span> Sin auditar este mes</span>
          </div>
        </div>
      </div>
    `;

    document.getElementById('ly-planta').addEventListener('change', (e) => { state.plantaId = e.target.value; render(); });
    document.getElementById('ly-anio').addEventListener('change', (e) => { state.anio = Number(e.target.value); render(); });
    document.getElementById('ly-mes').addEventListener('change', (e) => { state.mes = Number(e.target.value); render(); });
  }

  await safeRun(render, 'No se pudo cargar la pantalla de Layouts 5S');
}

// ===========================================================================
// Screen · Plan de Acción (independiente de la solapa de Evaluación)
// ===========================================================================
const ESTADO_LABEL = { abierta: 'Abierta', en_proceso: 'En proceso', cerrada: 'Cerrada' };

async function viewPlanAccion(routeParams) {
  setNav([{ label: 'Auditorías 5S', href: '/' }, { label: 'Plan de Acción', href: '/plan-accion' }]);
  root.innerHTML = loadingHtml();

  const catalogos = await getCatalogos();
  const state = {
    estado: routeParams.get('estado') || '',
    tipo: routeParams.get('tipo') || '',
    plantaId: routeParams.get('planta_id') || '',
    uetId: routeParams.get('uet_id') || '',
    uetSectorId: routeParams.get('uet_sector_id') || '',
    auditId: routeParams.get('audit_id') || '',
    anio: routeParams.get('anio') || '',
    mes: routeParams.get('mes') || '',
  };

  async function render() {
    const params = {
      ...(state.estado ? { estado: state.estado } : {}),
      ...(state.tipo ? { audit_type: state.tipo } : {}),
      ...(state.plantaId ? { planta_id: state.plantaId } : {}),
      ...(state.uetId ? { uet_id: state.uetId } : {}),
      ...(state.uetSectorId ? { uet_sector_id: state.uetSectorId } : {}),
      ...(state.auditId ? { audit_id: state.auditId } : {}),
      ...(state.anio ? { anio: state.anio } : {}),
      ...(state.mes ? { mes: state.mes } : {}),
    };
    const lista = await api.listarPlanAccion(params);
    const plantaSel = catalogos.plantas.find((p) => String(p.id) === state.plantaId);
    const anioActualPA = new Date().getFullYear();
    const aniosPlanAccion = [anioActualPA, anioActualPA - 1, anioActualPA - 2, anioActualPA - 3];

    root.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h2>Plan de Acción</h2>
          <div class="sub">Acciones correctivas — sugeridas por IA y cargadas a mano, de todas las auditorías</div>
        </div>
        <div class="card-body">
          ${state.auditId ? `
            <div class="lead" style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:16px;">
              <span>Mostrando solo las acciones de la auditoría <b>#${esc(state.auditId)}</b></span>
              <button class="btn-link" id="btn-quitar-filtro-audit">Ver todas →</button>
            </div>
          ` : ''}
          <div class="plan-filters">
            <div class="field">
              <label>Estado</label>
              <select id="pf-estado">
                <option value="">Todos</option>
                ${Object.entries(ESTADO_LABEL).map(([v, l]) => `<option value="${v}" ${state.estado === v ? 'selected' : ''}>${l}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Tipo</label>
              <select id="pf-tipo">
                <option value="">Todos</option>
                ${['planta', 'panol', 'oficina'].map((t) => `<option value="${t}" ${state.tipo === t ? 'selected' : ''}>${TIPO_LABEL[t]}</option>`).join('')}
              </select>
            </div>
            <!-- Planta/UET/Sector quedan siempre visibles (no sólo con Tipo=Planta):
                 así un jefe de UET puede ir directo a "su" sector sin tener que
                 elegir Tipo primero — igual que puede combinarlo con Estado/Año/Mes. -->
            <div class="field">
              <label>Planta</label>
              <select id="pf-planta">
                <option value="">Todas</option>
                ${catalogos.plantas.map((p) => `<option value="${p.id}" ${state.plantaId === String(p.id) ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>UET</label>
              <select id="pf-uet" ${state.plantaId ? '' : 'disabled'}>
                <option value="">${state.plantaId ? 'Todas' : 'Elegí primero la planta'}</option>
                ${(plantaSel?.uets || []).map((u) => `<option value="${u.id}" ${state.uetId === String(u.id) ? 'selected' : ''}>${esc(u.nombre)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Sector</label>
              <select id="pf-sector" ${state.plantaId ? '' : 'disabled'}>
                <option value="">${state.plantaId ? 'Todos' : 'Elegí primero la planta'}</option>
                ${(plantaSel?.uet_sectores || []).filter((s) => !state.uetId || s.uet_id === Number(state.uetId)).map((s) => `<option value="${s.id}" ${state.uetSectorId === String(s.id) ? 'selected' : ''}>${esc(s.nombre)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Año</label>
              <select id="pf-anio">
                <option value="">Todos</option>
                ${aniosPlanAccion.map((a) => `<option value="${a}" ${state.anio === String(a) ? 'selected' : ''}>${a}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Mes</label>
              <select id="pf-mes">
                <option value="">Todos</option>
                ${MES_LABEL.map((m, idx) => `<option value="${idx + 1}" ${state.mes === String(idx + 1) ? 'selected' : ''}>${m}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="plan-count">${lista.length} ${lista.length === 1 ? 'acción' : 'acciones'}</div>

          ${lista.length ? `
            <div style="overflow-x:auto;">
              <table class="plan-table">
                <thead>
                  <tr>
                    <th>Auditoría</th><th>Ítem</th><th>Origen</th><th>Descripción</th>
                    <th>Responsable</th><th>Vence</th><th>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  ${lista.map((a) => `
                    <tr data-accion="${a.id}">
                      <td>
                        <a href="#/auditoria/${a.audit_id}/evaluacion" style="color:var(--brand-strong); font-weight:600; text-decoration:none;">${a.audit_fecha}</a>
                        <div class="ubic">${esc([TIPO_LABEL[a.audit_type], a.planta_nombre, a.sector_nombre].filter(Boolean).join(' · ') || '—')}${a.es_diagnostico ? ' · 📝' : ''}</div>
                      </td>
                      <td>${esc(a.item_nombre || '—')}</td>
                      <td><span class="accion-origen ${a.origen}">${a.origen === 'ia' ? '🤖 IA' : '✋ Manual'}</span></td>
                      <td class="desc-cell">${esc(a.descripcion)}</td>
                      <td>${esc(a.responsable || '—')}</td>
                      <td>${a.fecha_compromiso || '—'}</td>
                      <td>
                        <select class="accion-estado" data-accion="${a.id}">
                          ${Object.entries(ESTADO_LABEL).map(([v, l]) => `<option value="${v}" ${a.estado === v ? 'selected' : ''}>${l}</option>`).join('')}
                        </select>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : emptyStateHtml('✅', 'No hay acciones con estos filtros', 'Cuando una auditoría puntúe un ítem en 0 o 1, la IA va a sugerir una acción acá.')}
        </div>
      </div>
    `;

    const btnQuitar = document.getElementById('btn-quitar-filtro-audit');
    if (btnQuitar) btnQuitar.addEventListener('click', () => { state.auditId = ''; render(); });

    document.getElementById('pf-estado').addEventListener('change', (e) => { state.estado = e.target.value; render(); });
    document.getElementById('pf-tipo').addEventListener('change', (e) => {
      state.tipo = e.target.value; state.plantaId = ''; state.uetId = ''; state.uetSectorId = ''; render();
    });
    const pfPlanta = document.getElementById('pf-planta');
    if (pfPlanta) pfPlanta.addEventListener('change', (e) => { state.plantaId = e.target.value; state.uetId = ''; state.uetSectorId = ''; render(); });
    const pfUet = document.getElementById('pf-uet');
    if (pfUet) pfUet.addEventListener('change', (e) => { state.uetId = e.target.value; state.uetSectorId = ''; render(); });
    const pfSector = document.getElementById('pf-sector');
    if (pfSector) pfSector.addEventListener('change', (e) => { state.uetSectorId = e.target.value; render(); });
    document.getElementById('pf-anio').addEventListener('change', (e) => { state.anio = e.target.value; render(); });
    document.getElementById('pf-mes').addEventListener('change', (e) => { state.mes = e.target.value; render(); });

    document.querySelectorAll('.plan-table .accion-estado').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const accionId = Number(sel.dataset.accion);
        const estado = sel.value;
        await safeRun(async () => {
          const body = { estado };
          if (estado === 'cerrada') body.fecha_cierre = hoyISO();
          await api.actualizarAccion(accionId, body);
          toast('Acción actualizada');
          render();
        }, 'No se pudo actualizar la acción');
      });
    });
  }

  await safeRun(render, 'No se pudo cargar el plan de acción');
}

// ===========================================================================
// Screen 5 · Informe
// ===========================================================================
async function viewInforme(auditId) {
  setNav([{ label: 'Auditorías 5S', href: '/' }, { label: 'Informe', href: `/auditoria/${auditId}/informe` }]);
  root.innerHTML = loadingHtml();

  const [auditRaw, catalogos] = await Promise.all([api.obtenerAuditoria(auditId), getCatalogos()]);
  const audit = resolveNombres(auditRaw, catalogos);

  const SCORE_COL = { 0: 0, 1: 1, 3: 2, 5: 3 };
  const TITLES = { planta: 'AUDITORÍA 5S - PLANTA', panol: 'AUDITORÍA 5S - PAÑOL', oficina: 'AUDITORÍA 5S - OFICINAS' };
  // Competencia: el encabezado se completó a mano (comp_*), no viene del
  // catálogo — se arma "Planta · UET" y "Sector · Subsector" para no perder
  // el subsector en la réplica exacta de la Hoja 1 (que no tiene fila propia).
  const plantaTxt = audit.es_competencia
    ? [audit.comp_planta, audit.comp_uet].filter(Boolean).join(' · ')
    : (audit.planta_nombre || audit.area_nombre || '—');
  const sectorTxt = audit.es_competencia
    ? [audit.comp_sector, audit.comp_subsector].filter(Boolean).join(' · ')
    : (audit.uet_sector_nombre || audit.sector_nombre || '—');

  // hasAny / radarAuditoria: se calculan una sola vez acá (antes estaban
  // sólo dentro de tabla()) porque la vista imprimible de "🖨 Imprimir
  // informe" también los necesita, para el encabezado y el radar 5S.
  const hasAny = audit.categorias.some((c) => c.items.some((it) => it.score !== null && it.score !== undefined));
  // Mismo cálculo que hace el backend para el radar del Dashboard
  // (AVG(100*logrado/maximo), maximo=5 por ítem) pero para esta única
  // auditoría en vez de promediar varias.
  const radarAuditoria = audit.categorias.map((cat) => {
    const known = cat.items.every((it) => it.score !== null && it.score !== undefined);
    const maxPts = cat.items.length * 5;
    const logrado = cat.items.reduce((s, it) => s + (it.score || 0), 0);
    return { tag: cat.tag, pct: known && maxPts ? Math.round((100 * logrado) / maxPts) : null };
  });

  function tabla() {
    const rows = [];
    rows.push(`<tr class="xls-banner"><td colspan="7">${TITLES[audit.audit_type]}${audit.es_competencia ? ' — COMPETENCIA' : ''}${audit.es_diagnostico ? ' — DIAGNÓSTICO' : ''}</td></tr>`);
    rows.push(`<tr><td colspan="2" class="xls-field-label">FECHA</td><td colspan="2" class="xls-field-value">${audit.fecha}</td><td class="xls-field-label">EVALUADOR</td><td colspan="2" class="xls-field-value">${esc(audit.evaluador)}</td></tr>`);
    rows.push(`<tr><td colspan="2" class="xls-field-label">PLANTA</td><td colspan="2" class="xls-field-value">${esc(plantaTxt || '—')}</td><td class="xls-field-label">SUPERVISOR - LÍDER</td><td colspan="2" class="xls-field-value">${esc(audit.supervisor_lider || '—')}</td></tr>`);
    rows.push(`<tr><td colspan="2" class="xls-field-label">SECTOR</td><td colspan="2" class="xls-field-value">${esc(sectorTxt || '—')}</td><td class="xls-field-label">JEFE - GERENTE</td><td colspan="2" class="xls-field-value">${esc(audit.jefe_gerente || '—')}</td></tr>`);
    rows.push(`<tr><td colspan="2" class="xls-field-label">TURNO</td><td colspan="2" class="xls-field-value">${esc(audit.turno || '—')}</td><td colspan="3" class="xls-field-value" style="background:#fff;border:none;"></td></tr>`);
    rows.push(`<tr class="xls-head-row"><td colspan="2">EVALUACIÓN</td><td colspan="5"></td></tr>`);
    rows.push(`<tr class="xls-head-row"><th style="width:26px;">&quot;S&quot;Nº</th><th style="min-width:220px;">ITEM EVALUADO</th><th style="min-width:190px;">0</th><th style="min-width:190px;">1</th><th style="min-width:190px;">3</th><th style="min-width:190px;">5</th><th style="width:60px;">PUNTOS</th></tr>`);

    for (const cat of audit.categorias) {
      cat.items.forEach((item, i) => {
        rows.push('<tr>');
        if (i === 0) rows.push(`<td class="xls-cat" rowspan="${cat.items.length}">${esc(cat.label)}<br>${esc(cat.sub)}</td>`);
        rows.push(`<td class="xls-item">${esc(item.nombre)}</td>`);
        const crits = [item.criterio_0, item.criterio_1, item.criterio_3, item.criterio_5];
        const selIdx = item.score !== null && item.score !== undefined ? SCORE_COL[item.score] : -1;
        crits.forEach((c, ci) => rows.push(`<td class="xls-crit${ci === selIdx ? ' sel' : ''}">${esc(c)}</td>`));
        rows.push(`<td class="xls-pts${selIdx >= 0 ? ' sel' : ''}">${item.score ?? '—'}</td>`);
        rows.push('</tr>');
      });
      const known = cat.items.every((it) => it.score !== null && it.score !== undefined);
      const subtotal = cat.items.reduce((s, it) => s + (it.score || 0), 0);
      rows.push(`<tr class="xls-subtotal"><td colspan="6">SUB-TOTAL &quot;${cat.tag}&quot;</td><td class="xls-pts">${known ? subtotal : '—'}</td></tr>`);
    }

    rows.push(`<tr class="xls-footer">
      <td colspan="2">PUNTAJE OBJETIVO:<br><span class="fval">${audit.puntaje_objetivo ?? '—'}</span></td>
      <td colspan="2">REVISIÓN: <span class="fval">${audit.revision ?? 1}</span><br>RESPONSABLE: <span class="fval">${esc(audit.responsable || audit.evaluador)}</span></td>
      <td colspan="2" class="total-label">PUNTAJE TOTAL</td><td class="total-val">${hasAny ? audit.puntaje_total : '—'}</td>
    </tr>`);

    return `<table class="xls-sheet${hasAny ? '' : ' xls-blank'}">${rows.join('')}</table>`;
  }

  const fotos = audit.categorias.flatMap((c) => c.items.flatMap((it) => (it.fotos || []).map((f) => ({ ...f, item: it.nombre }))));
  const acciones = audit.categorias.flatMap((c) => c.items.flatMap((it) => (it.acciones || []).map((a) => ({ ...a, item_nombre: it.nombre, cat_tag: c.tag }))));

  // Vista imprimible (botón "🖨 Imprimir informe"): complementa al .xlsx —
  // no lo reemplaza. Muestra el encabezado, el radar 5S de ESTA auditoría
  // (calculado client-side con el mismo criterio que usa el backend para
  // el radar del Dashboard) y cada ítem puntuado con su comentario y sus
  // fotos insertadas en línea, para poder leerlo/imprimirlo de un vistazo
  // sin tener que abrir el Excel.
  function vistaImprimibleHtml() {
    return `
      <h2 style="margin-bottom:2px;">Informe 5S — ${TITLES[audit.audit_type]}</h2>
      <div class="sub" style="margin-bottom:4px;">${esc(plantaTxt || '—')} · ${esc(sectorTxt || '—')}</div>
      <div class="sub" style="margin-bottom:18px;">
        Fecha: ${audit.fecha} · Evaluador: ${esc(audit.evaluador || '—')}${hasAny ? ` · Puntaje: ${audit.puntaje_total} / ${audit.puntaje_objetivo ?? '—'}` : ''}${audit.es_competencia ? ' · 🏆 Competencia' : ''}${audit.es_diagnostico ? ' · 📝 Diagnóstico' : ''}
      </div>
      <div class="informe-print-radar">${generateRadarSVG(radarAuditoria)}</div>
      ${audit.categorias.map((cat) => `
        <h3 class="informe-print-cat">&quot;${esc(cat.tag)}&quot; — ${esc(cat.label)}</h3>
        ${cat.items.map((item) => `
          <div class="informe-print-item">
            <div class="informe-print-item-head">
              <b>${esc(item.nombre)}</b>
              <span class="informe-print-score">${item.score ?? '—'} / 5</span>
            </div>
            ${item.comentario ? `<div class="informe-print-comentario">${esc(item.comentario)}</div>` : ''}
            ${(item.fotos || []).length ? `
              <div class="informe-print-fotos">
                ${item.fotos.map((f) => `<img src="${api.urlFoto(f.url)}" alt="Foto — ${esc(item.nombre)}">`).join('')}
              </div>
            ` : ''}
          </div>
        `).join('')}
      `).join('')}
    `;
  }

  function tablaAcciones() {
    if (!acciones.length) {
      return `<div class="imprimible-note">Esta auditoría no generó acciones correctivas — todos los ítems puntuaron 3 o 5, o todavía no se cargó ninguna acción manual.</div>`;
    }
    return `
      <div style="overflow-x:auto;">
        <table class="plan-table">
          <thead>
            <tr><th>&quot;S&quot;</th><th>Ítem</th><th>Origen</th><th>Descripción</th><th>Responsable</th><th>Vence</th><th>Estado</th></tr>
          </thead>
          <tbody>
            ${acciones.map((a) => `
              <tr data-accion="${a.id}">
                <td>${esc(a.cat_tag)}</td>
                <td>${esc(a.item_nombre)}</td>
                <td><span class="accion-origen ${a.origen}">${a.origen === 'ia' ? '🤖 IA' : '✋ Manual'}</span></td>
                <td class="desc-cell">${esc(a.descripcion)}</td>
                <td>${esc(a.responsable || '—')}</td>
                <td>${a.fecha_compromiso || '—'}</td>
                <td>
                  <select class="accion-estado" data-accion="${a.id}">
                    ${Object.entries(ESTADO_LABEL).map(([v, l]) => `<option value="${v}" ${a.estado === v ? 'selected' : ''}>${l}</option>`).join('')}
                  </select>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  root.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div>
          <h2>Informe</h2>
          <div class="sub">${audit.es_competencia ? '🏆 Competencia anual · ' : ''}${audit.es_diagnostico ? '📝 Diagnóstico · ' : ''}Réplica exacta de la solapa "8. Auditoría 5S y KPI"</div>
        </div>
        <div class="btn-row no-print">
          <button class="btn btn-secondary" id="btn-imprimir-informe">🖨 Imprimir informe</button>
        </div>
      </div>
      <div class="card-body">
        <div class="no-print">
          <div class="imprimible-note"><b>Hoja 1</b> — este cuadro es el que exige la norma. Se genera 1:1 desde los datos cargados.</div>
          <div class="xls-wrap">${tabla()}</div>

          <h3 style="margin-top:24px;">Hoja 2 · Fotos</h3>
          <div class="photo-grid">
            ${fotos.length ? fotos.map((f) => `<div class="photo-tile" style="background-image:url('${api.urlFoto(f.url)}'); background-size:cover;"></div>`).join('') : `<div class="photo-tile">Sin fotos</div>`}
          </div>

          <h3 style="margin-top:24px;">Hoja 3 · Plan de Acción</h3>
          ${tablaAcciones()}

          <div class="informe-acciones">
            <button class="download-btn" id="btn-descargar">⭳ Descargar .xlsx</button>
            <button class="email-btn" id="btn-enviar-correo">✉ Enviar por correo</button>
          </div>
        </div>

        <div class="print-title" style="display:none;">${vistaImprimibleHtml()}</div>
      </div>
    </div>
  `;

  document.getElementById('btn-imprimir-informe').addEventListener('click', () => {
    // Mismo patrón que "🖨 Imprimir indicadores" en Competencia: se arma
    // una vista imprimible fija (.print-title) y se oculta el resto de la
    // UI (.no-print) sólo durante window.print(), vía @media print en CSS.
    const titulo = document.querySelector('.print-title');
    titulo.style.display = 'block';
    window.print();
    titulo.style.display = 'none';
  });

  document.querySelectorAll('.plan-table .accion-estado').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const accionId = Number(sel.dataset.accion);
      const estado = sel.value;
      await safeRun(async () => {
        const body = { estado };
        if (estado === 'cerrada') body.fecha_cierre = hoyISO();
        await api.actualizarAccion(accionId, body);
        toast('Acción actualizada');
      }, 'No se pudo actualizar la acción');
    });
  });

  document.getElementById('btn-descargar').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const original = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Generando… (incrusta las fotos, puede tardar unos segundos)';
    try {
      await safeRun(() => descargarInforme(audit), 'No se pudo generar el .xlsx');
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  });

  document.getElementById('btn-enviar-correo').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const original = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Generando…';
    try {
      await safeRun(() => descargarInforme(audit), 'No se pudo generar el .xlsx');

      const sector = sectorTxt || '—';
      const hasPuntaje = audit.categorias.some((c) => c.items.some((it) => it.score !== null && it.score !== undefined));
      const puntaje = hasPuntaje ? `${audit.puntaje_total} / ${audit.puntaje_objetivo ?? '—'}` : 'sin puntaje aún';

      const asunto = `Informe 5S - ${sector} - ${audit.fecha}`;
      const cuerpo =
        `Adjunto el informe de la Auditoría 5S del sector ${sector}, ` +
        `del día ${audit.fecha}. Puntaje: ${puntaje}.\n\n` +
        `⚠ Recordá adjuntar el archivo .xlsx que se acaba de descargar — ` +
        `este mail no lo adjunta automáticamente.`;

      const mailtoUrl = `mailto:?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
      window.location.href = mailtoUrl;
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  });
}

router();
