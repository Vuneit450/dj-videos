import { quitarAcentos } from '../ui.js';

const CARPETAS_MUSICA = new Set(['Pop', 'Electrónica', 'Bachata', 'Urbano - Reguetón',
  'Brasileño - Sertanejo', 'Rap - Hip hop', 'Regional mexicano', 'Lo-fi - Chill',
  'Balada - Romántica', 'Cumbia', 'Rock', 'Salsa', 'Me gusta', 'Otros']);

const esMusica = (v) => v.estado === 'listo' && !!v.tieneAudio && !v.audioSinAudio
  && v.carpeta !== 'Cursos' && (!!v.soloAudio || CARPETAS_MUSICA.has(v.carpeta));

const duracion = (v) => v.duracionAudioSeg || v.duracionSeg || 0;
function conteosDe(lista) {
  const mapa = new Map();
  for (const v of lista) {
    const c = mapa.get(v.carpeta) || { nombre: v.carpeta, conteo: 0, duracion: 0 };
    c.conteo += 1; c.duracion += duracion(v);
    mapa.set(v.carpeta, c);
  }
  return [...mapa.values()];
}

function responderAudios(canciones, params) {
  let videos = canciones.map((v) => ({ ...v, carpeta: v.carpeta || 'Otros' }));
  const conteos = conteosDe(videos);
  const q = quitarAcentos(params.get('q') || '').trim();
  if (q) videos = videos.filter((v) => quitarAcentos(v.titulo || '').includes(q) || quitarAcentos(v.carpeta).includes(q));
  const conteosFiltro = conteosDe(videos);
  if (params.get('ids') !== null) {
    const ids = new Set(params.get('ids').split(','));
    videos = videos.filter((v) => ids.has(v.id));
  }
  const porTitulo = (a, b) => (a.titulo || '').localeCompare(b.titulo || '', 'es');
  const orden = params.get('orden');
  videos.sort(orden === 'az' ? porTitulo
    : orden === 'duracion' ? (a, b) => duracion(b) - duracion(a) || porTitulo(a, b)
      : (a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')) || porTitulo(a, b));
  if (params.get('carpeta') !== null) videos = videos.filter((v) => v.carpeta === params.get('carpeta'));
  const total = videos.length;
  const desde = Number(params.get('desde')) || 0;
  const limite = Number(params.get('limite')) || 60;
  return { videos: videos.slice(desde, desde + limite), total, conteos, conteosFiltro,
    siguiente: desde + limite < total ? desde + limite : null };
}

export { esMusica, responderAudios };
