// Service worker: la app abre sin red y los medios guardados suenan sin conexión.
// Los archivos los guarda la página (vistas/videos-estados.js); aquí se sirven,
// con Range recortado, que es lo que piden los reproductores para adelantar.
const VE_OFFLINE = 'dj-videos-offline-v1'; // nunca se borra al actualizar
const APP = 'dj-shell-v1';
const ARCHIVOS = ['./', 'css/app.css', 'css/propio.css', 'js/app.js', 'js/ui.js', 'js/datos.js', 'js/respaldo-datos.js', 'js/vistas/videos-estados.js',
  'js/vistas/dj.js', 'js/vistas/audios-locales.js', 'js/vistas/subir.js', 'manifest.webmanifest', 'icono.svg', 'icono-192.png'];

const abrirCache = (nombre) => caches.open(nombre).catch(() => null);
const buscarEn = async (cache, clave, opciones) => { try { return cache ? await cache.match(clave, opciones) : undefined; } catch { return undefined; } };
const esHtml = (r) => /text\/html/i.test(r.headers.get('content-type') || '');
const putSiCambio = (cache, clave, res) => cache.put(clave, res).catch(() => { /* sin espacio: se sigue */ });

self.addEventListener('install', (e) => e.waitUntil(caches.open(APP).then((c) => c.addAll(ARCHIVOS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (n.startsWith('dj-shell-') && n !== APP) await caches.delete(n);
  await self.clients.claim();
})()));

function parseRangeVE(h, size) {
  if (!h) return null;
  if (String(h).includes(',')) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(h).trim());
  if (!m) return null;
  let s = m[1] === '' ? null : Number(m[1]);
  let e = m[2] === '' ? null : Number(m[2]);
  if (s === null && e === null) return 'unsatisfiable';
  if (s === null) { s = Math.max(0, size - e); e = size - 1; }
  else if (e === null || e >= size) e = size - 1;
  if (s < 0 || s >= size || e < s) return 'unsatisfiable';
  return { start: s, end: e };
}
async function servirVeCache(cache, req) {
  const guardado = await buscarEn(cache, req.url) || await buscarEn(cache, req.url, { ignoreSearch: true });
  if (!guardado) return null;
  const blob = await guardado.blob();
  const total = blob.size;
  const tipo = guardado.headers.get('content-type') || blob.type || 'application/octet-stream';
  const base = { 'content-type': tipo, 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
  let rango = parseRangeVE(req.headers.get('range'), total);
  const ifRange = req.headers.get('if-range');
  if (rango && ifRange) {
    const etag = guardado.headers.get('etag');
    const modificado = guardado.headers.get('last-modified');
    const coincide = (etag && !etag.startsWith('W/') && ifRange === etag)
      || (modificado && ifRange === modificado);
    if (!coincide) rango = null;
  }
  if (rango === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { ...base, 'content-length': '0', 'content-range': `bytes */${total}` } });
  }
  if (!rango) {
    return new Response(req.method === 'HEAD' ? null : blob,
      { status: 200, headers: { ...base, 'content-length': String(total) } });
  }
  const trozo = blob.slice(rango.start, rango.end + 1, tipo);
  return new Response(req.method === 'HEAD' ? null : trozo, { status: 206, headers: {
    ...base, 'content-length': String(trozo.size),
    'content-range': `bytes ${rango.start}-${rango.end}/${total}`,
  } });
}
async function manejarVe(e, url) {
  if (e.request.headers.get('x-dj-verificacion') === '1') return fetch(e.request);
  const cache = await abrirCache(VE_OFFLINE);
  const sinCuerpoSiHead = (res) => (e.request.method === 'HEAD'
    ? new Response(null, { status: res.status, headers: res.headers }) : res);
  if (url.pathname === '/ve/api/lista') {
    const entera = !url.search;
    try {
      const res = await fetch(e.request);
      if (res.ok) { if (entera && cache && e.request.method === 'GET' && !esHtml(res)) e.waitUntil(putSiCambio(cache, url.origin + '/ve/api/lista', res.clone())); return res; }
      if (res.status >= 500) {
        const hit = entera && await buscarEn(cache, url.origin + '/ve/api/lista');
        if (hit) return sinCuerpoSiHead(hit);
      }
      return res;
    } catch {
      const hit = entera && await buscarEn(cache, url.origin + '/ve/api/lista');
      if (hit) return sinCuerpoSiHead(hit);
      return new Response(JSON.stringify({ ok: false, error: 'Sin conexión.' }),
        { status: 503, headers: { 'content-type': 'application/json;charset=utf-8' } });
    }
  }
  if (url.pathname.endsWith('/subtitulos')) {
    try {
      const res = await fetch(e.request);
      if (res.ok) { if (cache && e.request.method === 'GET' && !esHtml(res)) e.waitUntil(putSiCambio(cache, url.origin + url.pathname, res.clone())); return res; }
      if (res.status >= 500) {
        const hit = await buscarEn(cache, url.origin + url.pathname) || await buscarEn(cache, e.request.url, { ignoreSearch: true });
        if (hit) return sinCuerpoSiHead(hit);
      }
      return res;
    } catch {
      const hit = await buscarEn(cache, url.origin + url.pathname) || await buscarEn(cache, e.request.url, { ignoreSearch: true });
      if (hit) return sinCuerpoSiHead(hit);
      return new Response('WEBVTT\n', { status: 503, headers: { 'content-type': 'text/vtt;charset=utf-8' } });
    }
  }
  if (url.pathname.startsWith('/ve/miniatura/')) {
    const claveMini = url.origin + url.pathname;
    const hit = await buscarEn(cache, claveMini) || await buscarEn(cache, e.request.url, { ignoreSearch: true });
    if (hit) return sinCuerpoSiHead(hit);
    try {
      const res = await fetch(e.request);
      if (res.ok && cache && e.request.method === 'GET' && !esHtml(res)) e.waitUntil(cache.put(claveMini, res.clone()).catch(() => { /* sin espacio: se sigue */ }));
      return res;
    } catch { return new Response('', { status: 503 }); }
  }
  if (url.pathname.startsWith('/ve/video/')) {
    const desdeCache = await servirVeCache(cache, e.request);
    if (desdeCache) return desdeCache;
    try { return await fetch(e.request); }
    catch {
      return new Response('Sin conexión y aún no está guardado en este aparato.',
        { status: 503, headers: { 'content-type': 'text/plain;charset=utf-8' } });
    }
  }
  return fetch(e.request);
}

// La app: red primero, para que los cambios lleguen solos; sin red, la copia.
async function servirApp(e) {
  const cache = await abrirCache(APP);
  const clave = e.request.mode === 'navigate' ? './' : e.request;
  try {
    const r = await fetch(e.request);
    if (r.ok && cache) e.waitUntil(putSiCambio(cache, clave, r.clone()));
    return r;
  } catch { return (await buscarEn(cache, clave)) || new Response('Sin conexión.', { status: 503 }); }
}
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || (e.request.method !== 'GET' && e.request.method !== 'HEAD')) return;
  if (url.pathname.startsWith('/ve/')) e.respondWith(manejarVe(e, url));
  else if (e.request.method === 'GET' && !url.pathname.startsWith('/api/')) e.respondWith(servirApp(e));
});
