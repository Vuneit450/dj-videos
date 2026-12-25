import { h, tituloVista, avisar, encURI, quitarAcentos, enfocarVerMas } from '../ui.js';
import { dj, VE, verVideoGlobal, reproducirAudioGlobal } from './dj.js';
import { leerJsonRespuesta, errorHttp } from '../datos.js';
import { esMusica } from './audios-locales.js';
import { seccionBorrar, seccionSubir } from './subir.js';

const CACHE_OFFLINE = 'dj-videos-offline-v1';
const MAX_ARCHIVO = 500 * 1024 * 1024;
const BLOQUE = 33;
const urlVideo = (v) => `${VE}/video/${encURI(v.id)}`;
const urlAudio = (v) => `${VE}/video/${encURI(v.id)}/audio`;
const urlMiniatura = (v) => `${VE}/miniatura/${encURI(v.id)}`;
const partesDe = (v) => (v?.soloAudio ? []
  : Array.isArray(v?.partes) && v.partes.length ? v.partes
    : [{ n: 1, tamano: v?.tamano ?? null }]);
const urlParte = (v, n) => (partesDe(v).length <= 1 ? urlVideo(v)
  : `${VE}/video/${encURI(v.id)}/parte/${n}`);
const urlSubtitulos = (v, n) => (partesDe(v).length <= 1
  ? `${VE}/video/${encURI(v.id)}/subtitulos`
  : `${VE}/video/${encURI(v.id)}/parte/${n}/subtitulos`);
const tieneSubtitulosParte = (v, n) => {
  if (!v || v.soloAudio) return false;
  const sinVoz = Array.isArray(v.subtitulosSinVozPartes) ? v.subtitulosSinVozPartes
    : (v.subtitulosSinVoz ? (v.subtitulosPartes || []) : []);
  if (sinVoz.includes(n)) return false;
  if (v.tieneSubtitulos) return true;
  return Array.isArray(v.subtitulosPartes) && v.subtitulosPartes.includes(n);
};
function clavesDe(v) {
  if (v.soloAudio) return [{ n: 'audio', url: urlAudio(v), tamano: v.tamano ?? null }];
  const claves = partesDe(v).map((p) => ({ n: p.n, url: urlParte(v, p.n), tamano: p.tamano ?? v.tamano ?? null }));
  if (v.tieneAudio) claves.push({ n: 'audio', url: urlAudio(v), tamano: v.tamanoAudio ?? null });
  for (const p of partesDe(v)) {
    if (tieneSubtitulosParte(v, p.n)) claves.push({ n: `subtitulos-${p.n}`, url: urlSubtitulos(v, p.n), tamano: null });
  }
  return claves;
}
const demasiadoGrande = (v) => clavesDe(v).some((c) => Number(c.tamano || 0) > MAX_ARCHIVO);

async function api(ruta, { metodo = 'GET', cuerpo } = {}) {
  let r;
  try {
    r = await fetch(`${VE}${ruta}`, {
      method: metodo, signal: AbortSignal.timeout(20000),
      headers: { 'x-dj-videos': '1', ...(cuerpo !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
    });
  } catch (e) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError')
      throw Object.assign(new Error('Tiempo agotado: el servidor no respondió.'), { timeout: true });
    throw e;
  }
  let datos;
  try { datos = await leerJsonRespuesta(r); }
  catch (e) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError')
      throw Object.assign(new Error('Tiempo agotado: el servidor no respondió.'), { timeout: true });
    throw e;
  }
  if (r.status === 401) {
    try { window.dispatchEvent(new CustomEvent('dj-sesion-caducada')); } catch { /* sin ventana */ }
    throw Object.assign(new Error('Sesión caducada: recarga la página para entrar de nuevo.'),
      { estado: 401, necesitaEntrar: true });
  }
  if (!r.ok) throw errorHttp(r.status, datos.error);
  return datos;
}

async function unaVez(btn, fn) {
  if (!btn || btn.disabled) return;
  const teniaFoco = document.activeElement === btn;
  btn.disabled = true;
  try { await fn(); } finally {
    btn.disabled = false;
    if (teniaFoco && btn.isConnected !== false
      && (!document.activeElement || document.activeElement === document.body
        || document.activeElement.isConnected === false))
      btn.focus({ preventScroll: true });
  }
}

const enVueloRecurso = new Set();
let focoEnEspera = null;
const claveVideo = (v) => `video:${v?.id}`;
function descriptorDe(el) {
  return { foco: el.getAttribute?.('data-ve-foco') || null,
    recurso: el.getAttribute?.('data-ve-recurso') || null,
    etiqueta: el.getAttribute?.('aria-label') || '',
    texto: (el.textContent || '').trim(), tag: el.tagName,
    chip: !!el.classList?.contains('ve-chip') };
}
function buscarEquivalente(raiz, desc) {
  const candidatos = raiz.querySelectorAll?.('button, select, input, a[href], summary') || [];
  return [...candidatos].find((el) => {
    if (desc.foco) return el.getAttribute('data-ve-foco') === desc.foco;
    if (desc.recurso)
      return el.getAttribute('data-ve-recurso') === desc.recurso
        && (el.getAttribute('aria-label') || '') === desc.etiqueta
        && (el.tagName === 'SELECT' || (el.textContent || '').trim() === desc.texto);
    if (el.tagName !== desc.tag || (el.getAttribute('aria-label') || '') !== desc.etiqueta)
      return false;
    const texto = (el.textContent || '').trim();
    // Chip de filtro: el conteo entre paréntesis cambia al repintar.
    return desc.chip ? texto.split(' (')[0] === desc.texto.split(' (')[0] : texto === desc.texto;
  });
}
function intentarFocoEnEspera() {
  if (!focoEnEspera) return;
  const activo = document.activeElement;
  if (activo && activo !== document.body && activo.isConnected) { focoEnEspera = null; return; }
  const destino = buscarEquivalente(document, focoEnEspera);
  if (!destino) { focoEnEspera = null; return; }
  if (destino.disabled) return; // sigue en vuelo: liberar reintenta
  focoEnEspera = null;
  try { destino.focus({ preventScroll: true }); } catch { destino.focus(); }
}
// Repintar recrea los nodos: si el foco estaba dentro, va al control
// equivalente (o queda en espera si sigue congelado por la guarda).
function conFoco(raiz, pintar) {
  const activo = document.activeElement;
  const desc = activo && raiz.contains?.(activo) ? descriptorDe(activo) : null;
  pintar();
  if (!desc) return;
  const ahora = document.activeElement;
  if (ahora && ahora !== document.body && ahora.isConnected) return;
  const destino = buscarEquivalente(raiz, desc);
  if (!destino) return;
  if (destino.disabled) { focoEnEspera = desc; return; }
  try { destino.focus({ preventScroll: true }); } catch { destino.focus(); }
}
const motivosAbiertos = new Set();
const titulosDesplegados = new Set();
let erroresAbiertos = false;
let descargasAbiertas = false;
function detalleMotivo(v, etiqueta) {
  return h('details', { class: 've-error-detalle', open: motivosAbiertos.has(v.id) || null,
    ontoggle: (e) => { if (e.target !== e.currentTarget) return; if (e.target.open) motivosAbiertos.add(v.id); else motivosAbiertos.delete(v.id); } },
    h('summary', { 'data-ve-foco': `motivo:${v.id}` }, etiqueta),
    h('p', {}, String(v.motivo)));
}

const lectoresRecurso = new Map(); // clave -> lectores en vuelo
function congelarRecurso(clave, si, tambienSecundario = true) {
  try {
    for (const el of document.querySelectorAll('[data-ve-recurso]'))
      if (el.getAttribute('data-ve-recurso') === clave
        || (tambienSecundario && el.getAttribute('data-ve-recurso2') === clave))
        el.disabled = si;
  } catch { /* sin documento: la guarda de reclamo sigue mandando */ }
}
function marcarRecurso(clave, el, clave2 = null) {
  if (!el) return el;
  el.setAttribute('data-ve-recurso', clave);
  if (clave2) el.setAttribute('data-ve-recurso2', clave2);
  // Nace congelado si su clave está en vuelo: primario con escritor o
  // lectores, secundario solo con escritor (con lectores puede operar).
  if (enVueloRecurso.has(clave) || lectoresRecurso.get(clave)
    || (clave2 && enVueloRecurso.has(clave2))) el.disabled = true;
  return el;
}
function reclamarRecursos(exclusivas = [], lecturas = []) {
  const ex = [...new Set(exclusivas)];
  const le = [...new Set(lecturas)].filter((c) => !ex.includes(c));
  if (ex.some((c) => enVueloRecurso.has(c) || lectoresRecurso.get(c))) return false;
  if (le.some((c) => enVueloRecurso.has(c))) return false;
  const activo = document.activeElement;
  if (activo && [...ex, ...le].some((c) => activo.getAttribute?.('data-ve-recurso') === c
    || activo.getAttribute?.('data-ve-recurso2') === c))
    focoEnEspera = descriptorDe(activo);
  for (const c of ex) { enVueloRecurso.add(c); congelarRecurso(c, true); }
  for (const c of le) {
    const antes = lectoresRecurso.get(c) || 0;
    lectoresRecurso.set(c, antes + 1);
    if (!antes) congelarRecurso(c, true, false);
  }
  return true;
}
function liberarRecursos(exclusivas = [], lecturas = []) {
  const ex = [...new Set(exclusivas)];
  const le = [...new Set(lecturas)].filter((c) => !ex.includes(c));
  for (const c of ex) { enVueloRecurso.delete(c); congelarRecurso(c, false); }
  for (const c of le) {
    const quedan = (lectoresRecurso.get(c) || 1) - 1;
    if (quedan > 0) lectoresRecurso.set(c, quedan);
    else { lectoresRecurso.delete(c); congelarRecurso(c, false, false); }
  }
  intentarFocoEnEspera();
}
async function conGuardaRecursos(exclusivas, lecturas, fn) {
  if (!reclamarRecursos(exclusivas, lecturas)) return false;
  try { await fn(); return true; } finally { liberarRecursos(exclusivas, lecturas); }
}
const conGuardaRecurso = (clave, fn) => conGuardaRecursos([clave], [], fn);

