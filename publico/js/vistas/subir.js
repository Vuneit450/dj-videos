// Subir archivos propios y borrar los que ya no se quieren.
import { h, avisar, encURI } from '../ui.js';
import { leerJsonRespuesta, errorHttp } from '../datos.js';

const TROZO = 20 * 1024 * 1024; // R2 pide trozos iguales de 5 MB o más
export const CARPETAS_MUSICA = ['Otros', 'Pop', 'Electrónica', 'Bachata', 'Urbano - Reguetón', 'Brasileño - Sertanejo',
  'Rap - Hip hop', 'Regional mexicano', 'Lo-fi - Chill', 'Balada - Romántica', 'Cumbia', 'Rock', 'Salsa'];

async function pedir(ruta, metodo, cuerpo, tipo) {
  const r = await fetch(`/ve/api/${ruta}`, { method: metodo, body: cuerpo,
    headers: { 'x-dj-videos': '1', ...(tipo ? { 'content-type': tipo } : {}) } });
  const datos = await leerJsonRespuesta(r);
  if (r.status === 401) window.dispatchEvent(new CustomEvent('dj-sesion-caducada'));
  if (!r.ok) throw errorHttp(r.status, datos.error);
  return datos;
}
const pedirJson = (ruta, metodo, datos) => pedir(ruta, metodo, JSON.stringify(datos), 'application/json');

function medirDuracion(archivo, esAudio) {
  return new Promise((listo) => {
    const medio = document.createElement(esAudio ? 'audio' : 'video');
    const url = URL.createObjectURL(archivo);
    const fin = (s) => { clearTimeout(reloj); URL.revokeObjectURL(url); listo(Number.isFinite(s) && s > 0 ? Math.round(s) : null); };
    const reloj = setTimeout(() => fin(null), 8000);
    medio.preload = 'metadata';
    medio.onloadedmetadata = () => fin(medio.duration);
    medio.onerror = () => fin(null);
    medio.src = url;
  });
}
async function conReintento(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) { if (i === 2 || (e.estado && e.estado < 500 && e.estado !== 429)) throw e; await new Promise((r) => setTimeout(r, 1500 * (i + 1))); }
  }
}
async function subirUno(archivo, carpeta, alAvanzar) {
  const ext = archivo.name.split('.').pop().toLowerCase();
  const esAudio = archivo.type ? archivo.type.startsWith('audio/') : ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'opus', 'flac'].includes(ext);
  const { id, subida } = await pedirJson('subidas', 'POST', {
    titulo: archivo.name.replace(/\.[^.]+$/, ''), tipo: archivo.type || (esAudio ? 'audio/mpeg' : 'video/mp4'), tamano: archivo.size,
    soloAudio: esAudio, carpeta: carpeta || (esAudio ? 'Otros' : 'General'), duracionSeg: await medirDuracion(archivo, esAudio) });
  const base = `subidas/${encURI(id)}/${encURI(subida)}`;
  try {
    const partes = [];
    for (let i = 0; i * TROZO < archivo.size; i++) {
      partes.push(await conReintento(() => pedir(`${base}/${i + 1}`, 'PUT', archivo.slice(i * TROZO, (i + 1) * TROZO), 'application/octet-stream')));
      alAvanzar(Math.min(1, ((i + 1) * TROZO) / archivo.size));
    }
    await conReintento(() => pedirJson(base, 'POST', { partes }));
  } catch (e) { pedir(base, 'DELETE').catch(() => {}); throw e; }
}

