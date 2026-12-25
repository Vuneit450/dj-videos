import { vigilarTrabajo, h, tituloVista, icono, avisar, encURI, enfocarVerMas } from '../ui.js';
import { leerJsonRespuesta, errorHttp } from '../datos.js';
import * as respaldo from '../respaldo-datos.js';
import { responderAudios } from './audios-locales.js';

const VE = '/ve';

const LISTAS_PROPIAS = new Set(['Favoritos', 'Recientes', 'Más escuchadas']);
// Qué cuenta como música lo decide el servidor con ?audios=1.

const urlAudio = (a) => `${VE}/video/${encURI(a.id)}/audio`;
const urlArte = (a) => `${VE}/miniatura/${encURI(a.id)}`;
const fmt = (s) => {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  const m = Math.floor(s / 60); const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
};
const fmtTotal = (seg) => {
  seg = Number(seg);
  if (!Number.isFinite(seg) || seg <= 0) return '';
  const minutos = Math.round(seg / 60);
  const horas = Math.floor(minutos / 60); const min = minutos % 60;
  return horas ? `${horas} h ${String(min).padStart(2, '0')} min` : `${min} min`;
};
const plural = (n, singular, plural_) => `${n.toLocaleString('es')} ${n === 1 ? singular : plural_}`;
// Conteos del servidor saneados: números válidos y una fila por
// carpeta (si el servidor repite un género, se fusiona sumando; sin
// esto salían dos tarjetas iguales y el total no cuadraba).
const normalizarConteos = (lista) => {
  const porNombre = new Map();
  for (const c of Array.isArray(lista) ? lista : []) {
    const nombre = String(c?.nombre || '').trim();
    if (!nombre) continue;
    const conteo = Math.max(0, Math.floor(Number(c.conteo) || 0));
    const duracion = Math.max(0, Number(c.duracion) || 0);
    const previo = porNombre.get(nombre);
    if (previo) { previo.conteo += conteo; previo.duracion += duracion; }
    else porNombre.set(nombre, { nombre, conteo, duracion });
  }
  return [...porNombre.values()];
};
// «Canción — Artista» → canción y artista (último « — »).
const partir = (a) => {
  let t = String(a?.titulo || '').trim();
  // Título que es solo el id crudo (sp:…, ig:…): no se muestra.
  if (!t || t === a?.id || t === `Video ${a?.id}` || /^(sp|ig|yt|fb):\S+$/.test(t)) t = 'Sin título';
  const i = t.lastIndexOf(' — ');
  return i > 0 ? { cancion: t.slice(0, i), artista: t.slice(i + 3) } : { cancion: t, artista: '' };
};
const guardar = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };
const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const leerJSON = (k, def) => { try { return JSON.parse(leer(k)) ?? def; } catch { return def; } };

const favoritos = new Set();
const refrescarFavoritos = () => {
  const crudos = leerJSON('dj-favoritos', []);
  favoritos.clear();
  if (Array.isArray(crudos))
    for (const id of crudos) if (typeof id === 'string' && id) favoritos.add(id);
};
refrescarFavoritos();
const esFavorita = (a) => !!a && favoritos.has(a.id);
function alternarFavorita(a) {
  if (!a) return false;
  refrescarFavoritos();
  if (favoritos.has(a.id)) favoritos.delete(a.id); else favoritos.add(a.id);
  if (!guardar('dj-favoritos', JSON.stringify([...favoritos]))) {
    refrescarFavoritos();
    avisar('No se guardó. Revisa el espacio.');
  } else respaldo.anotar('dj');
  pintarFavorito();
  document.querySelectorAll(`.dj-track-fav[data-id="${CSS.escape(a.id)}"]`).forEach((b) => {
    const on = esFavorita(a);
    b.textContent = on ? '♥' : '♡';
    b.classList.toggle('activo', on);
    b.setAttribute('aria-pressed', String(on));
  });
  return esFavorita(a);
}
respaldo.registrar(respaldo.adaptadorLista('dj', 'dj-favoritos', {
  alAplicar() {
    refrescarFavoritos();
    pintarFavorito();
    document.querySelectorAll('.dj-track-fav').forEach((b) => {
      const on = favoritos.has(b.dataset.id);
      b.textContent = on ? '♥' : '♡';
      b.classList.toggle('activo', on);
      b.setAttribute('aria-pressed', String(on));
    });
  },
}));
const escuchas = Object.create(null);
function sanearEscuchas(crudas) {
  const salida = Object.create(null);
  if (crudas && typeof crudas === 'object' && !Array.isArray(crudas)) {
    for (const [id, e] of Object.entries(crudas)) {
      if (!id || !e || typeof e !== 'object' || Array.isArray(e)) continue;
      const n = Math.floor(Number(e.n)); const ultima = Number(e.ultima);
      const entrada = { ...e, n: Number.isFinite(n) && n > 0 ? n : 0,
        ultima: Number.isFinite(ultima) && ultima > 0 ? ultima : 0 };
      delete entrada.__proto__;
      salida[id] = entrada;
    }
  }
  return salida;
}
function fusionarEscuchasDisco() {
  const disco = sanearEscuchas(leerJSON('dj-escuchas', {}));
  for (const [id, e] of Object.entries(disco)) {
    const local = escuchas[id];
    escuchas[id] = local
      ? { ...e, ...local, n: Math.max(local.n || 0, e.n || 0),
          ultima: Math.max(local.ultima || 0, e.ultima || 0) }
      : e;
  }
}
Object.assign(escuchas, sanearEscuchas(leerJSON('dj-escuchas', {})));
function registrarEscucha(a) {
  if (!a) return;
  fusionarEscuchasDisco();
  const previa = escuchas[a.id];
  const e = previa && typeof previa === 'object' ? previa : { n: 0, ultima: 0 };
  e.n += 1; e.ultima = Date.now();
  escuchas[a.id] = e;
  guardar('dj-escuchas', JSON.stringify(escuchas));
}

// Carátula con inicial de respaldo si la miniatura no existe.
function arte(a, clase) {
  const { cancion } = partir(a);
  const caja = h('span', { class: `dj-arte ${clase || ''}`, 'aria-hidden': 'true' },
    h('span', { class: 'dj-arte-letra' }, cancion.trim().charAt(0).toUpperCase() || '♪'));
  if (a?.miniatura !== false && a?.id) {
    const img = h('img', { src: urlArte(a), alt: '', loading: 'lazy', decoding: 'async' });
    img.addEventListener('error', () => img.remove());
    caja.append(img);
  }
  return caja;
}

// ── Reproductor global: un solo <audio> y una barra fija en <body>,
// fuera de la vista, así sigue sonando al cambiar de vista (SPA).
const rep = {
  audio: null, barra: null, cola: [], i: -1, historial: [],
  aleatorio: leer('dj-aleatorio') === '1',
  repetir: ['todo', 'una'].includes(leer('dj-repetir')) ? leer('dj-repetir') : 'no',
  titulo: null, artista: null, genero: null, estado: null, arteEl: null,
  btnPlay: null, btnAzar: null, btnRepetir: null, btnCola: null, btnVol: null,
  progreso: null, tiempo: null, restante: null, volumen: null,
  panelCola: null, listaCola: null, fallos: 0, buscando: false, saltoToken: 0,
  btnFav: null, btnDormir: null, btnVelocidad: null,
  videoEl: null, videoPanel: null, videoActual: null,
  panelAjustes: null, dormirInput: null, dormirSlider: null, dormirCuenta: null,
  dormirActivar: null, velSlider: null, velValor: null,
  velocidad: (() => {
    const v = Number(leer('dj-velocidad'));
    return Number.isFinite(v) && v >= 0.5 && v <= 2 ? Math.round(v * 20) / 20 : 1;
  })(),
  dormirHasta: 0, dormirMin: 0, dormirTimer: null, dormirVolVideo: null, ultimaGuardada: 0,
  dormirElegido: (() => {
    const m = Math.round(Number(leer('dj-dormir-min')));
    return Number.isFinite(m) && m >= 1 && m <= 240 ? m : 30;
  })(),
};
// Sonando (también en otra pantalla): una recarga cortaría la música y la cola.
vigilarTrabajo(() => (rep.audio && !rep.audio.paused) || (rep.videoEl && !rep.videoEl.paused));

let secuenciaCabina = 0;
let secuenciaSonar = 0;

const videoAbierto = () => !!(rep.videoActual && rep.videoPanel && !rep.videoPanel.hidden);
// Panel abierto pero video pausado y audio reanudado a mano: el
// ended/error del audio es legítimo y la cola debe avanzar.
const videoSonando = () => videoAbierto() && !!rep.videoEl && !rep.videoEl.paused;
function reanudarAudio() {
  if (rep.videoEl && !rep.videoEl.paused) rep.videoEl.pause();
  // Tras un error (se cayó la red) play() se niega para siempre y ▶ no
  // hacía nada: se vuelve a cargar la pista donde iba.
  if (rep.audio?.error && rep.cola[rep.i]) {
    sonar(rep.i, { guardarHistorial: false, manual: true, desde: rep.audio.currentTime || 0 });
    return;
  }
  sesionMedia(rep.cola[rep.i]); // la sesión deja el video y vuelve al audio
  rep.audio?.play().catch(() => {});
}

function pintarFavorito() {
  if (!rep.btnFav) return;
  const on = esFavorita(rep.cola[rep.i]);
  rep.btnFav.textContent = on ? '♥' : '♡';
  rep.btnFav.classList.toggle('activo', on);
  rep.btnFav.setAttribute('aria-pressed', String(on));
  rep.btnFav.title = on ? 'Quitar de favoritos' : 'Agregar a favoritos';
}