// ── Lista compartida Carpetas/Agregar/offline (una sola carga) ──
let listaCache = null; // {videos, carpetas, cuando}
let listaPromesa = null;
let listaSecuencia = 0;
async function cargarLista(forzar = false) {
  if (listaCache && !forzar) return listaCache;
  if (listaPromesa && !forzar) return listaPromesa;
  const miSecuencia = ++listaSecuencia;
  const promesa = (async () => {
    const datos = await api('/api/lista');
    if (!Array.isArray(datos.videos))
      throw Object.assign(new Error('El servidor respondió algo ilegible: reintenta en un momento.'), { ilegible: true });
    // Entradas que no son objeto (null en la lista) explotaban después
    // al pintar (v.estado / c.conteo / c.nombre de null) y la vista
    // quedaba a medias con un rechazo sin atrapar. Fuera al cargar.
    const esObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
    const fresca = {
      videos: Array.isArray(datos.videos) ? datos.videos.filter(esObjeto) : [],
      carpetas: Array.isArray(datos.carpetas)
        ? datos.carpetas.filter((c) => esObjeto(c) && typeof c.nombre === 'string') : [],
      cuando: Date.now(),
    };
    // Entrar/salir rápido con recargas solapadas: solo la última
    // respuesta manda; una vieja no resucita datos anteriores.
    if (miSecuencia === listaSecuencia) listaCache = fresca;
    return listaCache || fresca;
  })();
  listaPromesa = promesa;
  try { return await promesa; }
  finally { if (listaPromesa === promesa) listaPromesa = null; }
}

// La lista sin esperar a la red si ya hay copia: en memoria, guardada o,
// si no hay ninguna, la del servidor.
async function listaRapida() {
  if (listaCache) return listaCache;
  try {
    const hit = await (await caches.open(CACHE_OFFLINE)).match('/ve/api/lista');
    const datos = hit && await hit.json();
    // `conteos`: pedazo que dejaba la versión anterior, no la lista entera.
    if (Array.isArray(datos?.videos) && !datos.conteos && !('limite' in datos))
      return { videos: datos.videos.filter((v) => v && typeof v === 'object'), carpetas: [] };
  } catch { /* sin copia: red */ }
  return cargarLista();
}
// Para Escuchar: las canciones que suenan sin red y cuántas hay en total.
async function audiosGuardados() {
  const [{ videos }, mapa] = await Promise.all([listaRapida(), guardadosMapa()]);
  const musica = videos.filter(esMusica);
  return { total: musica.length, guardados: musica.filter((v) => mapa.get(v.id)?.has('audio')) };
}
function oirOffline(raiz, fn) {
  let montada = false;
  const oyente = (ligero) => {
    if (raiz.isConnected) montada = true;
    else if (montada) { offline.oyentes.delete(oyente); return; }
    fn(ligero);
  };
  oyente.esBanner = true;
  offline.oyentes.add(oyente);
}

function leerPausa() {
  try { return localStorage.getItem('dj-videos-offline-pausa') === 'si'; } catch { return false; }
}
const offline = {
  activo: false, hechos: 0, total: 0, bytes: 0, sinEspacio: false,
  fase: '', // '' | 'preparando' | 'guardando' | 'esperando-aviso'
  pendientesAviso: 0, avisoRevisadoEn: 0,
  oyentes: new Set(), cancelados: new Set(), fallos: new Map(),
  reproduciendo: new Set(), // elementos <audio>/<video> sonando
  prioritarias: new Set(), // urls de claves del ítem en reproducción
  enVuelo: new Map(), // url -> AbortController del guardado en curso
  esperas: new Set(), // resolvers esperando a que pare la reproducción
  prioritarioId: null, prioritarioTimer: null,
  guardando: new Map(), // url -> promesa (dedupe en vuelo)
  limpiando: null, // promesa de limpieza de duplicados
  deCopia: new Set(), // de lo que suena, lo que sale del aparato: no usa red
  pausado: leerPausa(), reintento: 0, reintentos: 0,
};
// ligero=true: solo repinta el banner (progreso por ítem); las vistas
// no re-enumeran la caché entera por cada canción guardada.
function avisarOffline(ligero = false) {
  for (const fn of offline.oyentes) {
    if (ligero && !fn.esBanner) continue;
    try { fn(ligero); } catch { /* vista cerrada */ }
  }
}
const offlineAceptado = () => {
  try {
    return localStorage.getItem('dj-videos-offline-aceptado') === 'si'
      || !!localStorage.getItem('dj-videos-offline-verificada');
  } catch { return false; }
};
const offlineDescartado = () => {
  try { return sessionStorage.getItem('dj-videos-offline-descartado') === 'si'; }
  catch { return false; }
};
// Lo que suena desde el aparato no compite por la red: no frena el guardado.
const hayReproduccion = () => [...offline.reproduciendo].some((el) => !offline.deCopia.has(el));
const detenido = () => !navigator.onLine || offline.sinEspacio || offline.pausado;
function despertarGuardado() {
  for (const res of offline.esperas) res();
  offline.esperas.clear();
}
// Puerta del re-guardado general: con reproducción en curso, una clave
// que no es del ítem que suena espera (sin gastar red) hasta pausa/fin.
async function esperarTurnoGuardado(url) {
  while (!offline.pausado && hayReproduccion() && !offline.prioritarias.has(url)) {
    await new Promise((res) => offline.esperas.add(res));
  }
}
function idDeMedia(el) {
  try {
    const m = /^\/ve\/video\/([^/]+)/.exec(new URL(el.currentSrc || el.src || '', location.href).pathname);
    return m ? decodeURIComponent(m[1]) : null;
  } catch { return null; }
}
let escuchaReproduccion = false;
function escucharReproduccion() {
  if (escuchaReproduccion) return;
  escuchaReproduccion = true;
  const alParar = (e) => {
    if (!(e.target instanceof HTMLMediaElement)) return;
    offline.reproduciendo.delete(e.target);
    offline.deCopia.delete(e.target);
    if (!hayReproduccion()) {
      offline.prioritarias.clear();
      offline.prioritarioId = null;
      clearTimeout(offline.prioritarioTimer);
      despertarGuardado();
    }
  };
  const conOyenteDirecto = new WeakSet();
  document.addEventListener('play', async (e) => {
    if (!(e.target instanceof HTMLMediaElement)) return;
    offline.reproduciendo.add(e.target);
    offline.deCopia.delete(e.target);
    if (!conOyenteDirecto.has(e.target)) {
      conOyenteDirecto.add(e.target);
      e.target.addEventListener('pause', alParar);
      e.target.addEventListener('ended', alParar);
      e.target.addEventListener('error', alParar);
    }
    const id = idDeMedia(e.target);
    const fuente = e.target.currentSrc || e.target.src;
    let copia = false;
    try { copia = !!id && !!await (await caches.open(CACHE_OFFLINE)).match(fuente, { ignoreSearch: true }); }
    catch { /* sin caché: suena de la red */ }
    // Mientras se miraba pudo pausar o cambiar de canción.
    if (!offline.reproduciendo.has(e.target) || (e.target.currentSrc || e.target.src) !== fuente) return;
    if (copia) { offline.deCopia.add(e.target); if (!hayReproduccion()) despertarGuardado(); return; }
    // Cortar ya los guardados que no son de este ítem: seguirían
    // compitiendo con el primer frame. El abort no deja entrada
    // parcial en caché (verificado en Chromium) ni cuenta como fallo.
    const v = listaCache?.videos.find((x) => x.id === id);
    offline.prioritarias = new Set(v ? clavesDe(v).map((c) => c.url) : []);
    for (const [url, ctrl] of offline.enVuelo) {
      if (!offline.prioritarias.has(url)) ctrl.abort();
    }
    despertarGuardado();
    if (v && offline.prioritarioId !== id) {
      offline.prioritarioId = id;
      clearTimeout(offline.prioritarioTimer);
      offline.prioritarioTimer = setTimeout(() => guardarPrioritario(v), 5000);
    }
  }, true);
  document.addEventListener('pause', alParar, true);
  document.addEventListener('ended', alParar, true);
  document.addEventListener('error', alParar, true);
}
// Guarda solo el conjunto del ítem en reproducción, de una en una y
// con prioridad baja: completa su copia offline sin robarle red al
// reproductor (el elemento media pide con prioridad alta).
async function guardarPrioritario(v) {
  if (!hayReproduccion() || offline.prioritarioId !== v.id || !navigator.onLine) return;
  if (!('caches' in window) || offline.sinEspacio || offline.pausado || demasiadoGrande(v)) return;
  try {
    const cache = await caches.open(CACHE_OFFLINE);
    for (const clave of clavesDe(v)) {
      if (!hayReproduccion() || offline.prioritarioId !== v.id) return;
      if (offline.cancelados.has(clave.url) || offline.enVuelo.has(clave.url)) continue;
      try { await guardarClave(cache, clave); }
      catch (e) {
        if (e?.name === 'QuotaExceededError') { offline.sinEspacio = true; return; }
        if (e?.name !== 'AbortError') offline.fallos.set(clave.url, Date.now());
      }
    }
    avisarOffline();
  } catch { /* sin caché: el re-guardado general lo retoma al parar */ }
}

async function guardadosMapa() {
  const mapa = new Map();
  if (!('caches' in window)) return mapa;
  try {
    const c = await caches.open(CACHE_OFFLINE);
    for (const k of await c.keys()) {
      const u = new URL(k.url);
      const m = /^\/ve\/video\/([^/]+)(?:\/parte\/(\d+)(\/subtitulos)?|\/audio|\/subtitulos)?$/.exec(u.pathname);
      if (!m) continue;
      let id = m[1];
      try { id = decodeURIComponent(id); } catch { /* id crudo */ }
      const n = u.pathname.endsWith('/subtitulos') ? `subtitulos-${m[2] ? Number(m[2]) : 1}`
        : u.pathname.endsWith('/audio') ? 'audio' : (m[2] ? Number(m[2]) : 1);
      if (!mapa.has(id)) mapa.set(id, new Set());
      mapa.get(id).add(n);
    }
  } catch { /* sin caché: todo pendiente */ }
  return mapa;
}
const estaGuardado = (v, mapa) => {
  if (v.estado !== 'listo') return false;
  const set = mapa.get(v.id);
  if (!set) return false;
  return clavesDe(v).every((c) => set.has(c.n));
};
// Borra duplicados offline de este origen y rescata únicos mal
// ubicados. Devuelve {borrados, bytes} de duplicados eliminados.
async function limpiarDuplicadosOffline(videos) {
  return { borrados: 0, bytes: 0 };
}

