// DJ Videos: servidor en Cloudflare Workers + R2.
//   medios/<id>        archivo de audio o video        miniaturas/<id>  portada (opcional)
//   indice.json        lista, carpetas e historial     subidas/<id>.json  subida a medias
// Una sola llave (secreto LLAVE) para entrar; no hay cuentas.
const INDICE = 'indice.json';
const GENEROS = new Set(['Pop', 'Electrónica', 'Bachata', 'Urbano - Reguetón', 'Brasileño - Sertanejo', 'Rap - Hip hop',
  'Regional mexicano', 'Lo-fi - Chill', 'Balada - Romántica', 'Cumbia', 'Rock', 'Salsa', 'Me gusta', 'Otros']);
const RESERVADAS = new Set(['Favoritos', 'Recientes', 'Más escuchadas', '__nueva__']);
const CALIDADES = new Set(['360p', '480p', '720p', '1080p', 'mejor']);
const MAX_BYTES = 4e9;
const SESION_S = 90 * 24 * 3600;
const COLGADA_MS = 40 * 60 * 1000;

class Falla extends Error { constructor(estado, mensaje) { super(mensaje); this.estado = estado; } }
const json = (d, estado = 200, extra = {}) => new Response(JSON.stringify(d), { status: estado,
  headers: { 'content-type': 'application/json;charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra } });
const ahora = () => new Date().toISOString();
const texto = (v, tope) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, tope);
const sinAcentos = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const positivo = (n) => (Number.isFinite(Number(n)) && Number(n) > 0 ? Math.round(Number(n)) : null);
function carpetaValida(v, defecto) {
  const c = texto(v, 41);
  if (!c && defecto) return defecto;
  if (!c || c.length > 40 || /[\\/]/.test(c) || RESERVADAS.has(c)) throw new Falla(400, 'Ese nombre de carpeta no se puede usar.');
  return c;
}

// ── Llave y sesión ──
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function firma(env, dato) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.LLAVE), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(dato)));
}
function iguales(a, b) { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
// Se comparan firmas, no textos: así el tiempo de respuesta no dice nada de la llave.
const llaveBuena = async (env, llave) => iguales(await firma(env, `llave:${llave}`), await firma(env, `llave:${env.LLAVE}`));
async function autorizado(req, env) {
  const directa = req.headers.get('x-llave');
  if (directa) return llaveBuena(env, directa);
  // La cabecera propia impide que otra página escriba con tu sesión.
  if (req.method !== 'GET' && req.method !== 'HEAD' && !req.headers.get('x-dj-videos')) return false;
  const [, vence, f] = /(?:^|;\s*)dj_sesion=(\d+)\.([0-9a-f]{64})/.exec(req.headers.get('cookie') || '') || [];
  return Boolean(vence) && Number(vence) > Date.now() / 1000 && iguales(f, await firma(env, `sesion:${vence}`));
}
const galleta = (url, valor, s) => `dj_sesion=${valor}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${s}${url.protocol === 'https:' ? '; Secure' : ''}`;

// ── Índice: un solo JSON; se reescribe solo si nadie lo cambió en medio ──
async function leerIndice(env) {
  const o = await env.MEDIOS.get(INDICE);
  const d = o ? await o.json() : {};
  return { etag: o?.etag, videos: d.videos || [], carpetas: d.carpetas || [], historial: d.historial || [] };
}
async function cambiar(env, fn) {
  for (let i = 0; i < 10; i++) {
    const { etag, ...d } = await leerIndice(env);
    const r = fn(d);
    const ok = await env.MEDIOS.put(INDICE, JSON.stringify(d), { onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
    if (ok) return r;
    await new Promise((s) => setTimeout(s, 40 * (i + 1) + Math.random() * 80));
  }
  throw new Falla(503, 'Hay muchos cambios a la vez: reintenta.');
}
const buscarVideo = (d, id) => { const v = d.videos.find((x) => x.id === id); if (!v) throw new Falla(404, 'No encontrado.'); return v; };
const tocar = (env, id, cambios) => cambiar(env, (d) => Object.assign(buscarVideo(d, id), cambios, { actualizado: ahora() }));

// ── Lista: la página la pide entera o, para Escuchar, por páginas ──
function listar(d, params) {
  let videos = [...d.videos].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  const conteo = new Map([['General', 0], ...d.carpetas.map((c) => [c, 0])]);
  for (const v of videos) conteo.set(v.carpeta, (conteo.get(v.carpeta) || 0) + 1);
  const salida = { ok: true, carpetas: [...conteo].map(([nombre, n]) => ({ nombre, conteo: n })) };
  if (params.get('audios') === '1') {
    const duracion = (v) => v.duracionAudioSeg || v.duracionSeg || 0;
    const conteos = (l) => { const m = new Map(); for (const v of l) { const c = m.get(v.carpeta) || { nombre: v.carpeta, conteo: 0, duracion: 0 }; c.conteo++; c.duracion += duracion(v); m.set(v.carpeta, c); } return [...m.values()]; };
    videos = videos.filter((v) => v.estado === 'listo' && v.tieneAudio && v.carpeta !== 'Cursos' && (v.soloAudio || GENEROS.has(v.carpeta)));
    salida.conteos = conteos(videos);
    const q = sinAcentos(texto(params.get('q'), 100));
    if (q) videos = videos.filter((v) => sinAcentos(v.titulo).includes(q) || sinAcentos(v.carpeta).includes(q));
    salida.conteosFiltro = conteos(videos);
    if (params.get('ids') !== null) { const ids = new Set(params.get('ids').split(',').slice(0, 200)); videos = videos.filter((v) => ids.has(v.id)); }
    const porTitulo = (a, b) => a.titulo.localeCompare(b.titulo, 'es');
    if (params.get('orden') === 'az') videos.sort(porTitulo);
    if (params.get('orden') === 'duracion') videos.sort((a, b) => duracion(b) - duracion(a) || porTitulo(a, b));
  }
  if (params.get('carpeta') !== null) videos = videos.filter((v) => v.carpeta === params.get('carpeta'));
  salida.total = videos.length;
  if (params.get('audios') === '1' || params.get('limite') !== null) {
    const limite = Math.min(1000, Math.max(1, parseInt(params.get('limite') || '60', 10) || 60));
    const desde = Math.max(0, parseInt(params.get('desde') || '0', 10) || 0);
    Object.assign(salida, { desde, limite, siguiente: desde + limite < videos.length ? desde + limite : null });
    videos = videos.slice(desde, desde + limite);
  }
  return { ...salida, videos };
}

// ── Medios con Range ──
async function servir(env, req, clave) {
  const h = (o) => new Headers({ 'content-type': o.httpMetadata?.contentType || 'application/octet-stream', etag: o.httpEtag,
    'accept-ranges': 'bytes', 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox' });
  const cabeza = await env.MEDIOS.head(clave);
  if (!cabeza) throw new Falla(404, 'No encontrado.');
  const total = cabeza.size;
  let rango = null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || '');
  const si = req.headers.get('if-range');
  if (m && (m[1] || m[2]) && (!si || si === cabeza.httpEtag)) {
    const a = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2]));
    const b = m[1] && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
    if (a > b || a >= total) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${total}` } });
    rango = { offset: a, length: b - a + 1 };
  }
  const cab = h(cabeza);
  cab.set('content-length', String(rango ? rango.length : total));
  if (rango) cab.set('content-range', `bytes ${rango.offset}-${rango.offset + rango.length - 1}/${total}`);
  if (req.method === 'HEAD') return new Response(null, { status: rango ? 206 : 200, headers: cab });
  const o = await env.MEDIOS.get(clave, { ...(rango ? { range: rango } : {}), onlyIf: { etagMatches: cabeza.etag } });
  if (!o?.body) throw new Falla(503, 'El archivo cambió: reintenta.');
  return new Response(o.body, { status: rango ? 206 : 200, headers: cab });
}

// ── Cola de enlaces (la vacía scripts/descargar.mjs) ──
async function idDeEnlace(crudo) {
  let u; try { u = new URL(crudo); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || crudo.length > 2000) return null;
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|igsh|si$)/.test(k)) u.searchParams.delete(k);
  return { url: u.href, id: 'w' + hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(u.href))).slice(0, 20) };
}
async function encolar(env, c) {
  if (!Array.isArray(c.urls) || !c.urls.length || c.urls.length > 200) throw new Falla(400, 'Manda de 1 a 200 enlaces.');
  const soloAudio = c.modo === 'solo-audio';
  const carpeta = carpetaValida(c.carpeta, soloAudio ? 'Otros' : 'General');
  const invalidas = []; const buenos = new Map();
  for (const x of c.urls) { const e = await idDeEnlace(String(x)); if (e) buenos.set(e.id, e); else invalidas.push(texto(x, 200)); }
  return cambiar(env, (d) => {
    const r = { ok: true, agregadas: 0, duplicadas: 0, invalidas, repetidos: [] };
    for (const { id, url } of buenos.values()) {
      const v = d.videos.find((x) => x.id === id);
      if (v && v.estado !== 'error') { r.duplicadas++; continue; }
      if (!v && !c.repetidoConfirmado && d.historial.some((x) => x.id === id)) { r.repetidos.push({ id, url }); continue; }
      const nuevo = { id, url, titulo: v?.titulo || url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 120), estado: 'pendiente', carpeta, soloAudio,
        calidad: CALIDADES.has(c.calidad) ? c.calidad : '720p', miniatura: false, fecha: ahora(), actualizado: ahora() };
      if (v) d.videos[d.videos.indexOf(v)] = nuevo; else d.videos.push(nuevo);
      r.agregadas++;
    }
    return r;
  });
}

// ── Subidas por trozos (página y descargador) ──
async function empezarSubida(env, c) {
  const tamano = positivo(c.tamano); const tipo = String(c.tipo || '').toLowerCase();
  if (!/^(audio|video)\/[a-z0-9.+-]{1,60}$/.test(tipo)) throw new Falla(400, 'Solo música o videos.');
  if (!tamano || tamano > MAX_BYTES) throw new Falla(400, 'El archivo está vacío o pasa de 4 GB.');
  const soloAudio = c.soloAudio === true;
  if (c.id !== undefined) buscarVideo(await leerIndice(env), c.id);
  const id = c.id ?? 'a' + crypto.randomUUID().replaceAll('-', '').slice(0, 20);
  const datos = { titulo: texto(c.titulo, 300) || 'Sin título', carpeta: carpetaValida(c.carpeta, soloAudio ? 'Otros' : 'General'), soloAudio, tamano, duracionSeg: positivo(c.duracionSeg) };
  const s = await env.MEDIOS.createMultipartUpload(`medios/${id}`, { httpMetadata: { contentType: tipo } });
  await env.MEDIOS.put(`subidas/${id}.json`, JSON.stringify(datos));
  return { ok: true, id, subida: s.uploadId };
}
async function terminarSubida(env, id, subida, partes) {
  const o = await env.MEDIOS.get(`subidas/${id}.json`);
  if (!o) { if ((await leerIndice(env)).videos.some((v) => v.id === id && v.estado === 'listo')) return { ok: true, id }; throw new Falla(404, 'Esa subida ya no existe.'); }
  const datos = await o.json();
  let hecho = null;
  try { hecho = await env.MEDIOS.resumeMultipartUpload(`medios/${id}`, subida).complete(partes); }
  catch (e) { hecho = await env.MEDIOS.head(`medios/${id}`); if (!hecho) throw new Falla(400, 'No se pudo armar el archivo.'); }
  if (hecho.size !== datos.tamano) { await env.MEDIOS.delete([`medios/${id}`, `subidas/${id}.json`]); throw new Falla(400, 'El archivo llegó incompleto.'); }
  const miniatura = Boolean(await env.MEDIOS.head(`miniaturas/${id}`));
  await cambiar(env, (d) => {
    const v = d.videos.find((x) => x.id === id);
    const nuevo = { ...(v || { id, fecha: ahora() }), ...datos, carpeta: v?.carpeta || datos.carpeta, estado: 'listo', tieneAudio: datos.soloAudio, miniatura, actualizado: ahora() };
    delete nuevo.motivo; delete nuevo.porcentaje;
    if (v) d.videos[d.videos.indexOf(v)] = nuevo; else d.videos.push(nuevo);
    d.historial = [{ id, titulo: nuevo.titulo, carpeta: nuevo.carpeta, soloAudio: nuevo.soloAudio, veces: 1, ultimaVez: ahora(), guardado: true }, ...d.historial.filter((x) => x.id !== id)].slice(0, 5000);
  });
  await env.MEDIOS.delete(`subidas/${id}.json`);
  return { ok: true, id };
}
const cuerpoDe = async (req) => { const c = await req.json().catch(() => null); if (!c || typeof c !== 'object') throw new Falla(400, 'Datos no válidos.'); return c; };

async function api(req, env, url, p) {
  const m = req.method; let r;
  if (p === '/lista' && m === 'GET') return listar(await leerIndice(env), url.searchParams);
  if (p === '/cola' && m === 'POST') return encolar(env, await cuerpoDe(req));
  if (p === '/cola' && m === 'GET') {
    const viejo = new Date(Date.now() - COLGADA_MS).toISOString();
    return { ok: true, videos: (await leerIndice(env)).videos.filter((v) => v.estado === 'pendiente' || (v.estado === 'descargando' && v.actualizado < viejo)).sort((a, b) => a.fecha.localeCompare(b.fecha)) };
  }
  if (p === '/historial' && m === 'GET') return { ok: true, historial: (await leerIndice(env)).historial };
  if ((r = /^\/historial\/([^/]+)$/.exec(p)) && m === 'DELETE') { await cambiar(env, (d) => { d.historial = d.historial.filter((x) => x.id !== r[1]); }); return { ok: true }; }
  if (p === '/carpetas' && m === 'POST') {
    const n = carpetaValida((await cuerpoDe(req)).nombre);
    await cambiar(env, (d) => { if (n === 'General' || d.carpetas.includes(n)) throw new Falla(409, 'Esa carpeta ya existe.'); d.carpetas.push(n); });
    return { ok: true };
  }
  const mover = (d, de, a) => { for (const v of d.videos) if (v.carpeta === de) { v.carpeta = a; v.actualizado = ahora(); } d.carpetas = d.carpetas.filter((c) => c !== de); };
  if (p === '/carpetas/renombrar' && m === 'POST') {
    const c = await cuerpoDe(req); const nuevo = carpetaValida(c.nuevo);
    if (c.actual === 'General') throw new Falla(400, 'General no se puede renombrar.');
    await cambiar(env, (d) => { mover(d, c.actual, nuevo); if (nuevo !== 'General' && !d.carpetas.includes(nuevo)) d.carpetas.push(nuevo); });
    return { ok: true };
  }
  if ((r = /^\/carpetas\/([^/]+)$/.exec(p)) && m === 'DELETE') {
    if (r[1] === 'General') throw new Falla(400, 'General no se puede eliminar.');
    await cambiar(env, (d) => mover(d, r[1], 'General')); return { ok: true };
  }
  if (p === '/subidas' && m === 'POST') return empezarSubida(env, await cuerpoDe(req));
  if ((r = /^\/subidas\/([aw][0-9a-f]{20})\/([^/]+)(?:\/(\d{1,4}))?$/.exec(p))) {
    const [, id, subida, n] = r;
    if (n && m === 'PUT') { const t = await env.MEDIOS.resumeMultipartUpload(`medios/${id}`, subida).uploadPart(Number(n), req.body); return { partNumber: t.partNumber, etag: t.etag }; }
    if (!n && m === 'POST') return terminarSubida(env, id, subida, (await cuerpoDe(req)).partes);
    if (!n && m === 'DELETE') { await env.MEDIOS.resumeMultipartUpload(`medios/${id}`, subida).abort().catch(() => {}); await env.MEDIOS.delete(`subidas/${id}.json`); return { ok: true }; }
  }
  if ((r = /^\/videos\/([^/]+)(?:\/(progreso|error|miniatura))?$/.exec(p))) {
    const [, id, accion] = r;
    if (!accion && m === 'DELETE') {
      await cambiar(env, (d) => { d.videos = d.videos.filter((v) => v.id !== id); });
      await env.MEDIOS.delete([`medios/${id}`, `miniaturas/${id}`]); return { ok: true };
    }
    if (accion === 'progreso' && m === 'POST') { const c = await cuerpoDe(req); await tocar(env, id, { estado: 'descargando', porcentaje: Math.min(100, Math.max(0, Number(c.porcentaje) || 0)), ...(c.titulo ? { titulo: texto(c.titulo, 300) } : {}) }); return { ok: true }; }
    if (accion === 'error' && m === 'POST') { await tocar(env, id, { estado: 'error', motivo: texto((await cuerpoDe(req)).motivo, 500) || 'No se pudo descargar.' }); return { ok: true }; }
    if (accion === 'miniatura' && m === 'PUT') {
      buscarVideo(await leerIndice(env), id);
      const b = await req.arrayBuffer(); if (b.byteLength > 5e6) throw new Falla(413, 'La portada pesa demasiado.');
      await env.MEDIOS.put(`miniaturas/${id}`, b, { httpMetadata: { contentType: 'image/jpeg' } }); return { ok: true };
    }
  }
  throw new Falla(404, 'No existe.');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      let p; try { p = decodeURIComponent(url.pathname); } catch { throw new Falla(400, 'Dirección no válida.'); }
      if (!p.startsWith('/api/') && !p.startsWith('/ve/')) return env.ASSETS.fetch(req);
      if (String(env.LLAVE || '').length < 16) throw new Falla(500, 'Falta configurar LLAVE (16 caracteres o más). Mira el README.');
      if (p === '/api/entrar' && req.method === 'POST') {
        if (!req.headers.get('x-dj-videos')) throw new Falla(403, 'No permitido.');
        if (!await llaveBuena(env, String((await cuerpoDe(req)).llave || ''))) { await new Promise((s) => setTimeout(s, 800)); throw new Falla(403, 'Llave incorrecta.'); }
        const vence = Math.floor(Date.now() / 1000) + SESION_S;
        return json({ ok: true }, 200, { 'set-cookie': galleta(url, `${vence}.${await firma(env, `sesion:${vence}`)}`, SESION_S) });
      }
      if (!await autorizado(req, env)) throw new Falla(401, 'Entra con tu llave.');
      if (p === '/api/sesion') return json({ ok: true });
      if (p === '/api/salir' && req.method === 'POST') return json({ ok: true }, 200, { 'set-cookie': galleta(url, '', 0) });
      if (p.startsWith('/ve/api/')) return json(await api(req, env, url, p.slice(7)));
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new Falla(405, 'No permitido.');
      let r;
      if ((r = /^\/ve\/video\/([aw][0-9a-f]{20})(?:\/audio|\/temporal-verificacion)?$/.exec(p))) return await servir(env, req, `medios/${r[1]}`);
      if ((r = /^\/ve\/miniatura\/([aw][0-9a-f]{20})$/.exec(p))) return await servir(env, req, `miniaturas/${r[1]}`);
      throw new Falla(404, 'No existe.');
    } catch (e) {
      if (!(e instanceof Falla)) console.error(e);
      return json({ ok: false, error: e instanceof Falla ? e.message : 'Algo falló en el servidor.' }, e.estado || 500);
    }
  },
};