const volumenBase = () => {
  const v = Number(leer('dj-volumen') ?? 1);
  return Number.isFinite(v) && v >= 0 && v <= 1 ? v : 1;
};
const fmtVel = (v) => `${parseFloat(v.toFixed(2))}×`;

function pintarDormir() {
  if (!rep.btnDormir) return;
  const ms = rep.dormirHasta ? Math.max(0, rep.dormirHasta - Date.now()) : 0;
  const quedan = Math.ceil(ms / 60000);
  rep.btnDormir.textContent = rep.dormirHasta ? `🌙${quedan}` : '🌙';
  rep.btnDormir.classList.toggle('activo', !!rep.dormirHasta);
  rep.btnDormir.title = rep.dormirHasta
    ? `Dormir en ${fmt(ms / 1000)} · tocar para ajustar`
    : 'Temporizador para dormir · tocar para ajustar';
  rep.btnDormir.setAttribute('aria-label', rep.btnDormir.title);
  if (rep.dormirCuenta) {
    rep.dormirCuenta.textContent = rep.dormirHasta
      ? `Quedan ${fmt(ms / 1000)}`
      : 'Apagado';
  }
  if (rep.dormirActivar) rep.dormirActivar.textContent = rep.dormirHasta ? 'Reiniciar' : 'Activar';
}

// Minutos exactos a mano (1–240): input, +/−, deslizador o preset.
function fijarDormirElegido(min) {
  const m = Math.min(240, Math.max(1, Math.round(Number(min)) || 1));
  rep.dormirElegido = m;
  guardar('dj-dormir-min', String(m));
  if (rep.dormirInput && document.activeElement !== rep.dormirInput) rep.dormirInput.value = String(m);
  if (rep.dormirSlider) rep.dormirSlider.value = String(Math.min(120, m));
  return m;
}

function restaurarVolVideoDormir() {
  if (rep.videoEl && rep.dormirVolVideo != null) rep.videoEl.volume = rep.dormirVolVideo;
  rep.dormirVolVideo = null;
}

function cancelarDormir() {
  clearInterval(rep.dormirTimer);
  rep.dormirTimer = null;
  rep.dormirHasta = 0; rep.dormirMin = 0;
  if (rep.audio) rep.audio.volume = volumenBase();
  restaurarVolVideoDormir();
  if (rep.estado) rep.estado.textContent = '';
  pintarDormir();
}

function ponerDormir(min) {
  rep.dormirMin = fijarDormirElegido(min);
  clearInterval(rep.dormirTimer);
  rep.dormirTimer = null;
  if (rep.audio) rep.audio.volume = volumenBase();
  restaurarVolVideoDormir();
  rep.dormirHasta = Date.now() + rep.dormirMin * 60000;
  rep.estado.textContent = `🌙 Se apaga en ${rep.dormirMin} min`;
  rep.dormirTimer = setInterval(() => {
    const ms = rep.dormirHasta - Date.now();
    if (ms <= 0) {
      clearInterval(rep.dormirTimer); rep.dormirTimer = null;
      rep.dormirHasta = 0; rep.dormirMin = 0;
      if (rep.audio) { rep.audio.pause(); rep.audio.volume = volumenBase(); }
      rep.videoEl?.pause();
      restaurarVolVideoDormir();
      rep.estado.textContent = '🌙 Buenas noches';
    } else if (ms < 15000) {
      // Fundido suave en los últimos 15 segundos, del medio que suene.
      if (rep.audio && !rep.audio.paused) rep.audio.volume = volumenBase() * (ms / 15000);
      if (rep.videoEl && !rep.videoEl.paused) {
        if (rep.dormirVolVideo == null) rep.dormirVolVideo = rep.videoEl.volume;
        rep.videoEl.volume = rep.dormirVolVideo * (ms / 15000);
      }
    }
    pintarDormir();
  }, 1000);
  pintarDormir();
}

// Velocidad a mano: 0.5–2.0× en pasos de 0.05, en vivo y recordada.
function fijarVelocidad(v) {
  rep.velocidad = Math.min(2, Math.max(0.5, Math.round(Number(v) * 20) / 20 || 1));
  if (rep.audio) rep.audio.playbackRate = rep.velocidad;
  guardar('dj-velocidad', String(rep.velocidad));
  if (rep.btnVelocidad) {
    rep.btnVelocidad.textContent = fmtVel(rep.velocidad);
    rep.btnVelocidad.classList.toggle('activo', rep.velocidad !== 1);
    rep.btnVelocidad.title = `Velocidad ${fmtVel(rep.velocidad)} · tocar para ajustar`;
    rep.btnVelocidad.setAttribute('aria-label', rep.btnVelocidad.title);
  }
  if (rep.velSlider && document.activeElement !== rep.velSlider) rep.velSlider.value = String(rep.velocidad);
  if (rep.velValor) rep.velValor.textContent = `${rep.velocidad.toFixed(2)}×`;
}

function pintarBotones() {
  if (!rep.btnAzar) return;
  rep.btnAzar.setAttribute('aria-pressed', String(rep.aleatorio));
  rep.btnAzar.classList.toggle('activo', rep.aleatorio);
  rep.btnRepetir.classList.toggle('activo', rep.repetir !== 'no');
  rep.btnRepetir.textContent = rep.repetir === 'una' ? '🔂' : '🔁';
  rep.btnRepetir.title = rep.repetir === 'una' ? 'Repetir esta canción'
    : rep.repetir === 'todo' ? 'Repetir la cola' : 'Sin repetir';
  rep.btnRepetir.setAttribute('aria-label', rep.btnRepetir.title);
}

function pintarCola() {
  if (!rep.listaCola) return;
  const activo = document.activeElement;
  let focoCola = null;
  if (activo && rep.listaCola.contains(activo) && !rep.panelCola?.hidden) {
    const fila = activo.closest?.('.dj-cola-fila');
    const filas = [...rep.listaCola.querySelectorAll('.dj-cola-fila')];
    const k = fila ? filas.indexOf(fila) : -1;
    focoCola = {
      tipo: activo.classList?.contains('dj-cola-quitar') ? 'quitar' : 'main',
      id: fila?.dataset.id || '', k,
      ocurrencia: fila ? filas.slice(0, k).filter((f) => f.dataset.id === fila.dataset.id).length : 0,
    };
  }
  const resto = rep.cola.slice(rep.i);
  const visibles = resto.slice(0, 60);
  rep.listaCola.replaceChildren(
    h('div', { class: 'dj-cola-cabeza' },
      h('b', {}, `Cola · ${plural(rep.cola.length, 'canción', 'canciones')}`),
      rep.aleatorio ? h('span', { class: 'dj-cola-nota' }, 'Aleatoria') : null,
      rep.cola.length > 1
        ? h('button', { class: 'boton chico', type: 'button', onclick: () => {
            const actual = rep.cola[rep.i];
            rep.cola = actual ? [actual] : []; rep.i = actual ? 0 : -1; rep.historial = [];
            pintarCola();
          } }, 'Dejar solo esta')
        : null),
    ...visibles.map((a, k) => {
      const idx = rep.i + k; const { cancion, artista } = partir(a);
      return h('div', { class: `dj-cola-fila${k === 0 ? ' sonando' : ''}`, 'data-id': a.id },
        h('button', { class: 'dj-cola-main', type: 'button', onclick: () => { if (k) sonar(idx, { manual: true }); } },
          arte(a, 'chica'),
          h('span', { class: 'dj-cola-texto' },
            h('span', { class: 'dj-cola-titulo' }, k === 0 ? `▶ ${cancion}` : cancion),
            h('span', { class: 'dj-cola-artista' }, [artista, a.carpeta].filter(Boolean).join(' · '))),
          h('span', { class: 'dj-duracion' }, fmt(a.duracionAudioSeg || a.duracionSeg))),
        k > 0
          ? h('button', { class: 'dj-cola-quitar', type: 'button', 'aria-label': `Quitar ${cancion} de la cola`,
              onclick: () => { rep.cola.splice(idx, 1); pintarCola(); } }, '✕')
          : null);
    }),
    ...(resto.length > visibles.length
      ? [h('p', { class: 'dj-cola-nota' }, `…y ${(resto.length - visibles.length).toLocaleString('es')} más en la cola.`)]
      : []));
  if (focoCola) {
    const filas = [...rep.listaCola.querySelectorAll('.dj-cola-fila')];
    let fila = null; let vistas = 0;
    for (const f of filas) {
      if (f.dataset.id !== focoCola.id) continue;
      if (vistas === focoCola.ocurrencia) { fila = f; break; }
      vistas++;
    }
    if (!fila) fila = filas[Math.min(Math.max(focoCola.k, 0), filas.length - 1)] || null;
    const destino = fila?.querySelector(focoCola.tipo === 'quitar' ? '.dj-cola-quitar' : '.dj-cola-main')
      || fila?.querySelector('.dj-cola-main') || rep.btnCola;
    try { destino?.focus({ preventScroll: true }); } catch { destino?.focus(); }
  }
}

function sesionMedia(a) {
  if (!('mediaSession' in navigator) || !a) return;
  const { cancion, artista } = partir(a);
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: cancion, artist: artista || 'DJ personal', album: a.carpeta || 'DJ personal',
      artwork: [{ src: urlArte(a), sizes: '512x512', type: 'image/jpeg' }],
    });
    const poner = (accion, fn) => { try { navigator.mediaSession.setActionHandler(accion, fn); } catch { /* no soportado */ } };
    poner('play', reanudarAudio);
    poner('pause', () => rep.audio.pause());
    poner('nexttrack', () => paso(1, true));
    poner('previoustrack', () => paso(-1, true));
    poner('seekto', (d) => { if (Number.isFinite(d.seekTime)) rep.audio.currentTime = d.seekTime; });
  } catch { /* Media Session no disponible */ }
}