const CABECERA_VERIFICACION = { 'x-dj-verificacion': '1' };
const urlTemporal = (clave) => {
  const u = new URL(clave.url, location.href);
  u.pathname += '/temporal-verificacion';
  return u.pathname + u.search;
};
function tipoValido(clave, contentType) {
  const tipo = String(contentType || '').split(';')[0].trim().toLowerCase();
  const n = String(clave.n ?? '');
  if (n.startsWith('subtitulos') || clave.url.endsWith('/subtitulos')) return tipo === 'text/vtt';
  if (n === 'audio' || clave.url.endsWith('/audio')) {
    return tipo.startsWith('audio/') || tipo === 'application/octet-stream';
  }
  return tipo.startsWith('video/') || tipo === 'application/octet-stream';
}
const respuestaValida = (clave, r) => r.status === 200 && !r.redirected
  && tipoValido(clave, r.headers.get('content-type'));

// Verifica una clave en caché por tamaño (si el tamaño se conoce).
// Solo Blob.size (metadato del archivo guardado), sin arrayBuffer():
// verificar el conjunto offline no debe releer los ≈8.6 GB enteros.
async function verificarClave(cache, clave, url = clave.url) {
  const hit = await cache.match(url);
  if (!hit) return { ok: false, bytes: 0, largo: 0, tipo: '' };
  const bytes = (await hit.blob()).size;
  const esperado = Number(clave.tamano || 0);
  return {
    ok: bytes > 0 && (!esperado || bytes === esperado), bytes,
    largo: Number(hit.headers.get('content-length') || 0),
    tipo: hit.headers.get('content-type') || 'application/octet-stream',
  };
}

async function guardarClave(cache, clave) {
  if (offline.guardando.has(clave.url)) return offline.guardando.get(clave.url);
  const promesa = guardarClaveUnaVez(cache, clave);
  offline.guardando.set(clave.url, promesa);
  try { return await promesa; }
  finally { if (offline.guardando.get(clave.url) === promesa) offline.guardando.delete(clave.url); }
}

async function estadoTamano(clave, bytes) {
  if (!bytes || !navigator.onLine) return 'sin-confirmar';
  try {
    const r = await fetch(clave.url, {
      method: 'HEAD', credentials: 'same-origin', priority: 'low',
      headers: CABECERA_VERIFICACION, signal: AbortSignal.timeout(15000),
    });
    const largo = Number(r.headers.get('content-length') || 0);
    if (!respuestaValida(clave, r) || !(largo > 0)) return 'sin-confirmar';
    return largo === bytes ? 'completa' : 'incompleta';
  } catch { return 'sin-confirmar'; }
}

// Promueve una temporal ya verificada a la clave canónica. La temporal
// solo se borra tras verificar la canónica: si la promoción falla o
// queda truncada, la temporal sigue ahí para recuperarla sin volver a
// descargar y la previa no se borra por adelantado.
async function promoverTemporal(cache, clave, temporal) {
  const hit = await cache.match(temporal);
  if (!hit) throw new Error('Copia temporal no encontrada.');
  const blob = await hit.blob();
  const tipo = hit.headers.get('content-type') || 'application/octet-stream';
  const largo = Number(hit.headers.get('content-length') || 0);
  await cache.put(clave.url, new Response(blob, { headers: {
    'content-type': tipo, 'accept-ranges': 'bytes',
    ...(largo ? { 'content-length': String(largo) } : {}),
  } }));
  const ver = await verificarClave(cache, clave);
  if (ver.bytes !== blob.size) throw new Error('La copia promovida no verificó su tamaño.');
  await cache.delete(temporal).catch(() => {});
  return { ok: true, bytes: ver.bytes };
}

async function guardarClaveUnaVez(cache, clave) {
  const temporal = urlTemporal(clave);
  const previa = await verificarClave(cache, clave);
  if (previa.ok) {
    await cache.delete(temporal).catch(() => {});
    return previa;
  }
  if (previa.bytes) {
    // Solo un HEAD válido con content-length distinto confirma que la
    // copia no sirve; cualquier fallo del HEAD la conserva (única).
    // Aun confirmada incompleta NO se borra todavía: sigue siendo la
    // única copia hasta que el reemplazo temporal verifique.
    if (await estadoTamano(clave, previa.bytes) !== 'incompleta') {
      return { ok: true, bytes: previa.bytes };
    }
  }
  if (offline.cancelados.has(clave.url)) return { ok: false, bytes: previa.bytes || 0 };

  // Temporal de una corrida interrumpida: si ya verificó (tamaño de la
  // lista, content-length guardado o HEAD real), se promueve sin
  // re-descargar. Si no verifica, se descarta y se baja de nuevo; la
  // previa canónica permanece intacta en ambos casos.
  const temporalPrevia = await verificarClave(cache, clave, temporal);
  if (temporalPrevia.bytes) {
    const esperado = Number(clave.tamano || 0);
    const completa = (esperado && temporalPrevia.bytes === esperado)
      || (temporalPrevia.largo && temporalPrevia.bytes === temporalPrevia.largo)
      || await estadoTamano(clave, temporalPrevia.bytes) === 'completa';
    if (completa) return promoverTemporal(cache, clave, temporal);
    await cache.delete(temporal).catch(() => {});
  }

  // En flujo directo a cache.put temporal, sin arrayBuffer(): el archivo
  // entero en RAM (×6 vías) competía con el reproductor y en iPhone
  // arriesga la pestaña. Prioridad baja: el reproductor siempre pide
  // primero. La cabecera de verificación salta la caché del SW; sin
  // ella el GET devolvería la previa que se quiere reemplazar.
  const ctrl = new AbortController();
  offline.enVuelo.set(clave.url, ctrl);
  avisarOffline(true);
  // Tope de 5 min por clave (como las partes de subir.js): un guardado
  // colgado sin responder dejaba la clave en enVuelo/guardando y el
  // re-guardado offline activo para siempre. El timeout NO es la pausa
  // por reproducción: cuenta como fallo y se reintenta en otra pasada.
  let vencioGuardado = false;
  const relojGuardado = setTimeout(() => { vencioGuardado = true; ctrl.abort(); }, 5 * 60 * 1000);
  let largoRespuesta = 0;
  try {
    const r = await fetch(clave.url, {
      credentials: 'same-origin', priority: 'low', signal: ctrl.signal,
      headers: CABECERA_VERIFICACION,
    });
    // Solo 200 completo, sin redirección y con el tipo de la clave:
    // un 206 parcial o el HTML de un portal cautivo nunca se guardan
    // como si fueran el medio, y la previa queda intacta.
    if (!respuestaValida(clave, r)) {
      try { await r.body?.cancel(); } catch { /* cuerpo ya cerrado */ }
      throw new Error(`Respuesta no válida guardando sin conexión (HTTP ${r.status}).`);
    }
    const tipo = r.headers.get('content-type') || 'application/octet-stream';
    largoRespuesta = Number(r.headers.get('content-length') || 0);
    await cache.put(temporal, new Response(r.body, { headers: {
      'content-type': tipo, 'accept-ranges': 'bytes',
      ...(largoRespuesta ? { 'content-length': String(largoRespuesta) } : {}),
    } }));
  } catch (e) {
    await cache.delete(temporal).catch(() => {});
    if (vencioGuardado) throw new Error('Tiempo agotado guardando sin conexión.');
    // El abort durante cache.put llega como NetworkError; se normaliza
    // para que el llamador no lo cuente como fallo ni espere 5 min.
    if (ctrl.signal.aborted) throw new DOMException('Guardado pausado por reproducción', 'AbortError');
    throw e;
  } finally {
    clearTimeout(relojGuardado);
    if (offline.enVuelo.get(clave.url) === ctrl) offline.enVuelo.delete(clave.url);
  }
  if (offline.cancelados.has(clave.url)) {
    await cache.delete(temporal).catch(() => {});
    return { ok: false, bytes: previa.bytes || 0 };
  }
  const ver = await verificarClave(cache, clave, temporal);
  const esperado = Number(clave.tamano || 0);
  let aceptada = false;
  if (ver.bytes && largoRespuesta > 0) aceptada = ver.bytes === largoRespuesta;
  else if (ver.bytes && esperado > 0) aceptada = ver.bytes === esperado;
  else if (ver.bytes) {
    // GET sin content-length ni tamaño de lista: solo un HEAD válido
    // con largo distinto confirma truncada; HEAD fallido/sin largo no
    // descarta el flujo que sí terminó (sin bucle de re-descarga).
    aceptada = await estadoTamano(clave, ver.bytes) !== 'incompleta';
  }
  if (!aceptada) {
    await cache.delete(temporal).catch(() => {});
    return { ok: false, bytes: previa.bytes || 0 };
  }
  return promoverTemporal(cache, clave, temporal);
}