export function seccionSubir({ alTerminar }) {
  const estado = h('p', { class: 've-contador', role: 'status' }, '');
  const carpeta = h('select', { 'aria-label': 'Carpeta para lo que subas' }, h('option', { value: '' }, 'Automática'),
    CARPETAS_MUSICA.map((c) => h('option', { value: c }, c)), h('option', { value: 'Cursos' }, 'Cursos'));
  const archivos = h('input', { type: 'file', multiple: true, accept: 'audio/*,video/*', 'aria-label': 'Archivos de música o video',
    onchange: async () => {
      const lista = [...archivos.files]; if (!lista.length) return;
      archivos.disabled = true;
      const fallas = [];
      for (const [i, a] of lista.entries()) {
        const pintar = (p) => { estado.textContent = `Subiendo ${i + 1} de ${lista.length}: ${a.name} · ${Math.round(p * 100)} %`; };
        pintar(0);
        try { await subirUno(a, carpeta.value, pintar); } catch (e) { fallas.push(`${a.name}: ${e.message}`); }
      }
      archivos.disabled = false; archivos.value = '';
      const bien = lista.length - fallas.length;
      estado.textContent = [bien ? `${bien} subido${bien === 1 ? '' : 's'}.` : '', fallas.length ? `No se pudo: ${fallas.join(' · ')}` : ''].filter(Boolean).join(' ');
      alTerminar();
    } });
  return h('section', { class: 've-form', 'aria-label': 'Subir archivos' },
    h('h2', { style: { margin: '0' } }, 'Subir mis archivos'),
    archivos, h('div', { class: 've-form-fila' }, h('label', {}, 'Carpeta', carpeta)), estado);
}

async function olvidarCopia(id) {
  try {
    const cache = await caches.open('dj-videos-offline-v1');
    const mias = [`/ve/video/${encURI(id)}`, `/ve/miniatura/${encURI(id)}`];
    for (const r of await cache.keys()) {
      const { pathname } = new URL(r.url);
      if (mias.some((m) => pathname === m || pathname.startsWith(`${m}/`))) await cache.delete(r);
    }
  } catch { /* sin copia en este aparato */ }
}
export function seccionBorrar({ cargarLista, alCambiar }) {
  let videos = []; let q = '';
  const lista = h('div', { class: 've-historial-lista' });
  const buscar = h('input', { class: 'apps-buscar ve-seccion-buscar', type: 'search', placeholder: 'Buscar…', 'aria-label': 'Buscar qué borrar',
    oninput: (e) => { q = e.target.value.trim().toLowerCase(); pintar(); } });
  function pintar() {
    const visibles = videos.filter((v) => !q || String(v.titulo).toLowerCase().includes(q));
    lista.replaceChildren(...visibles.slice(0, 50).map((v) => h('div', { class: 've-hist-fila' },
      h('div', { class: 've-hist-cuerpo' }, h('div', { class: 've-hist-titulo' }, v.titulo), h('p', { class: 've-hist-meta' }, v.carpeta || 'General')),
      h('button', { class: 'boton', type: 'button', onclick: async (e) => {
        if (!confirm(`¿Borrar «${v.titulo}» para siempre?`)) return;
        const boton = e.currentTarget; boton.disabled = true;
        try {
          await pedir(`videos/${encURI(v.id)}`, 'DELETE');
          videos = videos.filter((x) => x.id !== v.id); await olvidarCopia(v.id); avisar('Borrado.'); pintar(); alCambiar();
        } catch (err) { avisar(err.message); boton.disabled = false; }
      } }, 'Borrar'))),
    visibles.length > 50 ? h('p', { class: 'dj-vacio' }, `${visibles.length - 50} más: búscalos por nombre.`)
      : visibles.length ? '' : h('p', { class: 'dj-vacio' }, 'Nada que mostrar.'));
  }
  return h('details', { class: 've-seccion', ontoggle: async (e) => {
    if (!e.currentTarget.open) return;
    try { videos = (await cargarLista(true)).videos; pintar(); } catch (err) { lista.replaceChildren(h('p', { class: 'dj-vacio' }, err.message)); }
  } }, h('summary', {}, h('span', {}, 'Borrar archivos')), h('div', { class: 've-seccion-cuerpo' }, h('div', { class: 've-seccion-fila' }, buscar), lista));
}