function sesionMediaVideo(v) {
  if (!('mediaSession' in navigator) || !v || !rep.videoEl) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: v.titulo || 'Video', artist: v.carpeta || 'Música y videos',
      artwork: [{ src: urlArte(v), sizes: '512x512', type: 'image/jpeg' }],
    });
    navigator.mediaSession.setActionHandler('play', () => rep.videoEl.play().catch(() => {}));
    navigator.mediaSession.setActionHandler('pause', () => rep.videoEl.pause());
    for (const accion of ['nexttrack', 'previoustrack', 'seekto']) {
      try { navigator.mediaSession.setActionHandler(accion, null); } catch { /* no soportado */ }
    }
  } catch { /* sin Media Session */ }
}
function limpiarSesionMedia() {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = null;
    for (const accion of ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto']) {
      try { navigator.mediaSession.setActionHandler(accion, null); } catch { /* no soportado */ }
    }
  } catch { /* sin Media Session */ }
}

// Los signos ▶ ⏸ ⏭ salen como emoji de color en el iPhone: se dibujan.
const TRAZOS = {
  play: '<path fill="currentColor" d="M8 5.5v13l10.5-6.5Z"/>',
  pausa: '<path d="M9 6v12M15 6v12"/>',
  sigue: '<path fill="currentColor" d="M6 6v12l9-6Z"/><path d="M18 6v12"/>',
  antes: '<path fill="currentColor" d="M18 6v12l-9-6Z"/><path d="M6 6v12"/>',
};
const dibujo = (nombre) => { const s = icono(''); s.innerHTML = TRAZOS[nombre]; return s; };