// Re-guardado por bloques de 33: tras cada bloque, recuento real
// desde la caché (no el contador en memoria) y verificación por
// tamaño de las claves del bloque. Solo al completar el conjunto
// entero se marca la copia como verificada en este origen.
async function reGuardarOffline() {
  if (offline.activo) return;
  // Doble pestaña: sin candado, dos pestañas guardaban las mismas claves a
  // la vez (cache.put duplicado de GBs, el crecimiento físico de Safari).
  // Una guarda; la otra no arranca (al terminar, la copia ya está).
  if (!offline._conCandado && navigator.locks?.request) {
    return navigator.locks.request('dj-videos-offline', { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      offline._conCandado = true;
      try { await reGuardarOffline(); } finally { offline._conCandado = false; }
    }).catch(() => {});
  }
  if (!('caches' in window)) return;
  // Sin aceptación previa: solo se cuenta lo pendiente y se deja el
  // aviso en el banner; ni una descarga ni el dedupe arrancan solos.
  if (!offlineAceptado()) {
    if (offlineDescartado()) return;
    if (offline.fase === 'esperando-aviso' && Date.now() - offline.avisoRevisadoEn < 60000) return;
    try {
      const { videos } = await cargarLista();
      const listos = videos.filter((v) => v.estado === 'listo' && !demasiadoGrande(v));
      if (!listos.length) return;
      const mapa = await guardadosMapa();
      offline.total = listos.length;
      offline.hechos = listos.filter((v) => estaGuardado(v, mapa)).length;
      offline.pendientesAviso = offline.total - offline.hechos;
      offline.fase = 'esperando-aviso';
      offline.avisoRevisadoEn = Date.now();
      avisarOffline(true);
    } catch { /* sin red: se revisa al volver */ }
    return;
  }
  clearTimeout(offline.reintento);
  offline.activo = true;
  offline.fase = 'preparando';
  offline.hechos = 0; offline.total = 0; offline.bytes = 0;
  avisarOffline(true);
  let huboFallos = false; let huboCortes = false;
  try {
    try { await navigator.storage?.persist?.(); } catch { /* best-effort */ }
    // Una lista de hace rato no trae lo recién bajado: se vuelve a pedir.
    const vieja = listaCache && Date.now() - listaCache.cuando > 5 * 60 * 1000;
    const { videos } = await cargarLista(vieja && navigator.onLine).catch((e) => {
      if (listaCache) return listaCache;
      throw e;
    });
    // Primero dedupe definitivo (también sin red / sin espacio:
    // liberar duplicados puede desbloquear el guardado).
    await limpiarDuplicadosOffline(videos);
    const listos = videos.filter((v) => v.estado === 'listo' && !demasiadoGrande(v));
    // Un ítem borrado y vuelto a agregar no queda cancelado para siempre.
    for (const v of listos) for (const c of clavesDe(v)) offline.cancelados.delete(c.url);
    let mapa = await guardadosMapa();
    const pendientes = listos.filter((v) => !estaGuardado(v, mapa));
    offline.total = listos.length;
    offline.hechos = listos.length - pendientes.length;
    if (detenido()) return;
    offline.fase = pendientes.length ? 'guardando' : '';
    avisarOffline();
    if (!pendientes.length) {
      await marcarOfflineCompleta(listos, mapa);
      return;
    }
    const cache = await caches.open(CACHE_OFFLINE);
    // Primero toda la música (pesa poco y es lo que más se usa sin red),
    // después los videos. `cuenta`: con esa tanda el ítem queda completo.
    const ordenados = tandasDe(pendientes, mapa);
    for (let i = 0; i < ordenados.length; i += BLOQUE) {
      if (detenido()) break;
      const bloque = ordenados.slice(i, i + BLOQUE);
      const guardarUno = async ({ claves, cuenta }) => {
        let completo = true;
        for (const clave of claves) {
          if (detenido()) return false;
          if (offline.cancelados.has(clave.url)) { completo = false; continue; }
          // Con reproducción en curso solo avanzan las claves del ítem
          // que suena; el resto espera sin gastar red (streaming).
          await esperarTurnoGuardado(clave.url);
          if (detenido()) return false;
          if (offline.enVuelo.has(clave.url)) { completo = false; huboCortes = true; continue; } // lo guarda el prioritario
          const espera = offline.fallos.get(clave.url);
          if (espera && espera <= Date.now() && Date.now() - espera < 5 * 60 * 1000) { completo = false; continue; }
          try {
            const r = await guardarClave(cache, clave);
            if (r.ok) offline.fallos.delete(clave.url);
            else {
              completo = false;
              if (!hayReproduccion()) { offline.fallos.set(clave.url, Date.now()); huboFallos = true; }
            }
          } catch (e) {
            completo = false;
            if (e?.name === 'QuotaExceededError') {
              offline.sinEspacio = true;
              avisar('Sin espacio en el dispositivo: se paró el guardado sin conexión.');
            }
            // Abort por reproducción: no es fallo, se retoma al parar.
            if (e?.name !== 'AbortError') { offline.fallos.set(clave.url, Date.now()); huboFallos = true; } else huboCortes = true;
          }
        }
        if (completo && cuenta && offline.hechos < offline.total) {
          offline.hechos++;
          avisarOffline(true);
        }
        return completo;
      };
      const chicos = bloque.filter((t) => pesoDe(t.claves) <= 40 * 1024 * 1024);
      const grandes = bloque.filter((t) => pesoDe(t.claves) > 40 * 1024 * 1024);
      let idx = 0;
      const trabajador = async () => { while (idx < chicos.length) await guardarUno(chicos[idx++]); };
      await Promise.all([trabajador(), trabajador(), trabajador(), trabajador(), trabajador(), trabajador()]);
      for (const t of grandes) await guardarUno(t);
      // Recuento del bloque: enumerar la caché y verificar tamaños.
      mapa = await guardadosMapa();
      let bytesBloque = 0;
      for (const t of bloque) {
        for (const clave of t.claves) {
          const ver = await verificarClave(cache, clave);
          if (ver.ok) bytesBloque += ver.bytes;
        }
      }
      offline.bytes += bytesBloque;
      offline.hechos = listos.filter((v) => estaGuardado(v, mapa)).length;
      avisarOffline();
    }
    mapa = await guardadosMapa();
    offline.hechos = listos.filter((v) => estaGuardado(v, mapa)).length;
    if (offline.hechos >= listos.length) await marcarOfflineCompleta(listos, mapa);
    else if (huboFallos && !detenido() && !offline.reintentos) {
      avisar(`Sin conexión: ${offline.hechos.toLocaleString('es')} de ${listos.length.toLocaleString('es')} guardados; quedan ${(listos.length - offline.hechos).toLocaleString('es')} por reintentar.`);
    }
  } catch { /* sin red: se reintenta al volver (online/visibility) */ }
  finally {
    offline.activo = false;
    if (offline.fase !== 'esperando-aviso') offline.fase = '';
    avisarOffline();
    // Lo que se cortó o falló se retoma solo, cada vez más espaciado.
    if (!detenido() && (huboCortes || (huboFallos && offline.reintentos < 6))) {
      const espera = huboFallos ? 5.5 * 60000 * 2 ** offline.reintentos++ : 5000;
      offline.reintento = setTimeout(reGuardarOffline, espera);
    }
  }
}

const pesoDe = (claves) => claves.reduce((s, c) => s + Number(c.tamano || 0), 0);
function tandasDe(pendientes, mapa) {
  const musica = []; const resto = [];
  for (const v of pendientes) {
    const faltan = clavesDe(v).filter((c) => !mapa.get(v.id)?.has(c.n));
    const audio = esMusica(v) ? faltan.filter((c) => c.n === 'audio') : [];
    const demas = faltan.filter((c) => !audio.includes(c));
    if (audio.length) musica.push({ v, claves: audio, cuenta: !demas.length });
    if (demas.length) resto.push({ v, claves: demas, cuenta: true });
  }
  return [...musica, ...resto];
}

async function marcarOfflineCompleta(listos, mapa) {
  // Conteo y GB verificados por tamaño, clave a clave.
  let bytes = 0; let claves = 0;
  if ('caches' in window) {
    const cache = await caches.open(CACHE_OFFLINE);
    for (const v of listos) {
      if (!estaGuardado(v, mapa)) continue;
      for (const clave of clavesDe(v)) {
        const ver = await verificarClave(cache, clave);
        if (ver.ok) { bytes += ver.bytes; claves++; }
      }
    }
  }
  const registro = {
    cuando: new Date().toISOString(), videos: listos.length,
    claves, bytes, gb: Math.round((bytes / 1e9) * 100) / 100,
  };
  let yaAvisado = false;
  try {
    const previo = JSON.parse(localStorage.getItem('dj-videos-offline-verificada') || 'null');
    yaAvisado = previo?.videos === registro.videos && previo?.bytes === registro.bytes;
    localStorage.setItem('dj-videos-offline-verificada', JSON.stringify(registro));
  } catch { /* sin almacenamiento */ }
  offline.bytes = bytes;
  if (!yaAvisado) avisar(`${listos.length.toLocaleString('es')} sin conexión en este aparato ✓`);
  avisarOffline();
  return registro;
}

