// Utilidades de interfaz. Todo el DOM se arma con h(): nunca innerHTML con datos del catálogo
// (los títulos y descripciones podrán venir de archivos subidos por el usuario).

const ESQUEMA_PELIGROSO = /^(?:javascript|vbscript|intent|filesystem|file):/i;
const esUrlPeligrosa = (v, k) => {
  if (typeof v !== 'string') return true;
  const limpio = v.replace(/[\u0000-\u0020]/g, '');
  if (ESQUEMA_PELIGROSO.test(limpio)) return true;
  if (/^data:/i.test(limpio))
    return (k === 'src' || k === 'poster')
      ? !/^data:image\/(?:png|jpe?g|gif|webp)[;,]/i.test(limpio)
      : true;
  return false;
};

function h(tag, attrs = {}, ...hijos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    const km = k.toLowerCase();
    if (km === 'class') { if (typeof v === 'string' || typeof v === 'number') el.className = v; }
    else if (km === 'style' && typeof v !== 'object') continue;
    else if (km === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) {
      if (sk.toLowerCase() === 'csstext') continue;
      if (typeof sv === 'string' && /url\s*\(\s*['"]?\s*(?:javascript|vbscript|data\s*:\s*text\/html)/i.test(sv)) continue;
      if (typeof sv === 'string' || typeof sv === 'number') el.style[sk] = sv;
    } }
    else if (km.startsWith('on') && typeof v === 'function') el.addEventListener(km.slice(2), v);
    // Un on* que no es función (string de datos) jamás va como atributo:
    // sería un manejador inline ejecutable.
    else if (/^on/i.test(k)) continue;
    else if (['href', 'src', 'poster', 'action', 'formaction', 'xlink:href', 'data',
      'background', 'cite', 'longdesc', 'manifest', 'code', 'codebase', 'archive',
      'classid', 'dynsrc', 'lowsrc', 'usemap', 'profile'].includes(km) && esUrlPeligrosa(v, km)) continue;
    else if (km === 'srcdoc' || km === 'ping'
      || (km === 'http-equiv' && typeof v === 'string' && v.trim().toLowerCase() === 'refresh')) continue;
    // srcset/imagesrcset: cualquier candidato con esquema peligroso o
    // data: no-raster tumba el atributo entero.
    else if ((km === 'srcset' || km === 'imagesrcset') && (typeof v !== 'string'
      || /(?:javascript|vbscript|intent|filesystem|file):/i.test(v.replace(/[\u0000-\u0020]/g, ''))
      || /data:(?!image\/(?:png|jpe?g|gif|webp)[;,])/i.test(v.replace(/[\u0000-\u0020]/g, '')))) continue;
    else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint' || v === true) {
      try { el.setAttribute(k, v === true ? '' : v); } catch { /* atributo inválido */ }
    }
  }
  for (const hijo of hijos.flat(Infinity)) {
    if (hijo == null || hijo === false) continue;
    if (hijo instanceof Node) { el.append(hijo); continue; }
    if (typeof hijo !== 'string' && typeof hijo !== 'number' && typeof hijo !== 'bigint') continue;
    el.append(document.createTextNode(String(hijo)));
  }
  return el;
}

// Trabajo que una recarga tiraría: subidas, grabaciones y archivos elegidos
// que solo viven en memoria. Cada módulo registra cómo saber si tiene algo; la
// actualización automática (app.js) espera a que nadie diga que sí.
const enMarcha = new Set();
const vigilarTrabajo = (hay) => { enMarcha.add(hay); };
globalThis.addEventListener?.('beforeunload', (ev) => { });

// Íconos (trazos de 24×24). Solo cadenas fijas de este archivo: es seguro usar innerHTML aquí.
const ICONOS = {
  skills: '<path d="m12 3 2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7Z"/>',
  cerrar: '<path d="M6 6l12 12M18 6 6 18"/>',
  rayo: '<path d="M13 2 4 14h7l-1 8 9-12h-7Z"/>',
  musica: '<path d="M9 18V5l10-2v12"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/>',
  dj: '<circle cx="7" cy="14" r="4.5"/><circle cx="7" cy="14" r="1.2"/><circle cx="17" cy="10" r="4.5"/><circle cx="17" cy="10" r="1.2"/><path d="M3 21h18"/>',
  resumen: '<path d="M6 16a6 6 0 0 1 12 0"/><path d="M12 5V3M4.9 8.9 3.5 7.5M19.1 8.9l1.4-1.4M3 20h18M7 16h10"/>',
};

function icono(nombre) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = Object.hasOwn(ICONOS, nombre) ? ICONOS[nombre] : '';
  return s;
}

const encURI = (s) => { try { return encodeURIComponent(s); } catch { return encodeURIComponent(String(s).replace(/[\uD800-\uDFFF]/g, '\uFFFD')); } };