function asegurarReproductor() {
  if (rep.audio) return;
  const audio = new Audio();
  audio.preload = 'metadata';
  audio.volume = volumenBase();
  rep.audio = audio;
  rep.arteEl = h('span', { class: 'dj-rep-arte-caja' });
  // Fuera de Música y videos queda un renglón (app.css) y el título lleva al reproductor completo.
  rep.titulo = h('a', { class: 'dj-rep-titulo', href: '#' }, '');
  rep.artista = h('span', { class: 'dj-rep-artista' }, '');
  rep.genero = h('span', { class: 'chip' }, '');
  rep.estado = h('span', { class: 'dj-rep-estado', role: 'status' }, '');
  rep.tiempo = h('span', { class: 'dj-rep-tiempo' }, '0:00 / 0:00');
  rep.restante = h('span', { class: 'dj-rep-restante' }, '');
  rep.progreso = h('input', {
    class: 'dj-rep-progreso', type: 'range', min: '0', max: '1000', value: '0',
    'aria-label': 'Progreso',
    oninput: (e) => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = (Number(e.target.value) / 1000) * audio.duration;
      }
    },
  });
  rep.progreso.addEventListener('pointerdown', () => { rep.buscando = true; });
  rep.progreso.addEventListener('pointerup', () => { rep.buscando = false; });
  rep.btnPlay = h('button', {
    class: 'dj-rep-play', type: 'button', 'aria-label': 'Reproducir o pausar', title: 'Reproducir o pausar',
    onclick: () => { if (audio.paused || audio.error) reanudarAudio(); else audio.pause(); },
  }, dibujo('play'));
  rep.btnAzar = h('button', {
    class: 'boton dj-rep-btn', type: 'button', 'aria-label': 'Aleatoria', 'aria-pressed': 'false', title: 'Aleatoria',
    onclick: () => {
      rep.aleatorio = !rep.aleatorio;
      guardar('dj-aleatorio', rep.aleatorio ? '1' : '0');
      pintarBotones(); pintarCola();
    },
  }, '🔀');
  rep.btnRepetir = h('button', {
    class: 'boton dj-rep-btn', type: 'button', 'aria-label': 'Sin repetir', title: 'Sin repetir',
    onclick: () => {
      rep.repetir = rep.repetir === 'no' ? 'todo' : rep.repetir === 'todo' ? 'una' : 'no';
      guardar('dj-repetir', rep.repetir);
      pintarBotones();
    },
  }, '🔁');
  rep.panelCola = h('div', { class: 'dj-cola-panel', hidden: true });
  rep.listaCola = h('div', { class: 'dj-cola-lista' });
  rep.panelCola.append(rep.listaCola);
  rep.btnCola = h('button', {
    class: 'boton dj-rep-btn', type: 'button', 'aria-label': 'Ver la cola', 'aria-expanded': 'false', title: 'Cola',
    onclick: () => {
      const abrir = rep.panelCola.hidden;
      const focoDentro = rep.panelCola.contains(document.activeElement);
      rep.panelCola.hidden = !abrir;
      rep.btnCola.setAttribute('aria-expanded', String(abrir));
      rep.btnCola.classList.toggle('activo', abrir);
      if (abrir) pintarCola();
      else if (focoDentro) rep.btnCola.focus({ preventScroll: true });
    },
  }, '☰');
  rep.btnVol = h('button', {
    class: 'boton dj-rep-btn dj-rep-vol-btn', type: 'button', 'aria-label': 'Silenciar o activar sonido', title: 'Volumen',
    onclick: () => { audio.muted = !audio.muted; pintarVolumen(); },
  }, '🔊');
  rep.volumen = h('input', {
    class: 'dj-rep-volumen', type: 'range', min: '0', max: '100', value: String(Math.round(audio.volume * 100)),
    'aria-label': 'Volumen',
    oninput: (e) => {
      audio.volume = Number(e.target.value) / 100;
      audio.muted = audio.volume === 0;
      guardar('dj-volumen', String(audio.volume));
      pintarVolumen();
    },
  });
  const pintarVolumen = () => {
    rep.btnVol.textContent = audio.muted || audio.volume === 0 ? '🔇' : audio.volume < 0.5 ? '🔉' : '🔊';
    if (document.activeElement !== rep.volumen) rep.volumen.value = String(Math.round((audio.muted ? 0 : audio.volume) * 100));
  };
  rep.btnFav = h('button', {
    class: 'boton dj-rep-btn dj-rep-fav', type: 'button', 'aria-pressed': 'false',
    'aria-label': 'Agregar a favoritos', title: 'Agregar a favoritos',
    onclick: () => alternarFavorita(rep.cola[rep.i]),
  }, '♡');
  rep.panelAjustes = h('div', { class: 'dj-ajustes-panel', hidden: true });
  const alternarAjustes = () => {
    const abrir = rep.panelAjustes.hidden;
    const focoDentro = rep.panelAjustes.contains(document.activeElement);
    rep.panelAjustes.hidden = !abrir;
    for (const b of [rep.btnDormir, rep.btnVelocidad]) {
      b?.setAttribute('aria-expanded', String(abrir));
    }
    if (abrir) { fijarDormirElegido(rep.dormirElegido); fijarVelocidad(rep.velocidad); pintarDormir(); }
    else if (focoDentro) rep.btnDormir?.focus({ preventScroll: true });
  };
  rep.btnDormir = h('button', {
    class: 'boton dj-rep-btn dj-rep-dormir', type: 'button', 'aria-expanded': 'false',
    'aria-label': 'Temporizador para dormir · tocar para ajustar',
    title: 'Temporizador para dormir · tocar para ajustar',
    onclick: alternarAjustes,
  }, '🌙');
  rep.btnVelocidad = h('button', {
    class: 'boton dj-rep-btn dj-rep-velocidad', type: 'button', 'aria-expanded': 'false',
    'aria-label': 'Velocidad de reproducción · tocar para ajustar',
    title: 'Velocidad de reproducción · tocar para ajustar',
    onclick: alternarAjustes,
  }, fmtVel(rep.velocidad));
  const pasoBtn = (etiqueta, texto, fn) => h('button', {
    class: 'dj-aj-paso', type: 'button', 'aria-label': etiqueta, title: etiqueta, onclick: fn,
  }, texto);
  const chipBtn = (texto, fn, etiqueta) => h('button', {
    class: 'dj-aj-chip', type: 'button', 'aria-label': etiqueta || texto, onclick: fn,
  }, texto);
  rep.dormirInput = h('input', {
    class: 'dj-aj-num', type: 'number', min: '1', max: '240', step: '1',
    inputmode: 'numeric', value: String(rep.dormirElegido), 'aria-label': 'Minutos para dormir',
    oninput: (e) => { if (e.target.value !== '') fijarDormirElegido(e.target.value); },
    onchange: (e) => { e.target.value = String(fijarDormirElegido(e.target.value)); },
  });
  rep.dormirSlider = h('input', {
    class: 'dj-aj-slider', type: 'range', min: '1', max: '120', step: '1',
    value: String(Math.min(120, rep.dormirElegido)), 'aria-label': 'Minutos para dormir, deslizador',
    oninput: (e) => fijarDormirElegido(e.target.value),
  });
  rep.dormirCuenta = h('span', { class: 'dj-aj-cuenta', role: 'status' }, 'Apagado');
  rep.dormirActivar = h('button', {
    class: 'boton primario dj-aj-accion', type: 'button',
    onclick: () => ponerDormir(rep.dormirInput.value || rep.dormirElegido),
  }, 'Activar');
  rep.velSlider = h('input', {
    class: 'dj-aj-slider', type: 'range', min: '0.5', max: '2', step: '0.05',
    value: String(rep.velocidad), 'aria-label': 'Velocidad, deslizador',
    oninput: (e) => fijarVelocidad(e.target.value),
  });
  rep.velValor = h('b', { class: 'dj-aj-valor' }, `${rep.velocidad.toFixed(2)}×`);
  rep.panelAjustes.append(
    h('div', { class: 'dj-aj-fila' },
      h('span', { class: 'dj-aj-nombre' }, 'Dormir'),
      pasoBtn('Un minuto menos', '−', () => fijarDormirElegido(rep.dormirElegido - 1)),
      rep.dormirInput,
      h('span', { class: 'dj-aj-unidad' }, 'min'),
      pasoBtn('Un minuto más', '+', () => fijarDormirElegido(rep.dormirElegido + 1)),
      rep.dormirSlider,
      [15, 30, 45, 60].map((m) => chipBtn(String(m), () => fijarDormirElegido(m), `Dormir en ${m} minutos`)),
      rep.dormirActivar,
      h('button', { class: 'boton dj-aj-accion', type: 'button', onclick: cancelarDormir }, 'Apagar'),
      rep.dormirCuenta),
    h('div', { class: 'dj-aj-fila' },
      h('span', { class: 'dj-aj-nombre' }, 'Velocidad'),
      pasoBtn('Velocidad 0.05 menos', '−', () => fijarVelocidad(rep.velocidad - 0.05)),
      rep.velValor,
      pasoBtn('Velocidad 0.05 más', '+', () => fijarVelocidad(rep.velocidad + 0.05)),
      rep.velSlider,
      [0.75, 1, 1.25, 1.5].map((v) => chipBtn(fmtVel(v), () => fijarVelocidad(v), `Velocidad ${fmtVel(v)}`))));
  fijarVelocidad(rep.velocidad);
  pintarDormir();
  const btn = (etiqueta, texto, fn, clase = '') => h('button', {
    class: `boton dj-rep-btn ${clase}`, type: 'button', 'aria-label': etiqueta, title: etiqueta, onclick: fn,
  }, texto);
  rep.barra = h('div', { class: 'dj-reproductor', role: 'region', 'aria-label': 'Reproductor DJ' },
    rep.panelCola,
    rep.panelAjustes,
    h('div', { class: 'dj-rep-fila' },
      rep.arteEl,
      h('div', { class: 'dj-rep-info' },
        rep.titulo,
        h('span', { class: 'dj-rep-sub' }, rep.artista, rep.genero, rep.estado)),
      h('div', { class: 'dj-rep-controles' },
        rep.btnAzar,
        btn('Anterior', dibujo('antes'), () => paso(-1, true)),
        rep.btnPlay,
        btn('Siguiente', dibujo('sigue'), () => paso(1, true), 'dj-rep-sigue'),
        rep.btnRepetir),
      h('div', { class: 'dj-rep-extra' },
        rep.btnFav, rep.btnDormir, rep.btnVelocidad, rep.btnCola, rep.btnVol, rep.volumen,
        btn('Cerrar reproductor', icono('cerrar'), () => {
          const focoDentro = rep.barra.contains(document.activeElement);
          audio.pause(); rep.barra.classList.remove('visible');
          if (videoAbierto()) sesionMediaVideo(rep.videoActual.v);
          else limpiarSesionMedia();
          rep.panelCola.hidden = true; rep.btnCola.classList.remove('activo');
          rep.btnCola.setAttribute('aria-expanded', 'false');
          rep.panelAjustes.hidden = true;
          rep.btnDormir.setAttribute('aria-expanded', 'false');
          rep.btnVelocidad.setAttribute('aria-expanded', 'false');
          if (focoDentro) document.getElementById('vista')?.focus({ preventScroll: true });
        }, 'dj-rep-cerrar'))),
    h('div', { class: 'dj-rep-progreso-fila' }, rep.tiempo, rep.progreso, rep.restante));
  document.body.append(rep.barra);
  pintarBotones(); pintarVolumen();
  const marcarSonando = () => {
    const a = rep.cola[rep.i];
    document.querySelectorAll('.dj-track.sonando').forEach((e) => {
      if (!a || e.dataset.id !== a.id) e.classList.remove('sonando');
    });
    if (a) document.querySelectorAll(`.dj-track[data-id="${CSS.escape(a.id)}"]`)
      .forEach((e) => e.classList.add('sonando'));
    document.body.classList.toggle('dj-sonando', !audio.paused);
  };
  audio.addEventListener('play', () => { rep.btnPlay.replaceChildren(dibujo('pausa')); marcarSonando(); });
  audio.addEventListener('pause', () => {
    rep.btnPlay.replaceChildren(dibujo('play')); marcarSonando();
    if (!audio.error) rep.saltoToken++; // pausar a mano cancela el salto pendiente
  });
  audio.addEventListener('playing', () => {
    rep.fallos = 0; rep.estado.textContent = '';
    rep.barra.classList.remove('cargando'); marcarSonando();
  });
  audio.addEventListener('waiting', () => rep.barra.classList.add('cargando'));
  audio.addEventListener('canplay', () => rep.barra.classList.remove('cargando'));
  const pintarProgreso = () => {
    const d = audio.duration;
    if (Number.isFinite(d) && d > 0) {
      const p = audio.currentTime / d;
      if (!rep.buscando) rep.progreso.value = String(Math.round(p * 1000));
      rep.progreso.style.setProperty('--p', `${(p * 100).toFixed(1)}%`);
      let buffer = 0;
      try { if (audio.buffered.length) buffer = audio.buffered.end(audio.buffered.length - 1) / d; } catch { /* sin buffer */ }
      rep.progreso.style.setProperty('--b', `${(Math.min(1, buffer) * 100).toFixed(1)}%`);
      rep.restante.textContent = `-${fmt(Math.max(0, d - audio.currentTime))}`;
    }
    rep.tiempo.textContent = `${fmt(audio.currentTime)} / ${fmt(audio.duration)}`;
  };
  audio.addEventListener('timeupdate', () => {
    pintarProgreso();
    // Seguir donde ibas: guarda pista y posición cada 5 s.
    const ahora = Date.now();
    const a = rep.cola[rep.i];
    if (a && ahora - rep.ultimaGuardada > 5000 && audio.currentTime > 3) {
      rep.ultimaGuardada = ahora;
      const previa = leerJSON('dj-ultima', null);
      const ultima = { ...(previa && typeof previa === 'object' && !Array.isArray(previa)
        && previa.id === a.id ? previa : {}),
        id: a.id, pos: Math.floor(audio.currentTime) };
      delete ultima.__proto__;
      guardar('dj-ultima', JSON.stringify(ultima));
    }
  });
  // Atajos: espacio pausa, ←/→ ±10 s, ↑/↓ volumen, n/p siguiente/
  // anterior, m silencio, f favorita. Nunca escribiendo en un campo.
  // El espacio tampoco se secuestra con el foco en algo interactivo
  // (botón, enlace, summary, rol interactivo, reproductor): ahí el
  // espacio activa ese elemento, en cualquier vista, no solo en el DJ.
  document.addEventListener('keydown', (e) => {
    if ((!rep.barra.classList.contains('visible') && !videoSonando())
      || e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector?.('dialog[open]')) return;
    const hoja = document.getElementById('sheetOverlay');
    if (hoja && !hoja.hidden) return;
    const t = e.target;
    if (t.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    const k = e.key.toLowerCase();
    if (videoSonando()) {
      const v = rep.videoEl;
      if (k === ' ') {
        if (t.closest?.('button, a[href], summary, audio, video, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="slider"]')) return;
        e.preventDefault();
        if (!e.repeat) v.pause();
      } else if (k === 'arrowright') v.currentTime = Math.min(Number.isFinite(v.duration) ? v.duration : v.currentTime + 10, v.currentTime + 10);
      else if (k === 'arrowleft') v.currentTime = Math.max(0, v.currentTime - 10);
      else if (k === 'arrowup') { e.preventDefault(); v.volume = Math.min(1, v.volume + 0.1); }
      else if (k === 'arrowdown') { e.preventDefault(); v.volume = Math.max(0, v.volume - 0.1); }
      else if (k === 'm') v.muted = !v.muted;
      return; // n/p/f son de la cola de audio: no tras el video
    }
    if (k === ' ') {
      if (t.closest?.('button, a[href], summary, audio, video, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="slider"]')) return;
      e.preventDefault();
      if (e.repeat) return; // tecla mantenida: un solo alternado, no ráfaga.
      if (audio.paused || audio.error) reanudarAudio(); else audio.pause();
    } else if (k === 'arrowright') audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 10);
    else if (k === 'arrowleft') audio.currentTime = Math.max(0, audio.currentTime - 10);
    else if (k === 'arrowup') { e.preventDefault(); audio.volume = Math.min(1, audio.volume + 0.1); guardar('dj-volumen', String(audio.volume)); pintarVolumen(); }
    else if (k === 'arrowdown') { e.preventDefault(); audio.volume = Math.max(0, audio.volume - 0.1); guardar('dj-volumen', String(audio.volume)); pintarVolumen(); }
    else if (k === 'n') paso(1, true);
    else if (k === 'p') paso(-1, true);
    else if (k === 'm') { audio.muted = !audio.muted; pintarVolumen(); }
    else if (k === 'f') alternarFavorita(rep.cola[rep.i]);
  });
  audio.addEventListener('progress', pintarProgreso);
  audio.addEventListener('loadedmetadata', pintarProgreso);
  audio.addEventListener('ended', () => {
    if (!rep.barra.classList.contains('visible') || videoSonando()) return;
    if (rep.repetir === 'una') { audio.currentTime = 0; audio.play().catch(() => {}); return; }
    if (rep.repetir === 'no' && !rep.aleatorio && rep.i >= rep.cola.length - 1) {
      rep.estado.textContent = 'Fin de la cola';
      marcarSonando();
      return;
    }
    paso(1);
  });
  audio.addEventListener('error', () => {
    if (!audio.src || !rep.cola.length || !rep.barra.classList.contains('visible') || videoSonando()) return;
    rep.barra.classList.remove('cargando');
    rep.fallos += 1;
    // Sin repetir ni aleatoria, el error en la última pista no
    // envuelve la cola hasta la primera: para, como el fin normal.
    const puedeSaltar = rep.cola.length > 1
      && (rep.aleatorio || rep.repetir === 'todo' || rep.i < rep.cola.length - 1);
    if (rep.fallos <= 3 && puedeSaltar) {
      rep.estado.textContent = 'No sonó. Siguiente…';
      // Solo salta si nada cambió en 700 ms: si el usuario puso otra
      // pista o pausó, el salto viejo no pisa su elección.
      const token = rep.saltoToken; const colaError = rep.cola; const iError = rep.i;
      setTimeout(() => {
        if (rep.barra.classList.contains('visible') && !videoSonando() && rep.saltoToken === token
          && rep.cola === colaError && rep.i === iError) paso(1);
      }, 700);
    } else {
      rep.tiempo.textContent = 'No se pudo reproducir';
      rep.estado.textContent = 'No se pudo reproducir';
      rep.btnPlay.replaceChildren(dibujo('play'));
    }
  });
}

