// Arranque: entrada con llave, pestañas por #ruta y service worker.
import { h, avisar } from './ui.js';
import { videosEstados } from './vistas/videos-estados.js';

const vista = document.getElementById('vista');
const salir = document.getElementById('btn-salir');
let dentro = false;

function pintar() {
  if (!dentro) return;
  const [ruta, consulta] = location.hash.replace(/^#\/?/, '').split('?');
  vista.replaceChildren(videosEstados({ id: ruta || 'escuchar', params: new URLSearchParams(consulta) }));
  window.scrollTo(0, 0);
}
function entrar(mensaje = '') {
  dentro = false; salir.hidden = true;
  const llave = h('input', { type: 'password', autocomplete: 'current-password', required: true, placeholder: 'Tu llave', 'aria-label': 'Llave' });
  const error = h('p', { role: 'alert', class: 'dj-vacio' }, mensaje);
  vista.replaceChildren(h('form', { class: 'entrar', onsubmit: async (e) => {
    e.preventDefault(); error.textContent = '';
    try {
      const r = await fetch('/api/entrar', { method: 'POST', headers: { 'content-type': 'application/json', 'x-dj-videos': '1' }, body: JSON.stringify({ llave: llave.value }) });
      if (r.ok) abrir(); else error.textContent = (await r.json().catch(() => ({}))).error || 'No se pudo entrar.';
    } catch { error.textContent = 'Sin conexión.'; }
  } }, h('h1', {}, 'DJ Videos'), llave, h('button', { class: 'boton primario', type: 'submit' }, 'Entrar'), error));
}
function abrir() { dentro = true; salir.hidden = false; pintar(); }

window.addEventListener('hashchange', pintar);
window.addEventListener('dj-sesion-caducada', () => { if (dentro) entrar('Tu sesión terminó. Entra otra vez.'); });
salir.addEventListener('click', async () => {
  try { await fetch('/api/salir', { method: 'POST', headers: { 'x-dj-videos': '1' } }); location.reload(); }
  catch { avisar('Sin conexión: no se pudo salir.'); }
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// Sin red se abre igual: solo muestra lo que ya está guardado en este aparato.
fetch('/api/sesion', { cache: 'no-store' }).then((r) => (r.status === 401 ? entrar() : abrir()), abrir);