let nodoOffline = null;
function nodoProgresoOffline() {
  if (nodoOffline) { nodoOffline.pintar(); return nodoOffline.caja; }
  const texto = h('span', {}, '');
  let lock = null; let pedido = false;
  const botonDespierto = h('button', { class: 'boton chico', type: 'button', hidden: true,
    onclick: async () => {
      pedido = !pedido;
      if (pedido) {
        try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; }
        if (!pedido && lock) { try { await lock.release(); } catch { /* ya soltado */ } lock = null; }
      } else { try { await lock?.release(); } catch { /* ya soltado */ } lock = null; }
      pintar();
    } }, 'Mantener despierto');
  const botonGuardar = h('button', { class: 'boton chico primario', type: 'button', hidden: true,
    onclick: () => {
      try { localStorage.setItem('dj-videos-offline-aceptado', 'si'); } catch { /* sin almacenamiento */ }
      offline.fase = '';
      reGuardarOffline();
    } }, 'Guardar sin conexión');
  const botonAhoraNo = h('button', { class: 'boton chico', type: 'button', hidden: true,
    onclick: () => {
      try { sessionStorage.setItem('dj-videos-offline-descartado', 'si'); } catch { /* sin almacenamiento */ }
      offline.fase = '';
      pintar();
    } }, 'Ahora no');
  // Pausar / Seguir / Reintentar: un solo botón según cómo va.
  const botonMarcha = h('button', { class: 'boton chico', type: 'button', hidden: true,
    onclick: () => {
      const pausar = offline.activo && !offline.pausado;
      offline.pausado = pausar;
      try {
        if (pausar) localStorage.setItem('dj-videos-offline-pausa', 'si');
        else localStorage.removeItem('dj-videos-offline-pausa');
      } catch { /* sin almacenamiento: vale para esta visita */ }
      if (pausar) {
        for (const ctrl of offline.enVuelo.values()) ctrl.abort();
        despertarGuardado();
      } else {
        offline.sinEspacio = false; offline.fallos.clear(); offline.reintentos = 0;
        reGuardarOffline();
      }
      pintar();
    } }, 'Pausar');
  const caja = h('div', { class: 've-offline-info', hidden: true, role: 'status' },
    texto, botonGuardar, botonAhoraNo, botonMarcha, botonDespierto);
  function pintar() {
    const esperando = offline.fase === 'esperando-aviso';
    const preparando = offline.activo && offline.fase === 'preparando';
    const guardando = offline.activo && offline.fase === 'guardando'
      && offline.total > 0 && offline.hechos < offline.total;
    const faltan = Math.max(0, offline.total - offline.hechos);
    const parado = !esperando && !offline.activo && faltan > 0 && offlineAceptado();
    caja.hidden = !(esperando || preparando || guardando || parado);
    botonMarcha.hidden = !(guardando || (parado && navigator.onLine));
    botonMarcha.textContent = guardando && !offline.pausado ? 'Pausar' : offline.pausado ? 'Seguir' : 'Reintentar';
    botonGuardar.hidden = !esperando;
    botonAhoraNo.hidden = !esperando;
    botonDespierto.hidden = !guardando || !navigator.wakeLock?.request;
    if (esperando) {
      texto.textContent = offline.pendientesAviso > 0
        ? `${offline.pendientesAviso.toLocaleString('es')} sin guardar sin conexión.`
        : 'Copia sin conexión por revisar.';
    } else if (parado) {
      const n = faltan.toLocaleString('es');
      texto.textContent = !navigator.onLine ? `Sin red. Faltan ${n}; siguen al volver.`
        : offline.sinEspacio ? `Se llenó el espacio. Faltan ${n}.`
          : offline.pausado ? `En pausa. Faltan ${n}.` : `Faltan ${n}.`;
    } else if (preparando) {
      texto.textContent = 'Preparando…';
    } else if (guardando) {
      texto.textContent = `Guardando sin conexión… ${offline.hechos.toLocaleString('es')} de ${offline.total.toLocaleString('es')}`
        + (hayReproduccion() ? ' · espera a que termine lo que suena' : '');
      botonDespierto.textContent = pedido ? 'Pantalla despierta ✓' : 'Mantener despierto';
    }
    if (!guardando && lock) {
      const soltar = lock; lock = null; pedido = false;
      try { soltar.release?.()?.catch?.(() => {}); } catch { /* ya soltado */ }
    }
    const activo = document.activeElement;
    if (activo && caja.contains(activo) && (caja.hidden || activo.hidden))
      document.getElementById('vista')?.focus({ preventScroll: true });
  }
  pintar.esBanner = true;
  offline.oyentes.add(pintar);
  nodoOffline = { caja, pintar };
  pintar();
  return caja;
}

const fmtDur = (s) => {
  s = Math.max(0, Math.round(s || 0));
  const hh = Math.floor(s / 3600); const mm = Math.floor((s % 3600) / 60); const ss = s % 60;
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
    : `${mm}:${String(ss).padStart(2, '0')}`;
};
// Título para pintar: nunca el id crudo (sp:…, ig:…) ni «Video <id>».
const tituloVisible = (v) => {
  const t = String(v?.titulo || '').trim();
  if (!t || t === v?.id || t === `Video ${v?.id}` || /^(sp|ig|yt|fb):\S+$/.test(t)) return 'Sin título';
  return t;
};
const hace = (iso) => {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  const dias = Math.floor((Date.now() - t) / 86400000);
  if (dias <= 0) return 'hoy';
  if (dias === 1) return 'ayer';
  if (dias < 30) return `hace ${dias} días`;
  const meses = Math.floor(dias / 30);
  return meses === 1 ? 'hace 1 mes' : `hace ${meses} meses`;
};
// Ruta vieja (#/enlaces|ideas-ig|historial): abre la
// sección que toca dentro de su vista, sin vista extra.
function seccionPorAbrir(nombre) {
  try {
    if (sessionStorage.getItem('ve-abrir-seccion') !== nombre) return false;
    sessionStorage.removeItem('ve-abrir-seccion');
    return true;
  } catch { return false; }
}
function seccionPlegable(nombre, titulo, alAbrir) {
  const conteo = h('span', { class: 've-seccion-conteo' }, '');
  const cuerpo = h('div', { class: 've-seccion-cuerpo' });
  const det = h('details', { class: 've-seccion', id: `ve-seccion-${nombre}` },
    h('summary', {}, h('span', {}, titulo), conteo), cuerpo);
  let cargada = false;
  const cargar = () => { if (!cargada) { cargada = true; alAbrir(cuerpo, conteo); } };
  det.addEventListener('toggle', () => { if (det.open) cargar(); });
  if (seccionPorAbrir(nombre)) {
    det.open = true;
    cargar();
    setTimeout(() => det.scrollIntoView({ block: 'start' }), 60);
  }
  return det;
}

// Historial: lo ya descargado/visto (para no bajarlo dos veces sin
// preguntar). Sección pequeña en Agregar, con buscar y Quitar.
function seccionHistorial() {
  return seccionPlegable('historial', 'Historial', (cuerpo, conteo) => {
    let lista = null; let q = '';
    const TAM_PAGINA = 48;
    let mostrados = TAM_PAGINA;
    const listaEl = h('div', { class: 've-historial-lista' },
      h('p', { class: 'dj-vacio' }, 'Cargando…'));
    const buscar = h('input', { class: 'apps-buscar ve-seccion-buscar', type: 'search',
      placeholder: 'Buscar…', 'aria-label': 'Buscar en el historial',
      oninput: (e) => { q = e.target.value; mostrados = TAM_PAGINA; pintar(); } });
    cuerpo.replaceChildren(
      h('div', { class: 've-seccion-fila' }, buscar), listaEl);
    function pintar() { conFoco(listaEl, pintarInterna); }
    function pintarInterna() {
      if (!lista) return;
      conteo.textContent = ` (${lista.length.toLocaleString('es')})`;
      const texto = quitarAcentos(q.trim());
      const filtrada = texto
        ? lista.filter((x) => quitarAcentos(x.titulo).includes(texto)) : lista;
      if (!filtrada.length) {
        listaEl.replaceChildren(h('p', { class: 'dj-vacio' },
          'Sin historial.'));
        return;
      }
      const nodos = filtrada.slice(0, mostrados).map((x) => h('div', { class: 've-hist-fila' },
        h('div', { class: 've-hist-cuerpo' },
          h('div', { class: 've-hist-titulo' }, tituloVisible(x)),
          h('p', { class: 've-hist-meta' },
            [hace(x.ultimaVez), x.veces > 1 ? `${x.veces} veces` : '1 vez',
              x.guardado ? 'Guardado · Visto' : (x.visto ? 'Visto' : 'No visto'),
              x.soloAudio ? 'Solo audio' : '', x.carpeta || '']
              .filter(Boolean).join(' · '))),
        marcarRecurso(`historial:${x.id}`, h('button', { class: 'boton', type: 'button',
          onclick: () => conGuardaRecurso(`historial:${x.id}`, async () => {
            if (!confirm('¿Quitar del historial?')) return;
            try {
              await api(`/api/historial/${encURI(x.id)}`, { metodo: 'DELETE' });
              lista = lista.filter((y) => y.id !== x.id);
              avisar('Quitado del historial.');
            } catch (e) { avisar(e.message); }
            pintar();
          }) }, 'Quitar'))));
      const quedan = filtrada.length - Math.min(mostrados, filtrada.length);
      if (quedan > 0) {
        nodos.push(h('div', { class: 'acciones ver-mas' },
          h('button', { class: 'boton ve-mostrar-mas', type: 'button',
            onclick: () => { mostrados += TAM_PAGINA; pintar(); enfocarVerMas(listaEl); } },
            `Ver más (${quedan.toLocaleString('es')} ${quedan === 1 ? 'restante' : 'restantes'})`)));
      }
      listaEl.replaceChildren(...nodos);
    }
    api('/api/historial')
      .then((d) => { if (!Array.isArray(d.historial)) throw new Error('respuesta rara');
        lista = d.historial.filter((x) => x !== null && typeof x === 'object'); pintar(); })
      .catch(() => listaEl.replaceChildren(
        h('p', { class: 'dj-vacio' }, 'No se pudo cargar el historial.')));
  });
}