function sonar(i, { guardarHistorial = true, desde = 0, manual = false } = {}) {
  if (i < 0 || i >= rep.cola.length) return;
  const miSonar = ++secuenciaSonar;
  rep.saltoToken++; // cualquier cambio de pista invalida saltos pendientes
  if (manual) rep.fallos = 0;
  asegurarReproductor();
  // Un solo reproductor global: al sonar audio, el video global pausa.
  if (rep.videoEl && !rep.videoEl.paused) rep.videoEl.pause();
  if (guardarHistorial && rep.i >= 0 && rep.i !== i) {
    rep.historial.push(rep.i);
    if (rep.historial.length > 100) rep.historial.shift();
  }
  rep.i = i;
  const a = rep.cola[i];
  const { cancion, artista } = partir(a);
  rep.titulo.textContent = cancion;
  rep.titulo.title = a.titulo || cancion;
  rep.artista.textContent = artista;
  rep.genero.textContent = a.carpeta || '';
  rep.estado.textContent = '';
  rep.arteEl.replaceChildren(arte(a, 'rep'));
  rep.barra.classList.add('visible', 'cargando');
  rep.progreso.value = '0';
  rep.progreso.style.setProperty('--p', '0%');
  rep.progreso.style.setProperty('--b', '0%');
  rep.tiempo.textContent = `0:00 / ${fmt(a.duracionAudioSeg || a.duracionSeg)}`;
  rep.restante.textContent = '';
  document.querySelectorAll('.dj-track.sonando').forEach((e) => e.classList.remove('sonando'));
  document.querySelectorAll(`.dj-track[data-id="${CSS.escape(a.id)}"]`)
    .forEach((e) => e.classList.add('sonando'));
  if (!rep.panelCola.hidden) pintarCola();
  sesionMedia(a);
  pintarFavorito();
  registrarEscucha(a);
  rep.audio.src = urlAudio(a);
  rep.audio.playbackRate = rep.velocidad;
  if (desde > 3) {
    const colaBuscada = rep.cola; const idBuscado = a.id;
    const buscarPos = () => {
      if (miSonar !== secuenciaSonar || rep.cola !== colaBuscada || rep.cola[rep.i]?.id !== idBuscado) return;
      try { rep.audio.currentTime = desde; } catch { /* aún no */ }
    };
    rep.audio.addEventListener('loadedmetadata', buscarPos, { once: true });
  }
  rep.audio.play().catch(() => {});
}

function paso(d, manual = false) {
  if (!rep.cola.length) return;
  if (manual) rep.fallos = 0;
  if (d < 0 && rep.audio && rep.audio.currentTime > 4) {
    rep.audio.currentTime = 0; // como los reproductores pro: primero reinicia
    return;
  }
  if (d < 0 && rep.aleatorio && rep.historial.length) {
    sonar(rep.historial.pop(), { guardarHistorial: false });
    return;
  }
  if (rep.aleatorio && d > 0 && rep.cola.length > 1) {
    // Inteligente: no repite la actual ni las últimas 20 escuchadas.
    const recientes = new Set(rep.historial.slice(-20).map((x) => rep.cola[x]?.id));
    recientes.add(rep.cola[rep.i]?.id);
    let candidatos = rep.cola.map((_, x) => x).filter((x) => !recientes.has(rep.cola[x].id));
    if (!candidatos.length) candidatos = rep.cola.map((_, x) => x).filter((x) => x !== rep.i);
    sonar(candidatos[Math.floor(Math.random() * candidatos.length)]);
    return;
  }
  sonar((rep.i + d + rep.cola.length) % rep.cola.length);
}

function reproducirCola(cola, i) {
  secuenciaCabina++;
  rep.cola = cola;
  rep.historial = [];
  rep.fallos = 0;
  sonar(i, { guardarHistorial: false });
}

function agregarACola(a, boton) {
  asegurarReproductor();
  if (!rep.cola.length || rep.i < 0) { reproducirCola([a], 0); return; }
  rep.cola.push(a);
  if (!rep.panelCola.hidden) pintarCola();
  if (boton) {
    if (!boton.classList.contains('agregada')) boton._antesAgregada = boton.textContent;
    boton.textContent = '✓';
    boton.classList.add('agregada');
    clearTimeout(boton._agregadaTimer);
    boton._agregadaTimer = setTimeout(() => {
      boton.textContent = boton._antesAgregada;
      boton.classList.remove('agregada');
    }, 1200);
  }
}

function reproducirAudioGlobal(cola, i = 0) {
  if (!cola?.length) return;
  reproducirCola(cola, Math.min(i, cola.length - 1));
}

const partesDeVideo = (v) => (v?.soloAudio ? []
  : Array.isArray(v?.partes) && v.partes.length ? v.partes : [{ n: 1 }]);
const urlParteVideo = (v, n) => (partesDeVideo(v).length <= 1
  ? `${VE}/video/${encURI(v.id)}`
  : `${VE}/video/${encURI(v.id)}/parte/${n}`);
const urlSubtitulosVideo = (v, n) => (partesDeVideo(v).length <= 1
  ? `${VE}/video/${encURI(v.id)}/subtitulos`
  : `${VE}/video/${encURI(v.id)}/parte/${n}/subtitulos`);

function verVideoGlobal(v, parte = 1) {
  if (!v || v.soloAudio) { if (v) reproducirAudioGlobal([v], 0); return; }
  asegurarReproductor();
  rep.audio.pause();
  if (!rep.videoPanel) {
    rep.videoEl = h('video', { class: 've-video', controls: true, playsinline: true, preload: 'metadata' });
    rep.videoTitulo = h('b', { class: 've-video-titulo' }, '');
    rep.videoParte = h('span', { class: 'chip' }, '');
    rep.btnVideoAudio = h('button', { class: 'boton chico', type: 'button', title: 'Seguir solo con el audio' }, 'Solo audio');
    rep.videoPanel = h('section', { class: 've-video-panel', role: 'region', 'aria-label': 'Reproductor de video', hidden: true },
      h('div', { class: 've-video-cabeza' }, rep.videoTitulo, rep.videoParte, rep.btnVideoAudio,
        h('button', { class: 'boton chico', type: 'button', 'aria-label': 'Cerrar video',
          onclick: () => {
            const focoDentro = rep.videoPanel.contains(document.activeElement);
            rep.videoEl.pause(); rep.videoEl.removeAttribute('src'); rep.videoEl.load();
            rep.videoPanel.hidden = true; rep.videoActual = null;
            if (rep.barra?.classList.contains('visible') && rep.cola[rep.i]) sesionMedia(rep.cola[rep.i]);
            else limpiarSesionMedia();
            document.body.classList.remove('ve-video-abierto');
            if (focoDentro) (rep.barra?.classList.contains('visible')
              ? rep.btnPlay : document.getElementById('vista'))?.focus({ preventScroll: true });
          } }, '✕')),
      rep.videoEl);
    document.body.append(rep.videoPanel);
    rep.videoEl.addEventListener('play', () => {
      if (rep.audio && !rep.audio.paused) rep.audio.pause();
      if (rep.videoActual?.v) sesionMediaVideo(rep.videoActual.v);
    });
    rep.videoEl.addEventListener('ended', () => {
      const actual = rep.videoActual;
      if (!actual || rep.videoPanel.hidden) return;
      const partes = partesDeVideo(actual.v);
      if (actual.parte < partes.length) verVideoGlobal(actual.v, actual.parte + 1);
    });
    rep.btnVideoAudio.addEventListener('click', () => {
      const actual = rep.videoActual;
      if (!actual?.v?.tieneAudio) return;
      const pos = rep.videoEl.currentTime || 0;
      const focoDentro = rep.videoPanel.contains(document.activeElement);
      rep.videoEl.pause(); rep.videoPanel.hidden = true; rep.videoActual = null;
      document.body.classList.remove('ve-video-abierto');
      rep.cola = [actual.v]; rep.historial = []; rep.fallos = 0;
      sonar(0, { guardarHistorial: false, desde: pos });
      if (focoDentro) rep.btnPlay?.focus({ preventScroll: true });
    });
  }
  const partes = partesDeVideo(v);
  const n = Math.min(Math.max(1, parte), partes.length || 1);
  rep.videoActual = { v, parte: n };
  rep.videoTitulo.textContent = v.titulo || 'Video';
  rep.videoTitulo.title = v.titulo || '';
  rep.videoParte.textContent = partes.length > 1 ? `Parte ${n} de ${partes.length}` : (v.carpeta || '');
  rep.videoParte.hidden = !rep.videoParte.textContent;
  rep.btnVideoAudio.hidden = !v.tieneAudio;
  for (const t of [...rep.videoEl.querySelectorAll('track')]) t.remove();
  rep.videoEl.poster = v.miniatura === false ? '' : urlArte(v);
  rep.videoEl.src = urlParteVideo(v, n);
  const sinVoz = Array.isArray(v.subtitulosSinVozPartes) ? v.subtitulosSinVozPartes : [];
  if (v.tieneSubtitulos && !sinVoz.includes(n)) {
    const track = document.createElement('track');
    track.kind = 'subtitles'; track.label = 'Subtítulos';
    track.srclang = v.subtitulosIdioma || 'es';
    track.src = urlSubtitulosVideo(v, n); track.default = true;
    rep.videoEl.append(track);
    const aplicar = () => { try { if (track.track) track.track.mode = 'showing'; } catch { /* iOS */ } };
    track.addEventListener('load', aplicar); aplicar();
  }
  rep.videoPanel.hidden = false;
  document.body.classList.add('ve-video-abierto');
  sesionMediaVideo(v);
  rep.videoEl.play().catch(() => {});
}