function enfocarVerMas(contenedor, indice = 0) {
  if (!contenedor || typeof contenedor.querySelectorAll !== 'function') return;
  if (contenedor.hidden || contenedor.closest?.('[hidden]')) return;
  const util = (el) => !el.disabled && !el.hidden && el.type !== 'hidden'
    && !el.closest?.('[hidden], details:not([open])');
  const botones = [...contenedor.querySelectorAll('button')].filter((b) =>
    /^(Ver más|Mostrar más|Cargando)\b/.test((b.textContent || '').trim())
    && !b.hidden && !b.closest?.('[hidden], details:not([open])'));
  const utiles = botones.filter(util);
  const destino = utiles[indice] || utiles[0];
  if (destino) { destino.focus(); return; }
  if (botones.length) return;
  const enfocables = [...contenedor.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex="0"]')]
    .filter(util);
  const ultimo = enfocables[enfocables.length - 1];
  if (ultimo) { ultimo.focus(); return; }
  contenedor.tabIndex = -1;
  contenedor.focus();
}

function quitarAcentos(t) {
  return String(t ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/ς/g, 'σ').replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/œ/g, 'oe')
    .replace(/ø/g, 'o').replace(/đ/g, 'd').replace(/ł/g, 'l').replace(/þ/g, 'th');
}

const pilaDialogos = [];
function dialogoSuperior(excluir = null) {
  for (let i = pilaDialogos.length - 1; i >= 0; i--) {
    const d = pilaDialogos[i];
    if (d !== excluir && d.open && d.isConnected !== false) return d;
  }
  try {
    let mejor = null, mejorOrden = -1;
    for (const d of document.querySelectorAll?.('dialog[open]') || []) {
      if (d === excluir || d.isConnected === false) continue;
      const orden = Number(d.dataset?.ordenDialogo) || 0;
      if (orden >= mejorOrden) { mejor = d; mejorOrden = orden; }
    }
    return mejor;
  } catch { return null; }
}

function casaAviso() {
  try {
    const hoja = document.getElementById?.('sheetOverlay');
    if (hoja && !hoja.hidden && hoja.isConnected !== false) return hoja;
  } catch { /* sin DOM completo */ }
  return document.body;
}

let avisoConocido = null;
const soloTexto = (t) => (typeof t === 'string' ? t
  : (typeof t === 'number' || typeof t === 'bigint') ? String(t) : '');
function avisar(texto) { mostrarAviso(soloTexto(texto), null, 2200); }

function mostrarAviso(texto, accion, ms) {
  let a = document.getElementById('aviso') || avisoConocido;
  if (!a) {
    try {
      a = document.createElement('div');
      a.id = 'aviso'; a.setAttribute('role', 'status'); a.setAttribute('aria-live', 'polite');
      document.body.appendChild(a);
    } catch { return null; }
  }
  avisoConocido = a;
  try {
    for (const otro of document.querySelectorAll?.('#aviso') || [])
      if (otro !== a) { clearTimeout(otro._avisoTimer); otro.remove?.(); }
  } catch { /* sin DOM completo */ }
  try {
    const dlg = dialogoSuperior();
    const casa = dlg || casaAviso();
    if (casa && a.parentNode !== casa) {
      casa.appendChild(a);
      if (dlg) {
        const volver = () => {
          if (dlg.open) { dlg.addEventListener?.('close', volver, { once: true }); return; }
          if (a.parentNode === dlg) casaAviso()?.appendChild(a);
        };
        dlg.addEventListener?.('close', volver, { once: true });
      }
    }
  } catch { /* sin DOM completo: el aviso sigue donde estaba */ }
  a.textContent = texto;
  a.classList.toggle('con-accion', false);
  a.classList.add('ver');
  clearTimeout(a._avisoTimer);
  a._avisoTimer = setTimeout(() => a.classList.remove('ver'), ms);
  return a;
}

// Ctrl+Enter (⌘+Enter en Mac) guarda en cualquier formulario de la app.
globalThis.document?.addEventListener?.('keydown', (ev) => {
  if (ev.key !== 'Enter' || !(ev.ctrlKey || ev.metaKey) || ev.isComposing || ev.defaultPrevented || !ev.target.matches?.('input, textarea, select')) return;
  const guardar = ev.target.closest('form, .formulario, dialog:has(textarea)')?.querySelector('button[type="submit"], .boton.primario');
  if (guardar && !guardar.disabled) { ev.preventDefault(); guardar.click(); }
});

function tituloVista(titulo, subtitulo, ...extra) {
  return h('div', { class: 'titulo-vista' },
    h('div', {}, h('h1', {}, titulo), subtitulo && h('p', {}, subtitulo)),
    extra.length ? h('div', { class: 'acciones' }, extra) : null);
}

export { avisar, dialogoSuperior, encURI, enfocarVerMas, h, icono, quitarAcentos, tituloVista, vigilarTrabajo };
