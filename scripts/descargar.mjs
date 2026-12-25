// Baja los enlaces de la cola con yt-dlp y los sube a tu servidor.
// Uso:  SERVIDOR=https://… LLAVE=… node scripts/descargar.mjs [--seguir]
// Necesita yt-dlp y ffmpeg instalados. Úsalo solo con contenido que tengas derecho a guardar.
import { spawn } from 'node:child_process';
import { mkdtemp, open, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { SERVIDOR, LLAVE, YTDLP = 'yt-dlp' } = process.env;
if (!SERVIDOR || !LLAVE) { console.error('Faltan SERVIDOR y LLAVE.'); process.exit(1); }
const TROZO = 20 * 1024 * 1024;
async function pedir(ruta, metodo = 'GET', cuerpo) {
  const crudo = cuerpo instanceof Uint8Array;
  const r = await fetch(new URL(`/ve/api/${ruta}`, SERVIDOR), { method: metodo, headers: { 'x-llave': LLAVE, ...(cuerpo ? { 'content-type': crudo ? 'application/octet-stream' : 'application/json' } : {}) },
    body: cuerpo && !crudo ? JSON.stringify(cuerpo) : cuerpo });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `El servidor respondió ${r.status}`);
  return d;
}
function ytdlp(args, alLeer = () => {}) {
  return new Promise((bien, mal) => {
    const p = spawn(YTDLP, args); let salida = ''; let error = '';
    p.stdout.on('data', (b) => { salida += b; alLeer(String(b)); });
    p.stderr.on('data', (b) => { error += b; });
    p.on('error', () => mal(new Error('No encuentro yt-dlp: instálalo primero.')));
    p.on('close', (c) => (c === 0 ? bien(salida) : mal(new Error((/ERROR: (.*)/.exec(error)?.[1] || 'yt-dlp falló').slice(0, 400)))));
  });
}
async function subir(v, ruta, info) {
  const { size } = await stat(ruta);
  const { subida } = await pedir('subidas', 'POST', { id: v.id, titulo: info.title, tamano: size, tipo: v.soloAudio ? 'audio/mpeg' : 'video/mp4', soloAudio: v.soloAudio, carpeta: v.carpeta, duracionSeg: info.duration });
  const base = `subidas/${v.id}/${encodeURIComponent(subida)}`; const f = await open(ruta); const partes = [];
  try {
    for (let i = 0; i * TROZO < size; i++) {
      const b = Buffer.alloc(Math.min(TROZO, size - i * TROZO)); await f.read(b, 0, b.length, i * TROZO);
      partes.push(await pedir(`${base}/${i + 1}`, 'PUT', b));
    }
    await pedir(base, 'POST', { partes });
  } catch (e) { await pedir(base, 'DELETE').catch(() => {}); throw e; } finally { await f.close(); }
}
async function bajar(v) {
  const dir = await mkdtemp(join(tmpdir(), 'dj-videos-'));
  try {
    const info = JSON.parse(await ytdlp(['--no-playlist', '--dump-single-json', '--', v.url]));
    await pedir(`videos/${v.id}/progreso`, 'POST', { porcentaje: 0, titulo: info.title });
    const alto = v.calidad === 'mejor' ? '' : `[height<=${parseInt(v.calidad, 10) || 720}]`;
    const formato = v.soloAudio ? ['-f', 'bestaudio/best', '-x', '--audio-format', 'mp3', '--audio-quality', '128K']
      : ['-f', `bv*${alto}[ext=mp4]+ba[ext=m4a]/b${alto}[ext=mp4]/bv*${alto}+ba/b`, '--merge-output-format', 'mp4', '--remux-video', 'mp4'];
    let ultimo = 0;
    await ytdlp(['--no-playlist', '--newline', '--max-filesize', '4G', '--write-thumbnail', '--convert-thumbnails', 'jpg', ...formato, '-o', join(dir, 'm.%(ext)s'), '--', v.url], (t) => {
      const p = /\[download\]\s+([\d.]+)%/.exec(t);
      if (p && Date.now() - ultimo > 5000) { ultimo = Date.now(); pedir(`videos/${v.id}/progreso`, 'POST', { porcentaje: Math.round(p[1]) }).catch(() => {}); }
    });
    const archivos = await readdir(dir);
    const medio = archivos.find((a) => a === (v.soloAudio ? 'm.mp3' : 'm.mp4'));
    if (!medio) throw new Error('La descarga no dejó un archivo que se pueda usar.');
    if (archivos.includes('m.jpg')) await pedir(`videos/${v.id}/miniatura`, 'PUT', await readFile(join(dir, 'm.jpg'))).catch(() => {});
    await subir(v, join(dir, medio), info);
    console.log('✓', info.title);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
do {
  const { videos } = await pedir('cola').catch((e) => { console.error(e.message); if (!process.argv.includes('--seguir')) process.exitCode = 1; return { videos: [] }; });
  for (const v of videos) {
    try { await bajar(v); }
    catch (e) { console.error('✕', v.url, '—', e.message); await pedir(`videos/${v.id}/error`, 'POST', { motivo: e.message }).catch(() => {}); }
  }
  if (process.argv.includes('--seguir')) await new Promise((r) => setTimeout(r, 60000));
} while (process.argv.includes('--seguir'));