function dj({ sinTitulo = false, busca = '', local = null } = {}) {
  refrescarFavoritos();
  fusionarEscuchasDisco();
  let abierto = null;
  let rejillaAbierta = false;
  let limite = 60; // visibles en listas locales (favoritos/recientes…)
  let orden = 'recientes';
  let q = busca; // lo que ya venía escrito desde Buscar
  let conteos = null; // null = cargando; conteos del catálogo entero
  let conteosFiltro = null; // conteos tras ?q= (tarjetas con búsqueda)
  let totalCatalogo = 0;
  let especiales = { favs: [], recientes: [], mas: [], ultima: null };
  let fallo = false;
  // Guardadas / Todas: sin elegir, manda lo guardado si hay algo. Sin
  // red siempre es lo guardado: lo demás no sonaría.
  let enAparato = { total: 0, guardados: [] };
  let sinRed = false;
  let solo = false;
  let secuenciaCarga = 0;
  const decidirSolo = () => {
    const elegido = leer('dj-solo-sin-conexion');
    return sinRed || !navigator.onLine || (elegido === null ? enAparato.guardados.length > 0 : elegido === '1');
  };
  // Página del género abierto: pistas ya traídas, total en servidor.
  let pagina = { genero: null, tracks: [], total: 0, cargando: false, error: false };
  let secuencia = 0; // descarta respuestas viejas (búsqueda/apertura rápida)
  let temporizador = 0;
  const cuerpo = h('div', {});
  const titulo = tituloVista('Escuchar', 'Cargando…');
  const subtitulo = titulo.querySelector('p');

  const ordenarLocal = (lista) => [...lista].sort((a, b) => orden === 'az'
    ? (a.titulo || '').localeCompare(b.titulo || '', 'es')
    : orden === 'duracion'
      ? (b.duracionAudioSeg || b.duracionSeg || 0) - (a.duracionAudioSeg || a.duracionSeg || 0)
      : String(b.fecha || '').localeCompare(String(a.fecha || '')));
  const conteosVigentes = () => (q.trim() && conteosFiltro ? conteosFiltro : conteos) || [];
  const generosConAudio = () => conteosVigentes()
    .filter((c) => c.conteo > 0)
    .sort((a, b) => b.conteo - a.conteo);

  async function pedirAudios(params, soloGuardado = solo) {
    if (soloGuardado) return responderAudios(enAparato.guardados, params);
    let r;
    try {
      r = await fetch(`${VE}/api/lista?${params}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    } catch (e) {
      if (e.name === 'TimeoutError' || e.name === 'AbortError')
        throw new Error('Tiempo agotado: el servidor no respondió.');
      throw e;
    }
    const datos = await leerJsonRespuesta(r);
    if (r.status === 401) {
      try { window.dispatchEvent(new CustomEvent('dj-sesion-caducada')); } catch { /* sin ventana */ }
      throw Object.assign(new Error('Sesión caducada: recarga la página para entrar de nuevo.'), { estado: 401 });
    }
    if (!r.ok) throw errorHttp(r.status, datos.error);
    if (!Array.isArray(datos.videos))
      throw Object.assign(new Error('El servidor respondió algo ilegible: reintenta en un momento.'), { ilegible: true });
    datos.videos = datos.videos.filter((a) => a && typeof a === 'object' && !Array.isArray(a));
    return datos;
  }
  const paramsBase = (texto = q) => {
    const p = new URLSearchParams({ audios: '1' });
    if (texto.trim()) p.set('q', texto.trim());
    return p;
  };

  async function completarCola(cola, { genero = null, desde = 0, total = null,
    qCola = '', ordenCola = 'recientes' } = {}) {
    if (total !== null && desde >= total) return; // ya está completa
    const soloGuardado = solo; // cambiar de vista no mezcla esta cola
    try {
      let siguiente = desde;
      while (siguiente !== null && rep.cola === cola) {
        const p = paramsBase(qCola);
        p.set('limite', '1000');
        p.set('desde', String(siguiente));
        p.set('orden', ordenCola);
        if (genero) p.set('carpeta', genero);
        const datos = await pedirAudios(p, soloGuardado);
        if (rep.cola !== cola) return;
        const vistos = new Set(cola.map((a) => a.id));
        const nuevas = (datos.videos || []).filter((a) => !vistos.has(a.id));
        cola.push(...nuevas);
        if (nuevas.length && rep.panelCola && !rep.panelCola.hidden) pintarCola();
        const propuesto = datos.siguiente ?? null;
        // Servidor inconsistente (siguiente no avanza o página sin
        // pistas nuevas): parar, no pedir en bucle para siempre.
        siguiente = propuesto !== null && propuesto > siguiente && nuevas.length
          ? propuesto : null;
        if (!rep.panelCola?.hidden) pintarCola();
      }
    } catch { /* la cola visible sigue sonando igual */ }
  }

  const activarAleatoria = () => {
    asegurarReproductor();
    rep.aleatorio = true;
    guardar('dj-aleatorio', '1');
    pintarBotones();
  };

  // Arranque: mezcla total, recientes, favoritos o seguir. Lo que suena lo
  // dice la barra del reproductor; repetirlo aquí ocupaba media pantalla.
  const cabinaStats = h('p', { class: 'fragmento', role: 'status', style: { margin: '6px 0 0' } }, '');
  const cabina = h('section', { 'aria-label': 'Poner música', style: { marginBottom: '12px' } },
    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px', maxWidth: '520px' } },
      h('button', { class: 'boton primario', type: 'button', onclick: async () => {
        if (!totalCatalogo) return;
        const miSecuencia = ++secuenciaCabina;
        // Una pista al azar de todo el catálogo (1 registro) y la cola
        // se completa por páginas detrás, en aleatoria.
        try {
          const desde = Math.floor(Math.random() * totalCatalogo);
          const datos = await pedirAudios(new URLSearchParams(
            { audios: '1', limite: '1', desde: String(desde), orden: 'recientes' }));
          if (miSecuencia !== secuenciaCabina) return; // ya se puso otra cola
          const primera = (datos.videos || [])[0];
          if (!primera) return;
          activarAleatoria();
          const cola = [primera];
          reproducirCola(cola, 0);
          completarCola(cola, { desde: 0 });
        } catch { if (miSecuencia === secuenciaCabina) cabinaStats.textContent = 'No cargaron los audios.'; }
      } }, icono('dj'), 'Mezcla total'),
      h('button', { class: 'boton', type: 'button', onclick: async () => {
        if (!totalCatalogo) return;
        const miSecuencia = ++secuenciaCabina;
        try {
          const datos = await pedirAudios(new URLSearchParams(
            { audios: '1', limite: '60', desde: '0', orden: 'recientes' }));
          if (miSecuencia !== secuenciaCabina) return;
          const cola = datos.videos || [];
          if (!cola.length) return;
          reproducirCola(cola, 0);
          completarCola(cola, { desde: cola.length });
        } catch { if (miSecuencia === secuenciaCabina) cabinaStats.textContent = 'No cargaron los audios.'; }
      } }, 'Recientes'),
      h('button', { class: 'boton', type: 'button', onclick: () => {
        secuenciaCabina++; // también sin favoritos: manda este toque
        const favs = especiales.favs;
        if (!favs.length) { cabinaStats.textContent = 'Sin favoritos.'; return; }
        activarAleatoria();
        reproducirCola([...favs], Math.floor(Math.random() * favs.length));
      } }, 'Favoritos'),
      h('button', { class: 'boton', type: 'button', onclick: () => {
        secuenciaCabina++;
        const u = leerJSON('dj-ultima', null);
        const a = u && especiales.ultima?.id === u.id ? especiales.ultima : null;
        if (!a) { cabinaStats.textContent = 'Nada que seguir.'; return; }
        const cola = [a];
        rep.cola = cola; rep.historial = []; rep.fallos = 0;
        sonar(0, { guardarHistorial: false, desde: Number.isFinite(u.pos) && u.pos > 0 ? u.pos : 0 });
        completarCola(cola, { desde: 0 });
      } }, 'Seguir donde ibas')),
    cabinaStats);

  async function cargarPagina(genero, reiniciar) {
    const miSecuencia = ++secuencia;
    const qPagina = reiniciar ? q : (pagina.q ?? q);
    const ordenPagina = reiniciar ? orden : (pagina.orden ?? orden);
    if (reiniciar) pagina = { genero, tracks: [], total: 0, cargando: true, error: false, q: qPagina, orden: ordenPagina };
    else pagina.cargando = true;
    pintar();
    const p = paramsBase(qPagina);
    p.set('limite', reiniciar ? '60' : '120');
    p.set('desde', String(reiniciar ? 0 : pagina.tracks.length));
    p.set('orden', ordenPagina);
    p.set('carpeta', genero);
    try {
      const datos = await pedirAudios(p);
      if (miSecuencia !== secuencia) return;
      const vistos = new Set(pagina.tracks.map((a) => a.id));
      const antes = pagina.tracks.length;
      pagina.tracks = [...pagina.tracks, ...(datos.videos || []).filter((a) => !vistos.has(a.id))];
      pagina.total = Number.isFinite(datos.total) ? datos.total : pagina.tracks.length;
      // Página sin pistas nuevas pero total mayor: «Ver más» giraría
      // en vacío; se marca error para ofrecer Reintentar.
      if (pagina.tracks.length === antes && pagina.tracks.length < pagina.total) pagina.error = true;
      if (Array.isArray(datos.conteosFiltro)) conteosFiltro = normalizarConteos(datos.conteosFiltro);
      if (Array.isArray(datos.conteos) && datos.conteos.length) conteos = normalizarConteos(datos.conteos);
    } catch {
      if (miSecuencia !== secuencia) return;
      pagina.error = true;
    } finally {
      if (miSecuencia === secuencia) { pagina.cargando = false; pintar(); }
    }
  }

  const filaTrack = (a, i, alTocar) => {
    const { cancion, artista } = partir(a);
    const sonando = rep.cola[rep.i]?.id === a.id;
    const btnFav = h('button', {
      class: `dj-track-fav${esFavorita(a) ? ' activo' : ''}`, type: 'button',
      'data-id': a.id, 'aria-pressed': String(esFavorita(a)),
      title: esFavorita(a) ? 'Quitar de favoritos' : 'Agregar a favoritos',
      'aria-label': `${esFavorita(a) ? 'Quitar' : 'Agregar'} ${cancion} ${esFavorita(a) ? 'de' : 'a'} favoritos`,
      onclick: (e) => { e.stopPropagation(); alternarFavorita(a); },
    }, esFavorita(a) ? '♥' : '♡');
    const btnCola = h('button', {
      class: 'dj-track-cola', type: 'button', title: 'Agregar a la cola',
      'aria-label': `Agregar ${cancion} a la cola`,
      onclick: (e) => { e.stopPropagation(); agregarACola(a, btnCola); },
    }, '＋');
    const tocar = () => {
      // Tocar la que suena pausa/reanuda, como un reproductor pro.
      if (rep.cola[rep.i]?.id === a.id && rep.audio) {
        if (rep.audio.paused) reanudarAudio(); else rep.audio.pause();
      } else alTocar(i);
    };
    return h('div', {
      class: `dj-track${sonando ? ' sonando' : ''}`,
      'data-id': a.id, title: `${a.carpeta} · ${fmt(a.duracionAudioSeg || a.duracionSeg)}`,
      // La fila entera responde al toque; con teclado manda el botón
      // principal de dentro (abajo), que es la parada de Tab. La fila
      // no lleva role/tabindex propios: serían una segunda parada que
      // duplica la misma acción.
      onclick: tocar,
    },
      h('span', { class: 'dj-num' }, sonando
        ? h('span', { class: 'dj-eq', 'aria-hidden': 'true' }, h('i', {}), h('i', {}), h('i', {}))
        : String(i + 1)),
      arte(a, 'track'),
      h('button', { class: 'dj-track-main', type: 'button', 'aria-label': `Reproducir ${cancion}`,
        onclick: (e) => { e.stopPropagation(); tocar(); } },
        h('span', { class: 'dj-track-titulo' }, cancion),
        h('span', { class: 'dj-track-artista' }, [artista, a.carpeta, !solo && enAparato.ids?.has(a.id) ? 'sin conexión' : ''].filter(Boolean).join(' · '))),
      h('span', { class: 'dj-duracion' }, fmt(a.duracionAudioSeg || a.duracionSeg)),
      btnFav, btnCola);
  };

  // Lista de la tarjeta abierta. Género: página del servidor («Ver más»
  // pide la siguiente). Especiales: lista local ya acotada por ids.
  const listaTracks = (genero, listaDirecta = null) => {
    const esLocal = !!listaDirecta;
    const colaLocal = esLocal ? ordenarLocal(listaDirecta) : null;
    const visibles = esLocal ? colaLocal.slice(0, limite) : pagina.tracks;
    const total = esLocal ? colaLocal.length : pagina.total;
    const reproducirDesde = (i) => {
      if (esLocal) { reproducirCola([...colaLocal], i); return; }
      const cola = [...pagina.tracks];
      reproducirCola(cola, i);
      completarCola(cola, { genero, desde: pagina.tracks.length, total: pagina.total,
        qCola: pagina.q ?? q, ordenCola: pagina.orden ?? orden });
    };
    const reproducirTodo = (aleatoria) => {
      if (esLocal) {
        if (!colaLocal.length) return;
        if (aleatoria) activarAleatoria();
        reproducirCola([...colaLocal],
          aleatoria ? Math.floor(Math.random() * colaLocal.length) : 0);
        return;
      }
      if (!pagina.tracks.length) return;
      if (aleatoria) activarAleatoria();
      reproducirDesde(aleatoria ? Math.floor(Math.random() * pagina.tracks.length) : 0);
    };
    return h('div', { class: 'dj-lista' },
      h('div', { class: 'dj-acciones' },
        h('button', { class: 'boton primario', type: 'button', onclick: () => reproducirTodo(true) },
          icono('musica'), 'Aleatoria'),
        h('button', { class: 'boton', type: 'button', onclick: () => reproducirTodo(false) },
          'Reproducir'),
        h('span', { class: 'dj-orden', role: 'group', 'aria-label': 'Orden de la lista' },
          [['recientes', 'Recientes'], ['az', 'A–Z'], ['duracion', 'Duración']].map(([v, nombre]) =>
            h('button', { type: 'button', 'aria-pressed': String(orden === v), 'data-orden': v,
              onclick: async (ev) => {
                const teniaFoco = document.activeElement === ev.currentTarget;
                orden = v; limite = 60;
                if (esLocal) pintar(); else await cargarPagina(genero, true);
                if (teniaFoco && orden === v && (esLocal || !pagina.cargando)
                  && document.activeElement === document.body)
                  cuerpo.querySelector(`[data-orden="${v}"]`)?.focus();
              } }, nombre))),
        h('span', { class: 'chip' }, plural(total, 'canción', 'canciones'))),
      visibles.length
        ? h('div', { class: 'dj-tracks' }, visibles.map((a, i) => filaTrack(a, i, reproducirDesde)))
        : h('p', { class: 'dj-vacio' },
          !esLocal && pagina.cargando ? 'Cargando…' : 'Sin canciones.'),
      !esLocal && pagina.error
        ? h('button', { class: 'boton', type: 'button',
            onclick: async (ev) => {
              const teniaFoco = document.activeElement === ev.currentTarget;
              await cargarPagina(genero, !pagina.tracks.length);
              if (teniaFoco && !pagina.cargando
                && document.activeElement === document.body) enfocarVerMas(cuerpo);
            } },
          'No cargó. Reintentar')
        : visibles.length < total
          ? h('button', { class: 'boton', type: 'button',
              disabled: !esLocal && pagina.cargando,
              onclick: async (ev) => {
                if (esLocal) { limite += 120; pintar(); enfocarVerMas(cuerpo); return; }
                const teniaFoco = document.activeElement === ev.currentTarget;
                await cargarPagina(genero, false);
                if (teniaFoco && !pagina.cargando
                  && document.activeElement === document.body) enfocarVerMas(cuerpo);
              } },
            !esLocal && pagina.cargando ? 'Cargando…'
              : `Ver más (${(total - visibles.length).toLocaleString('es')} restantes)`)
          : null);
  };

  const tarjeta = (nombre, iconoNombre, tono, listaDirecta = null) => {
    const conteo = listaDirecta ? null
      : conteosVigentes().find((c) => c.nombre === nombre);
    const total = listaDirecta ? listaDirecta.length : (conteo?.conteo || 0);
    if (!total) return null;
    const esta = abierto === nombre;
    return h('section', { class: `dj-card${esta ? ' abierta' : ''}`, 'data-tono': tono || 'genero', 'data-tarjeta': nombre },
      h('button', { class: 'dj-cabeza', type: 'button', 'aria-expanded': String(esta),
        onclick: async (ev) => {
          const teniaFoco = document.activeElement === ev.currentTarget;
          abierto = esta ? null : nombre;
          limite = 60;
          if (abierto && !listaDirecta) await cargarPagina(nombre, true);
          else pintar();
          if (teniaFoco && abierto === (esta ? null : nombre) && (listaDirecta || !abierto || !pagina.cargando)
            && document.activeElement === document.body)
            [...cuerpo.querySelectorAll('.dj-card')]
              .find((c) => c.dataset.tarjeta === nombre)
              ?.querySelector('.dj-cabeza')?.focus();
        } },
        h('span', { class: 'fila-icono' }, icono(iconoNombre)),
        h('span', { class: 'dj-cabeza-texto' },
          h('span', { class: 'dj-nombre', title: nombre }, nombre)),
        h('span', { class: 'fila-dato' }, total.toLocaleString('es')),
        h('span', { class: 'dj-chevron', 'aria-hidden': 'true' }, esta ? '▾' : '▸')),
      esta ? listaTracks(nombre, listaDirecta) : null);
  };

  function pintar() {
    if (fallo) {
      cuerpo.replaceChildren(h('div', { class: 'dj-vacio' },
        h('p', {}, 'No cargaron los audios.'),
        h('button', { class: 'boton', type: 'button', onclick: () => cargar() }, 'Reintentar')));
      return;
    }
    if (!conteos) {
      cuerpo.replaceChildren(h('div', { class: 'dj-cargando', 'aria-busy': 'true' },
        h('span', { class: 'dj-eq grande', 'aria-hidden': 'true' }, h('i', {}), h('i', {}), h('i', {}), h('i', {})),
        h('p', {}, 'Cargando…')));
      return;
    }
    pintarModo();
    const duracionTotal = conteos.reduce((s, c) => s + (c.duracion || 0), 0);
    cabinaStats.textContent = [
      plural(totalCatalogo, 'audio', 'audios'),
      fmtTotal(duracionTotal),
    ].filter(Boolean).join(' · ');
    const especialesCards = [
      tarjeta('Favoritos', 'skills', 'fiesta', especiales.favs),
      tarjeta('Recientes', 'resumen', 'manejar', especiales.recientes),
      tarjeta('Más escuchadas', 'rayo', 'entrenar', especiales.mas),
    ].filter(Boolean);
    const generos = generosConAudio();
    const items = [...(q.trim() ? [] : especialesCards),
      ...generos.map((c) => tarjeta(c.nombre, 'musica', 'genero'))].filter(Boolean);
    cuerpo.replaceChildren(
      items.length
        ? h('details', { class: 'panel seccion-plegable', open: rejillaAbierta || !!q.trim() || null,
            ontoggle: (ev) => { if (ev.target === ev.currentTarget) rejillaAbierta = ev.currentTarget.open; } },
          h('summary', {}, 'Listas y géneros'),
          h('div', { class: 'dj-rejilla' }, items))
        : h('p', { class: 'dj-vacio' }, solo && !totalCatalogo ? 'Todavía no hay canciones en este aparato.' : 'Sin canciones.'));
  }

  const modoEl = h('div', { class: 'seg', role: 'group', 'aria-label': 'Qué canciones mostrar', hidden: true });
  function pintarModo() {
    modoEl.hidden = !local || !enAparato.total;
    const foco = modoEl.contains(document.activeElement) ? document.activeElement.dataset.modo : null;
    modoEl.replaceChildren(...[['1', 'Guardadas', enAparato.guardados.length], ['0', 'Todas', enAparato.total]]
      .map(([v, nombre, n]) => h('button', { type: 'button', 'data-modo': v, 'aria-pressed': String(solo === (v === '1')),
        disabled: (v === '0' && (sinRed || !navigator.onLine)) || null,
        onclick: () => {
          if (solo === (v === '1')) return;
          guardar('dj-solo-sin-conexion', v);
          recargarModo();
        } }, `${nombre} ${n.toLocaleString('es')}`)));
    if (foco) modoEl.querySelector(`[data-modo="${foco}"]`)?.focus({ preventScroll: true });
  }
  async function recargarModo() {
    await cargar();
    if (fallo || !raiz.isConnected) return;
    if (q.trim()) await refrescarBusqueda();
    else if (abierto && !LISTAS_PROPIAS.has(abierto)) cargarPagina(abierto, true);
  }
  async function leerAparato() {
    if (!local) return;
    try {
      // Red lenta y sin copia de la lista: no retener la pantalla por esto.
      const r = await Promise.race([local.audios(), new Promise((res) => setTimeout(res, 4000, null))]);
      if (r) enAparato = { ...r, ids: new Set(r.guardados.map((a) => a.id)) };
    } catch { /* sin lista ni copia: se queda lo que había */ }
  }

  // Ids locales (favoritos + escuchas + seguir donde ibas): se piden
  // por ?ids= en tandas de 200, sin bajar el catálogo.
  async function cargarEspeciales() {
    const ids = new Set([...favoritos, ...Object.keys(escuchas)]);
    const ultima = leerJSON('dj-ultima', null);
    if (typeof ultima?.id === 'string' && ultima.id) ids.add(ultima.id);
    const porId = new Map();
    const lista = [...ids];
    for (let i = 0; i < lista.length; i += 200) {
      const tanda = lista.slice(i, i + 200);
      const datos = await pedirAudios(new URLSearchParams(
        { audios: '1', limite: '200', ids: tanda.join(',') }));
      for (const v of datos.videos || []) porId.set(v.id, v);
    }
    especiales = {
      favs: [...favoritos].map((id) => porId.get(id)).filter(Boolean),
      recientes: Object.entries(escuchas)
        .sort((x, y) => (y[1].ultima || 0) - (x[1].ultima || 0))
        .map(([id]) => porId.get(id)).filter(Boolean).slice(0, 50),
      mas: Object.entries(escuchas)
        .filter(([, e]) => e.n > 1)
        .sort((x, y) => y[1].n - x[1].n)
        .map(([id]) => porId.get(id)).filter(Boolean).slice(0, 50),
      ultima: ultima?.id ? (porId.get(ultima.id) || null) : null,
    };
  }

  async function cargar() {
    const miCarga = ++secuenciaCarga;
    fallo = false; conteos = null; pintar();
    await leerAparato();
    if (miCarga !== secuenciaCarga) return;
    solo = decidirSolo();
    secuencia++;
    try {
      // Primera carga acotada: 1 pista + conteos/total del catálogo,
      // y en paralelo los ids locales de favoritos/recientes.
      const [datos] = await Promise.all([
        pedirAudios(new URLSearchParams({ audios: '1', limite: '1' })),
        cargarEspeciales().catch(() => {}),
      ]);
      if (miCarga !== secuenciaCarga) return;
      conteos = normalizarConteos(datos.conteos);
      conteosFiltro = conteos;
      totalCatalogo = conteos.reduce((s, c) => s + (c.conteo || 0), 0);
      if (subtitulo) subtitulo.hidden = true;
    } catch (e) {
      if (miCarga !== secuenciaCarga) return;
      // El teléfono dice que hay red, pero no llega: lo guardado sí suena.
      if (!solo && e?.estado !== 401 && enAparato.guardados.length) { sinRed = true; return cargar(); }
      fallo = true;
      // 401/timeout traen su mensaje; el resto sí es «sin conexión».
      if (subtitulo) { subtitulo.hidden = false; subtitulo.textContent =
        /Sesión caducada|Tiempo agotado/.test(e?.message || '') ? e.message : 'Sin conexión.'; }
    }
    pintar();
  }

  // Búsqueda en servidor: conteosFiltro repinta las tarjetas y, si hay
  // un género abierto, su página se recarga con ?q=.
  async function refrescarBusqueda() {
    if (!cuerpo.isConnected) return; // temporizador vivo tras salir: nada
    const miSecuencia = ++secuencia;
    try {
      const datos = await pedirAudios(new URLSearchParams(
        { audios: '1', limite: '1', ...(q.trim() ? { q: q.trim() } : {}) }));
      if (miSecuencia !== secuencia) return;
      conteosFiltro = Array.isArray(datos.conteosFiltro) ? normalizarConteos(datos.conteosFiltro) : conteos;
      if (Array.isArray(datos.conteos) && datos.conteos.length) conteos = normalizarConteos(datos.conteos);
    } catch { /* se queda la lista anterior */ }
    if (abierto && !LISTAS_PROPIAS.has(abierto)) cargarPagina(abierto, true);
    else pintar();
  }

  const buscar = h('input', { class: 'filtro-texto', type: 'search', placeholder: 'Buscar…', style: { marginBottom: '12px' },
    'aria-label': 'Buscar género o canción', oninput: (e) => {
      q = e.target.value; limite = 60;
      clearTimeout(temporizador);
      temporizador = setTimeout(refrescarBusqueda, 250);
    } });
  buscar.value = q;
  cargar().then(async () => {
    if (!busca || fallo) return;
    await refrescarBusqueda();
    const [unico, ...otros] = generosConAudio();
    if (unico && !otros.length && q === busca) { abierto = unico.nombre; cargarPagina(abierto, true); }
  });
  const raiz = h('div', { class: 'dj-vista' }, sinTitulo ? null : titulo, cabina, modoEl, buscar, cuerpo);
  // Al guardarse más canciones cambian los números; la lista abierta no
  // se mueve. Si cambia la red y con ella la vista, se vuelve a cargar.
  local?.oir(raiz, async (ligero) => {
    if (ligero || !conteos) return;
    await leerAparato();
    if (!raiz.isConnected || !conteos) return;
    if (solo !== decidirSolo()) { if (!abierto && !q.trim()) recargarModo(); else pintarModo(); }
    else if (solo && !abierto && !q.trim()) recargarCallado();
    else pintarModo();
  });
  async function recargarCallado() {
    await cargarEspeciales().catch(() => {});
    const datos = await pedirAudios(new URLSearchParams({ audios: '1', limite: '1' }), true);
    if (!solo || abierto || !conteos) return;
    conteos = normalizarConteos(datos.conteos); conteosFiltro = conteos;
    totalCatalogo = conteos.reduce((s, c) => s + c.conteo, 0);
    pintar();
  }
  const cambioRed = () => {
    if (!raiz.isConnected) { window.removeEventListener('online', cambioRed); window.removeEventListener('offline', cambioRed); return; }
    if (navigator.onLine) sinRed = false;
    if (solo !== decidirSolo() || fallo) recargarModo(); else if (conteos) pintarModo();
  };
  if (local) { window.addEventListener('online', cambioRed); window.addEventListener('offline', cambioRed); }
  // Favoritos que llegan de otro equipo: su tarjeta y su lista se actualizan.
  respaldo.alLlegar('dj', raiz, () => {
    if (conteos && !fallo) cargarEspeciales().then(() => { if (raiz.isConnected) pintar(); }).catch(() => {});
  });
  return raiz;
}

export { VE, dj, reproducirAudioGlobal, verVideoGlobal };