// ── Vista Agregar ──
function vistaAgregar() {
  let datos = null;
  const estadoEl = h('div', { class: 've-agregar-estado' });
  // Lo que se está bajando sale bajo el formulario mientras baja: metido
  // en «Más» parecía que no había pasado nada al añadir.
  const bajando = h('div', { class: 've-estado-lista', role: 'status', hidden: true });
  const conteoDescargasExterno = h('span', { class: 've-seccion-conteo' }, '');
  const carpetaSel = h('select', { 'aria-label': 'Carpeta destino' },
    h('option', { value: '' }, 'Automática'),
    h('option', { value: '__nueva__' }, '＋ Nueva carpeta…'));
  const gestionSel = marcarRecurso('gestion-carpetas',
    h('select', { 'aria-label': 'Carpeta a gestionar', title: 'Carpeta a gestionar' }));
  const urlEl = h('textarea', { rows: '3', required: true,
    placeholder: 'Pega enlaces…',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
    'aria-label': 'Enlaces' });
  const contador = h('p', { class: 've-contador', 'aria-live': 'polite' }, '');
  const calidadSel = h('select', { 'aria-label': 'Calidad' },
    ['360p', '480p', '720p', '1080p', 'mejor'].map((c) =>
      h('option', { value: c, selected: c === '720p' || null }, c === 'mejor' ? 'Mejor' : c)));
  const modoRadios = [['video', 'Video'], ['solo-audio', 'Audio MP3']]
    .map(([valor, texto]) => h('label', { class: 've-modo' },
      h('input', { type: 'radio', name: 've-modo', value: valor, checked: valor === 'video' || null,
        onchange: actualizarModo }), texto));
  function modo() {
    return document.querySelector('input[name="ve-modo"]:checked')?.value || 'video';
  }
  function actualizarModo() {
    const m = modo();
    calidadSel.disabled = m !== 'video';
    carpetaSel.disabled = m === 'guardar';
  }
  const contar = () => {
    const tokens = urlEl.value.split(/[\s,]+/).filter((t) => /^https?:\/\//i.test(t));
    contador.textContent = tokens.length ? `${tokens.length} enlace${tokens.length === 1 ? '' : 's'}` : '';
  };
  urlEl.addEventListener('input', contar);

  function pintarSelectores() {
    if (!datos) return;
    const pintarSelector = (sel, opciones, valorDefecto) => {
      const actuales = [...sel.options];
      const mismosValores = actuales.length === opciones.length
        && actuales.every((o, i) => o.value === opciones[i][0]);
      if (mismosValores) {
        actuales.forEach((o, i) => { if (o.textContent !== opciones[i][1]) o.textContent = opciones[i][1]; });
        return;
      }
      if (document.activeElement === sel && actuales.length) return;
      const previa = sel.value;
      sel.replaceChildren(...opciones.map(([v, t]) => h('option', { value: v }, t)));
      sel.value = opciones.some(([v]) => v === previa) ? previa : valorDefecto;
    };
    pintarSelector(carpetaSel, [
      ['', 'Automática'],
      ...datos.carpetas.map((c) => [c.nombre, c.nombre]),
      ['__nueva__', '＋ Nueva carpeta…'],
    ], '');
    pintarSelector(gestionSel,
      datos.carpetas.filter((c) => c.nombre !== 'General')
        .map((c) => [c.nombre, `${c.nombre} (${c.conteo})`]),
      datos.carpetas.find((c) => c.nombre !== 'General')?.nombre || '');
  }

  function pintarEstado() { conFoco(estadoEl, pintarEstadoInterna); }
  function pintarEstadoInterna() {
    if (!datos) { estadoEl.replaceChildren(h('p', { class: 'dj-vacio' }, 'Cargando…')); return; }
    const enCurso = datos.videos.filter((v) => ['pendiente', 'descargando'].includes(v.estado));
    const conError = datos.videos.filter((v) => v.estado === 'error');
    const fila = (v) => {
      const pct = v.estado === 'descargando' && Number.isFinite(Number(v.porcentaje))
        ? Math.min(100, Math.max(0, Number(v.porcentaje))) : null;
      const texto = v.estado === 'externo' ? '🎓 Curso guardado'
        : v.estado === 'listo' ? '✓ Listo'
          : v.estado === 'error' ? '✕ Error'
            : v.estado === 'descargando' ? `Descargando${pct != null ? ` ${pct} %` : '…'}` : 'Pendiente';
      const titulo = tituloVisible(v);
      const tituloEl = h('span', { class: 've-estado-titulo',
        title: titulo === 'Sin título' ? '' : `${titulo} (toca para verlo completo)` }, titulo);
      if (titulo !== 'Sin título') {
        let desplegado = titulosDesplegados.has(v.id);
        if (desplegado) {
          tituloEl.style.whiteSpace = 'normal';
          tituloEl.style.overflow = 'visible';
          tituloEl.style.textOverflow = 'clip';
        }
        tituloEl.addEventListener('click', () => {
          desplegado = !desplegado;
          if (desplegado) titulosDesplegados.add(v.id); else titulosDesplegados.delete(v.id);
          tituloEl.style.whiteSpace = desplegado ? 'normal' : '';
          tituloEl.style.overflow = desplegado ? 'visible' : '';
          tituloEl.style.textOverflow = desplegado ? 'clip' : '';
        });
      }
      return h('div', { class: 've-estado-fila' },
        tituloEl,
        h('span', { class: 'chip' }, v.carpeta || 'General'),
        h('span', { class: 've-estado-texto' }, texto),
        v.estado === 'error'
          ? marcarRecurso(claveVideo(v), h('button', { class: 'boton chico', type: 'button',
              onclick: () => reintentar(v) }, '↻ Reintentar'), `carpeta:${v.carpeta || 'General'}`)
          : null,
        v.estado === 'error' && v.motivo ? detalleMotivo(v, 'Ver motivo') : null,
        pct != null ? h('div', { class: 've-progreso' }, h('i', { style: { width: `${pct}%` } })) : null);
    };
    const idsActuales = new Set(datos.videos.map((v) => v.id));
    for (const id of motivosAbiertos) if (!idsActuales.has(id)) motivosAbiertos.delete(id);
    for (const id of titulosDesplegados) if (!idsActuales.has(id)) titulosDesplegados.delete(id);
    if (!conError.length) erroresAbiertos = false;
    const activos = Math.max(0, enCurso.length - 3) + conError.length;
    conteoDescargasExterno.textContent = activos ? `· Descargas (${activos})` : '';
    bajando.hidden = !enCurso.length;
    bajando.replaceChildren(...enCurso.slice(0, 3).map(fila),
      ...(enCurso.length > 3 ? [h('p', { class: 've-estado-texto', style: { margin: '0' } }, `y ${enCurso.length - 3} más en espera`)] : []));
    const cuerpoDescargas = [
      enCurso.length > 3 ? h('div', { class: 've-estado-lista' }, enCurso.slice(3).map(fila)) : null,
      conError.length
        ? h('details', { class: 've-errores', open: erroresAbiertos || null,
            ontoggle: (e) => { if (e.target === e.currentTarget) erroresAbiertos = e.target.open; } },
          h('summary', { 'data-ve-foco': 'errores' }, `⚠ ${conError.length.toLocaleString('es')} con error`),
          h('div', { class: 've-estado-lista' }, conError.map(fila)))
        : null,
    ].filter(Boolean);
    if (!cuerpoDescargas.length) { estadoEl.replaceChildren(); return; }
    estadoEl.replaceChildren(
      h('details', { class: 've-seccion', open: descargasAbiertas || null,
          ontoggle: (e) => { if (e.target === e.currentTarget) descargasAbiertas = e.target.open; } },
        h('summary', { 'data-ve-foco': 'descargas' },
          h('span', {}, `Descargas${activos ? ` (${activos})` : ''}`)),
        h('div', { class: 've-seccion-cuerpo' }, cuerpoDescargas)));
  }

  let temporizador = null;
  let secuenciaRecarga = 0;
  async function recargar(forzar = true) {
    const miSecuencia = ++secuenciaRecarga;
    try {
      const nuevos = await cargarLista(forzar);
      if (miSecuencia !== secuenciaRecarga) return;
      datos = nuevos;
    } catch { /* se queda lo anterior */ }
    if (miSecuencia !== secuenciaRecarga) return;
    pintarSelectores(); pintarEstado();
    clearTimeout(temporizador);
    const descargando = datos?.videos.some((v) => v.estado === 'descargando');
    temporizador = setTimeout(() => { if (estadoEl.isConnected) recargar(); }, descargando ? 5000 : 30000);
  }

  async function reintentar(v) {
    const carpeta = v.carpeta || 'General';
    const ok = await conGuardaRecursos([claveVideo(v)], [`carpeta:${carpeta}`], async () => {
      try {
        await api('/api/cola', { metodo: 'POST', cuerpo: { urls: [v.url], modo: v.soloAudio ? 'solo-audio' : 'video', carpeta } });
        avisar('De nuevo en cola.');
      } catch (err) { avisar(err.message); }
      await recargar();
    });
    if (!ok) avisar('Espera: esa carpeta se está tocando.');
  }

  let enviando = false;
  const form = h('form', { class: 've-form',
    onsubmit: async (e) => {
      e.preventDefault();
      if (enviando) return; // doble toque no encola dos veces
      enviando = true;
      try { await enviar(); } finally { enviando = false; }
    } });
  async function enviar() {
      const urls = urlEl.value.split(/[\s,]+/).filter((t) => /^https?:\/\//i.test(t));
      if (!urls.length) { avisar('Pega un enlace válido.'); return; }
      let carpeta = carpetaSel.value;
      if (carpeta === '__nueva__') {
        const nombre = prompt('Nombre de la carpeta nueva:');
        if (nombre === null) return;
        carpeta = nombre.trim() || 'General';
      }
      const m = modo();
      const textoAlEnviar = urlEl.value;
      const calidadAlEnviar = calidadSel.value;
      const enviarConGuarda = async () => {
        try {
          const d = await api('/api/cola', { metodo: 'POST', cuerpo: {
            urls, calidad: calidadAlEnviar, modo: m,
            ...(carpeta ? { carpeta } : {}),
            ...(m === 'solo-audio' ? { soloAudio: true } : {}),
          } });
          const partes = [];
          if (d.agregadas) partes.push(d.guardadas !== undefined
            ? `${d.agregadas} guardado${d.agregadas === 1 ? '' : 's'}`
            : `${d.agregadas} añadido${d.agregadas === 1 ? '' : 's'}`);
          if (d.duplicadas) partes.push(`${d.duplicadas} ya estaba${d.duplicadas === 1 ? '' : 'n'}`);
          if (d.invalidas?.length) partes.push(`${d.invalidas.length} no válido${d.invalidas.length === 1 ? '' : 's'}`);
          avisar(partes.join('. ') + (partes.length ? '.' : 'Sin cambios.'));
          if (d.repetidos?.length && confirm(`Ya descargaste ${d.repetidos.length} antes. ¿Los bajo de nuevo?`)) {
            await api('/api/cola', { metodo: 'POST', cuerpo: {
              urls: d.repetidos.map((x) => x.url), calidad: calidadAlEnviar, modo: m,
              ...(carpeta ? { carpeta } : {}), repetidoConfirmado: true,
            } });
            avisar('Añadidos de nuevo.');
          }
          if (urlEl.value === textoAlEnviar) {
            urlEl.value = (d.invalidas || []).join('\n');
          } else {
            // Quitar solo los enlaces ya enviados (una aparición de cada
            // uno); lo nuevo que se agregó mientras tanto se queda, y
            // los inválidos ya siguen en el texto si no se borraron.
            let resto = urlEl.value;
            for (const u of urls) resto = resto.replace(u, '');
            urlEl.value = resto.replace(/^[\s,]+/, '').replace(/[\s,]+$/, '');
          }
          contar();
        } catch (err) { avisar(err.message); }
        recargar();
      };
      if (!carpeta) { await enviarConGuarda(); return; }
      if (!await conGuardaRecursos([], [`carpeta:${carpeta}`], enviarConGuarda))
        avisar('Espera: esa carpeta se está tocando.');
  }
  form.append(
  urlEl,
  h('button', { class: 'boton', type: 'button',
    onclick: (ev) => unaVez(ev.currentTarget, async () => {
      try {
        const texto = await navigator.clipboard.readText();
        if (texto) { urlEl.value = [urlEl.value, texto].filter(Boolean).join('\n'); contar(); }
      } catch { avisar('No pude leer el portapapeles.'); }
    }) }, 'Pegar enlaces'),
  contador,
  h('fieldset', { class: 've-modos', 'aria-label': 'Qué hacer con el enlace' }, modoRadios),
  h('div', { class: 've-form-fila' },
    h('label', {}, 'Calidad', calidadSel),
    h('label', {}, 'Carpeta', carpetaSel)),
  h('button', { class: 'boton primario ve-anadir', type: 'submit' }, 'Añadir a la cola'));

  const gestion = h('details', { class: 've-gestion' },
    h('summary', {}, 'Gestionar carpetas'),
    h('div', { class: 've-gestion-fila' }, gestionSel,
      marcarRecurso('gestion-carpetas', h('button', { class: 'boton', type: 'button',
        onclick: () => conGuardaRecurso('gestion-carpetas', async () => {
          const nombre = prompt('Nombre de la carpeta nueva:');
          if (!nombre?.trim()) return;
          const ok = await conGuardaRecurso(`carpeta:${nombre.trim()}`, async () => {
            try { await api('/api/carpetas', { metodo: 'POST', cuerpo: { nombre: nombre.trim() } }); avisar('Carpeta creada.'); }
            catch (err) { avisar(err.message); }
            await recargar();
            if ([...gestionSel.options].some((o) => o.value === nombre.trim()))
              gestionSel.value = nombre.trim();
          });
          if (!ok) avisar('Espera: esa carpeta se está tocando.');
        }) }, '＋ Nueva')),
      marcarRecurso('gestion-carpetas', h('button', { class: 'boton', type: 'button',
        onclick: () => {
          const actual = gestionSel.value;
          if (!actual) return;
          return conGuardaRecursos(['gestion-carpetas', `carpeta:${actual}`], [], async () => {
            const nuevo = prompt(`Nuevo nombre para «${actual}»:`, actual);
            if (!nuevo?.trim() || nuevo.trim() === actual) return;
            const ok = await conGuardaRecurso(`carpeta:${nuevo.trim()}`, async () => {
              try {
                await api('/api/carpetas/renombrar', { metodo: 'POST', cuerpo: { actual, nuevo: nuevo.trim() } });
                avisar('Carpeta renombrada.');
              } catch (err) { avisar(err.message); }
              await recargar();
              if ([...gestionSel.options].some((o) => o.value === nuevo.trim()))
                gestionSel.value = nuevo.trim();
            });
            if (!ok) avisar('Espera: esa carpeta se está tocando.');
          }).then((ok) => { if (!ok) avisar('Espera: esa carpeta se está tocando.'); });
        } }, 'Renombrar')),
      marcarRecurso('gestion-carpetas', h('button', { class: 'boton', type: 'button',
        onclick: () => {
          const nombre = gestionSel.value;
          if (!nombre) return;
          return conGuardaRecursos(['gestion-carpetas', `carpeta:${nombre}`], [], async () => {
            if (!confirm(`¿Eliminar la carpeta «${nombre}»? Sus videos pasan a General.`)) return;
            try {
              await api(`/api/carpetas/${encURI(nombre)}`, { metodo: 'DELETE' });
              avisar('Carpeta eliminada. Sus videos pasaron a General.');
            } catch (err) { avisar(err.message); }
            await recargar();
          }).then((ok) => { if (!ok) avisar('Espera: esa carpeta se está tocando.'); });
        } }, 'Eliminar'))));

  actualizarModo();
  recargar(false);
  let abrirExterno = false;
  try { abrirExterno = sessionStorage.getItem('ve-abrir-seccion') === 'historial'; } catch { /* cerrado */ }
  const secundarios = h('details', { class: 've-seccion', open: abrirExterno || null },
    h('summary', {}, h('span', {}, 'Más'), conteoDescargasExterno),
    h('div', { class: 've-seccion-cuerpo' }, gestion,
      seccionHistorial(), seccionBorrar({ cargarLista, alCambiar: () => recargar() }), estadoEl));
  return h('div', { class: 've-vista' }, seccionSubir({ alTerminar: () => recargar() }), form, bajando,
    nodoProgresoOffline(), secundarios);
}

// Renglón de un video o canción (Ver y Sin conexión).
function tarjetaVideo(v, extra, alTocar) {
  const partes = partesDe(v).length;
  const mini = v.miniatura === false ? null
    : h('img', { class: 've-thumb', src: urlMiniatura(v), alt: '', loading: 'lazy', decoding: 'async',
      onerror: (e) => e.currentTarget.replaceWith(h('span', { class: 've-thumb' })) });
  return h('button', { type: 'button', class: 've-tarjeta', 'data-ve-foco': `ver-${v.id}`,
    style: { width: '100%', font: 'inherit', color: 'inherit', textAlign: 'left', alignItems: 'center', boxShadow: 'none' },
    onclick: alTocar },
  mini || h('span', { class: 've-thumb' }),
  h('span', { class: 've-tarjeta-cuerpo' },
    h('b', { class: 've-titulo', style: { fontWeight: '550' } }, tituloVisible(v)),
    h('span', { class: 've-meta' }, [v.carpeta || 'General', v.duracionSeg ? fmtDur(v.duracionSeg) : '',
      partes > 1 ? `${partes} partes` : '', extra].filter(Boolean).join(' · '))));
}

// ── Vista Ver: los videos listos, buscables y por carpeta ──
function vistaVer(busca) {
  const TAM_PAGINA = 48;
  let videos = null; let q = busca; let mostrados = TAM_PAGINA; let temporizador = null; let mapa = new Map();
  const conteo = h('p', { class: 'fragmento', role: 'status', style: { margin: '0' } }, '');
  const lista = h('div', {}, h('p', { class: 'dj-vacio' }, 'Cargando…'));
  const carpetaSel = h('select', { 'aria-label': 'Carpeta', style: { flex: '1 1 150px', minWidth: '0' },
    onchange: () => { mostrados = TAM_PAGINA; pintar(); } }, h('option', { value: '' }, 'Carpetas'));
  const buscar = h('input', { type: 'search', placeholder: 'Buscar…', 'aria-label': 'Buscar videos', value: q,
    autocomplete: 'off', style: { flex: '2 1 180px', minWidth: '0' },
    oninput: (e) => {
      q = e.target.value;
      clearTimeout(temporizador);
      temporizador = setTimeout(() => { if (lista.isConnected) { mostrados = TAM_PAGINA; pintar(); } }, 150);
    } });

  const tarjeta = (v) => tarjetaVideo(v, estaGuardado(v, mapa) ? 'sin conexión' : '', () => verVideoGlobal(v));

  function pintar() { conFoco(lista, pintarInterna); }
  function pintarInterna() {
    const texto = quitarAcentos(q.trim());
    const carpeta = carpetaSel.value;
    // Sin red solo sale lo que sí abre.
    const visibles = videos.filter((v) => (navigator.onLine || estaGuardado(v, mapa)) && (!carpeta || (v.carpeta || 'General') === carpeta)
      && (!texto || quitarAcentos(`${v.titulo || ''} ${v.carpeta || ''}`).includes(texto)));
    conteo.textContent = `${visibles.length.toLocaleString('es')} video${visibles.length === 1 ? '' : 's'}`;
    if (!visibles.length) {
      lista.replaceChildren(h('p', { class: 'dj-vacio' }, videos.length ? 'Sin resultados.' : 'Todavía no hay videos listos.'),
        ...(videos.length ? [] : [h('a', { class: 'boton', href: '#/agregar' }, 'Agregar un enlace')]));
      return;
    }
    const quedan = visibles.length - Math.min(mostrados, visibles.length);
    lista.replaceChildren(h('div', { class: 've-lista' }, visibles.slice(0, mostrados).map(tarjeta),
      quedan > 0 ? h('div', { class: 'acciones ver-mas' }, h('button', { class: 'boton ve-mostrar-mas', type: 'button',
        onclick: () => { mostrados += TAM_PAGINA; pintar(); enfocarVerMas(lista); } },
      `Ver más (${quedan.toLocaleString('es')} ${quedan === 1 ? 'restante' : 'restantes'})`)) : null));
  }

  async function cargar(forzar) {
    try {
      const datos = await cargarLista(forzar);
      mapa = await guardadosMapa();
      // `forzar` pudo encontrar más videos mientras se leía la lista vieja.
      videos = datos.videos.filter((v) => v.estado === 'listo' && !v.soloAudio)
        .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
      const conteos = new Map();
      for (const v of videos) conteos.set(v.carpeta || 'General', (conteos.get(v.carpeta || 'General') || 0) + 1);
      const previa = carpetaSel.value;
      carpetaSel.replaceChildren(h('option', { value: '' }, 'Carpetas'),
        ...[...conteos].sort((a, b) => a[0].localeCompare(b[0], 'es'))
          .map(([nombre, n]) => h('option', { value: nombre }, `${nombre} (${n})`)));
      carpetaSel.value = conteos.has(previa) ? previa : '';
      pintar();
    } catch (e) {
      if (videos) return;
      lista.replaceChildren(h('p', { class: 'dj-vacio' }, 'No se pudieron cargar los videos.'),
        h('button', { class: 'boton', type: 'button', onclick: () => {
          lista.replaceChildren(h('p', { class: 'dj-vacio' }, 'Cargando…')); cargar(true);
        } }, 'Reintentar'));
    }
  }
  // Primero lo que ya está en memoria; después lo recién bajado.
  const habia = Boolean(listaCache);
  cargar(false).then(() => { if (habia) cargar(true); });
  return h('div', { class: 've-vista' },
    h('div', { class: 've-form-fila' }, buscar, carpetaSel), conteo, lista);
}

// ── Vista Sin conexión: qué está en el aparato, qué baja y qué falta ──
const fmtPeso = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6)).toLocaleString('es')} MB`);
function vistaSinConexion() {
  const TAM_PAGINA = 48;
  let videos = null; let mapa = new Map(); let leidoEn = 0; let temporizador = 0; let temporizadorBusca = 0;
  let grupo = null; let q = ''; let mostrados = TAM_PAGINA; let firma = '';
  const num = (n) => n.toLocaleString('es');
  const resumen = h('p', { role: 'status', style: { margin: '0' } }, 'Cargando…');
  const espacio = h('p', { class: 'fragmento', style: { margin: '0' } }, '');
  const barra = h('progress', { class: 'avance', max: '1', value: '0', 'aria-label': 'Guardado sin conexión', style: { margin: '0' } });
  const ahora = h('div', { class: 've-bajando-ahora' });
  const grupos = h('div', { class: 'seg', role: 'group', 'aria-label': 'Qué mostrar' });
  const lista = h('div', {});
  const buscar = h('input', { type: 'search', placeholder: 'Buscar…', 'aria-label': 'Buscar en sin conexión', autocomplete: 'off',
    oninput: (e) => { q = e.target.value; clearTimeout(temporizadorBusca);
      temporizadorBusca = setTimeout(() => { mostrados = TAM_PAGINA; pintar(true); }, 150); } });

  const bajando = (v) => clavesDe(v).some((c) => offline.enVuelo.has(c.url));
  const problema = (v) => (demasiadoGrande(v) ? 'pesa más de 500 MB: solo con red'
    : clavesDe(v).some((c) => offline.fallos.has(c.url)) ? 'no se pudo; se reintenta solo' : '');
  function repartir() {
    const g = { guardados: [], faltan: [], problemas: [], ahora: [] };
    for (const v of videos) {
      if (v.estado !== 'listo') continue;
      if (estaGuardado(v, mapa)) g.guardados.push(v);
      else if (bajando(v)) { g.ahora.push(v); g.faltan.push(v); }
      else (problema(v) ? g.problemas : g.faltan).push(v);
    }
    g.faltan.sort((a, b) => esMusica(b) - esMusica(a));
    return g;
  }
  const NOMBRES = { guardados: 'Guardados', faltan: 'Faltan', problemas: 'Problemas' };

  function pintar(todo = false) {
    if (!videos) return;
    const g = repartir();
    const listos = g.guardados.length + g.faltan.length + g.problemas.length;
    const canciones = videos.filter(esMusica);
    const conAudio = canciones.filter((v) => mapa.get(v.id)?.has('audio')).length;
    const deVideo = videos.filter((v) => v.estado === 'listo' && !v.soloAudio);
    resumen.textContent = [canciones.length ? `Canciones: ${num(conAudio)} de ${num(canciones.length)}` : '',
      deVideo.length ? `Videos: ${num(deVideo.filter((v) => estaGuardado(v, mapa)).length)} de ${num(deVideo.length)}` : '']
      .filter(Boolean).join(' · ') || 'Todavía no hay nada que guardar.';
    barra.value = listos ? g.guardados.length / listos : 0;
    const enCamino = videos.filter((v) => ['pendiente', 'descargando'].includes(v.estado)).length;
    ahora.replaceChildren(...(g.ahora.length ? [h('h2', {}, 'Descargando ahora'),
      ...g.ahora.map((v) => h('p', { class: 've-baja-fila' }, h('span', {}, tituloVisible(v)),
        h('span', { class: 'fila-dato' }, pesoDe(clavesDe(v)) ? fmtPeso(pesoDe(clavesDe(v))) : '')))] : []),
    ...(enCamino ? [h('p', { class: 'fragmento', style: { margin: '0' } },
      h('a', { href: '#/agregar' }, `${num(enCamino)} más por llegar de internet a tu biblioteca`))] : []));
    // La lista larga solo se rehace si cambió algo: así no brinca al leerla.
    const nueva = `${g.guardados.length}|${g.faltan.length}|${g.problemas.length}`;
    if (!todo && nueva === firma) return;
    firma = nueva;
    const actual = grupo && (g[grupo].length || grupo !== 'problemas') ? grupo : g.guardados.length ? 'guardados' : 'faltan';
    conFoco(grupos, () => grupos.replaceChildren(...Object.entries(NOMBRES)
      .filter(([k]) => k !== 'problemas' || g[k].length)
      .map(([k, nombre]) => h('button', { type: 'button', 'aria-pressed': String(actual === k), 'data-ve-foco': `grupo-${k}`,
        onclick: () => { grupo = k; mostrados = TAM_PAGINA; pintar(true); } }, `${nombre} ${num(g[k].length)}`))));
    const texto = quitarAcentos(q.trim());
    const visibles = g[actual].filter((v) => !texto || quitarAcentos(`${v.titulo || ''} ${v.carpeta || ''}`).includes(texto));
    const tocar = (v) => () => {
      if (!v.soloAudio) { verVideoGlobal(v); return; }
      const cola = visibles.filter((x) => x.soloAudio);
      reproducirAudioGlobal(cola, cola.indexOf(v));
    };
    const quedan = visibles.length - Math.min(mostrados, visibles.length);
    conFoco(lista, () => lista.replaceChildren(visibles.length
      ? h('div', { class: 've-lista' }, visibles.slice(0, mostrados).map((v) => tarjetaVideo(v,
        actual === 'problemas' ? problema(v) : v.soloAudio ? 'canción' : 'video', tocar(v))),
      quedan ? h('div', { class: 'acciones ver-mas' }, h('button', { class: 'boton ve-mostrar-mas', type: 'button',
        onclick: () => { mostrados += TAM_PAGINA; pintar(true); enfocarVerMas(lista); } }, `Ver más (${num(quedan)})`)) : null)
      : h('p', { class: 'dj-vacio' }, texto ? 'Sin resultados.'
        : actual === 'guardados' ? 'Todavía no hay nada guardado.' : 'Todo está guardado ✓')));
  }

  async function leer() {
    leidoEn = Date.now();
    try { videos = (await listaRapida()).videos; }
    catch { if (!videos) resumen.textContent = 'No se pudo cargar la lista. Se intenta al volver la red.'; return; }
    mapa = await guardadosMapa();
    pintar();
    try {
      const { usage } = await navigator.storage.estimate();
      const faltan = videos.filter((v) => v.estado === 'listo' && !demasiadoGrande(v)).flatMap((v) => clavesDe(v)
        .filter((c) => !mapa.get(v.id)?.has(c.n)));
      espacio.textContent = [usage ? `Ocupa ${fmtPeso(usage)} en este aparato` : '',
        pesoDe(faltan) ? `faltan ${fmtPeso(pesoDe(faltan))}` : ''].filter(Boolean).join(' · ');
    } catch { /* el navegador no lo dice */ }
  }
  const raiz = h('div', { class: 've-vista' }, resumen, barra, espacio, nodoProgresoOffline(), ahora, grupos, buscar, lista);
  // Cada archivo avisa; se repinta como mucho una vez por segundo y la
  // copia se vuelve a contar cada 5 (o al cerrar un bloque).
  oirOffline(raiz, (ligero) => {
    if (!ligero) leidoEn = 0;
    if (temporizador) return;
    temporizador = setTimeout(() => {
      temporizador = 0;
      if (raiz.isConnected) { if (Date.now() - leidoEn > 5000) leer(); else pintar(); }
    }, 1000);
  });
  try { sessionStorage.removeItem('dj-videos-offline-descartado'); } catch { /* sin almacenamiento */ }
  offline.avisoRevisadoEn = 0;
  leer().then(() => reGuardarOffline());
  return raiz;
}

// ── App: segmentador Escuchar / Ver / Sin conexión / Agregar ──
const SEGMENTOS = [['escuchar', 'Escuchar'], ['ver', 'Ver'], ['sin-conexion', 'Sin conexión'], ['agregar', 'Agregar']];
let offlineProgramado = false;
// `?q=`: llega de Buscar, ya buscado.
function videosEstados({ id, params } = {}) {
  escucharReproduccion();
  const ALIAS = { historial: 'agregar', carpetas: 'ver' };
  if (ALIAS[id]) {
    try { sessionStorage.setItem('ve-abrir-seccion', id); } catch { /* sin guardar */ }
    location.hash = `#/${ALIAS[id]}`;
    return h('div', { class: 've-app' });
  }
  const segmento = SEGMENTOS.some(([s]) => s === id) ? id : 'escuchar';
  const segmentador = h('div', { class: 'seg', role: 'group',
    'aria-label': 'Secciones de Música y videos' },
  SEGMENTOS.map(([s, nombre]) => h('button', { type: 'button',
    'aria-pressed': String(segmento === s),
    onclick: () => { if (segmento !== s) location.hash = `#/${s}`; } }, nombre)));
  const busca = params?.get('q') || '';
  const contenido = segmento === 'agregar' ? vistaAgregar()
    : segmento === 'ver' ? vistaVer(busca)
      : segmento === 'sin-conexion' ? vistaSinConexion()
        : dj({ sinTitulo: true, busca, local: { audios: audiosGuardados, oir: oirOffline } });
  // Re-guardado offline en este origen, diferido para no competir con
  // la primera carga paginada de Escuchar (60). Al volver la red o la
  // pestaña se retoma donde quedó.
  if (!offlineProgramado) {
    offlineProgramado = true;
    const arrancar = () => { reGuardarOffline(); }; // dedupe también sin red
    setTimeout(arrancar, 3000);
    window.addEventListener('online', () => { offline.sinEspacio = false; offline.fallos.clear(); arrancar(); });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { offline.sinEspacio = false; arrancar(); }
    });
  }
  return h('div', { class: 've-app' },
    tituloVista('Música y videos', null),
    segmentador,
    contenido);
}

export { videosEstados };
