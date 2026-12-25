// Prueba completa: servidor real en local (wrangler dev), descargador con un yt-dlp falso y navegador.
// npm test            FOTOS=<carpeta> npm test guarda capturas.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const LLAVE = 'llave-de-prueba-larga-123'; const PUERTO = 8799; const B = `http://localhost:${PUERTO}`;
const dir = mkdtempSync(join(tmpdir(), 'dj-prueba-'));
let bien = 0; let mal = 0;
const ok = (c, n, d = '') => { if (c) bien++; else mal++; console.log(`${c ? 'ok' : 'XX'} - ${n}${!c && d !== '' ? ` — ${JSON.stringify(d)}` : ''}`); };
const wav = (s) => { const n = 8000 * s; const b = Buffer.alloc(44 + n, 128); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); return b; };
const servidor = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', PUERTO, '--persist-to', dir, '--var', `LLAVE:${LLAVE}`], { env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, detached: true });
let bitacora = ''; servidor.stdout.on('data', (d) => { bitacora += d; }); servidor.stderr.on('data', (d) => { bitacora += d; });
let navegador;
const pedir = async (ruta, metodo = 'GET', cuerpo, cab = { 'x-llave': LLAVE }) => {
  const crudo = Buffer.isBuffer(cuerpo);
  const r = await fetch(B + ruta, { method: metodo, headers: cab, body: cuerpo === undefined ? undefined : crudo ? cuerpo : JSON.stringify(cuerpo) });
  return { s: r.status, h: r.headers, d: await r.clone().json().catch(() => null), b: Buffer.from(await r.arrayBuffer()) };
};
try {
  for (let i = 0; ; i++) { try { if ((await fetch(`${B}/api/sesion`)).status === 401) break; } catch { /* arrancando */ } if (i > 80) throw new Error('No arrancó: ' + bitacora.slice(-800)); await new Promise((r) => setTimeout(r, 500)); }

  // ── Servidor ──
  for (const r of ['/ve/api/lista', '/ve/api/historial', '/ve/video/a00000000000000000000']) ok((await pedir(r, 'GET', undefined, {})).s === 401, `Sin llave no se ve ${r}`);
  ok((await pedir('/ve/api/lista', 'GET', undefined, { 'x-llave': 'mala' })).s === 401, 'Con llave mala tampoco');
  ok((await pedir('/api/entrar', 'POST', { llave: 'mala' }, { 'x-dj-videos': '1' })).s === 403, 'Entrar con llave mala se rechaza');
  const e = await pedir('/api/entrar', 'POST', { llave: LLAVE }, { 'x-dj-videos': '1' }); const cookie = e.h.get('set-cookie').split(';')[0];
  ok(/HttpOnly/.test(e.h.get('set-cookie')) && (await pedir('/ve/api/lista', 'GET', undefined, { cookie })).s === 200, 'La sesión abre la lista');
  ok((await pedir('/ve/api/carpetas', 'POST', { nombre: 'X' }, { cookie })).s === 401, 'Otra página no puede escribir con tu sesión');
  ok((await pedir('/ve/api/lista', 'GET', undefined, { cookie: cookie.replace(/=\d+/, '=9999999999') })).s === 401, 'Una sesión alterada no vale');
  const vacia = (await pedir('/ve/api/lista')).d; ok(vacia.videos.length === 0, 'Empieza vacía, sin canciones de nadie');
  const grande = Buffer.alloc(6 * 1024 * 1024, 1); const cola = Buffer.alloc(1000, 2);
  const s = (await pedir('/ve/api/subidas', 'POST', { titulo: 'Partida', tipo: 'video/mp4', tamano: grande.length + cola.length, duracionSeg: 9 })).d;
  const base = `/ve/api/subidas/${s.id}/${encodeURIComponent(s.subida)}`;
  const partes = [(await pedir(`${base}/1`, 'PUT', grande)).d, (await pedir(`${base}/2`, 'PUT', cola)).d];
  ok((await pedir(base, 'POST', { partes })).s === 200 && (await pedir(base, 'POST', { partes })).s === 200, 'Subida por trozos; repetir el cierre no falla');
  const med = `/ve/video/${s.id}`; const total = grande.length + 1000;
  const rg = (r) => pedir(med, 'GET', undefined, { 'x-llave': LLAVE, range: r });
  const f = await rg('bytes=-10'); ok(f.s === 206 && f.b.equals(Buffer.alloc(10, 2)) && f.h.get('content-range') === `bytes ${total - 10}-${total - 1}/${total}`, 'Range del final');
  const m = await rg('bytes=100-199'); ok(m.s === 206 && m.b.length === 100, 'Range del medio'); ok((await rg(`bytes=${total}-`)).s === 416, 'Range imposible da 416');
  ok((await pedir(med, 'HEAD')).h.get('content-length') === String(total), 'HEAD dice el tamaño');
  ok((await pedir('/ve/api/subidas', 'POST', { tipo: 'text/html', tamano: 5 })).s === 400, 'Solo acepta audio o video');
  ok((await pedir('/ve/api/carpetas', 'POST', { nombre: 'Favoritos' })).s === 400, 'Nombres reservados no se usan');
  await Promise.all(Array.from({ length: 6 }, (_, i) => pedir('/ve/api/carpetas', 'POST', { nombre: `C${i}` })));
  ok((await pedir('/ve/api/lista')).d.carpetas.filter((c) => /^C\d$/.test(c.nombre)).length === 6, 'Cambios a la vez: no se pierde ninguno');
  await pedir('/ve/api/carpetas/renombrar', 'POST', { actual: 'C0', nuevo: 'Clases' }); for (let i = 1; i < 6; i++) await pedir(`/ve/api/carpetas/C${i}`, 'DELETE');
  ok((await pedir('/ve/api/lista')).d.carpetas.map((c) => c.nombre).join() === 'General,Clases', 'Renombrar y eliminar carpetas');
  ok((await pedir(`/ve/api/videos/${s.id}`, 'DELETE')).s === 200 && (await pedir(med)).s === 404, 'Borrar quita también el archivo');

  // ── Descargador ──
  const falso = join(dir, 'yt-dlp'); writeFileSync(join(dir, 'a.wav'), wav(5));
  writeFileSync(falso, `#!${process.execPath}\nconst fs=require('fs'),a=process.argv.slice(2),u=a.at(-1);if(u.includes('falla')){console.error('ERROR: no disponible');process.exit(1)}\nif(a.includes('--dump-single-json'))console.log(JSON.stringify({title:'Bajada — Prueba',duration:5}));else{const o=a[a.indexOf('-o')+1];console.log('[download]  50.0% of 1MB');fs.copyFileSync(${JSON.stringify(join(dir, 'a.wav'))},o.replace('%(ext)s',a.includes('-x')?'mp3':'mp4'));fs.writeFileSync(o.replace('%(ext)s','jpg'),'jpg')}\n`); chmodSync(falso, 0o755);
  const c1 = (await pedir('/ve/api/cola', 'POST', { urls: ['https://ejemplo.com/uno?utm_source=x', 'https://ejemplo.com/uno', 'https://ejemplo.com/falla', 'javascript:1'], modo: 'solo-audio', carpeta: 'Salsa' })).d;
  ok(c1.agregadas === 2 && c1.invalidas.length === 1, 'La cola quita repetidos e inválidos', c1);
  const correr = () => new Promise((r) => { const p = spawn(process.execPath, ['scripts/descargar.mjs'], { env: { ...process.env, SERVIDOR: B, LLAVE, YTDLP: falso } }); let t = ''; p.stdout.on('data', (x) => { t += x; }); p.stderr.on('data', (x) => { t += x; }); p.on('close', () => r(t)); });
  const t1 = await correr(); const l1 = (await pedir('/ve/api/lista')).d.videos; const baj = l1.find((v) => v.estado === 'listo');
  ok(baj?.titulo === 'Bajada — Prueba' && baj.carpeta === 'Salsa' && baj.miniatura && baj.tieneAudio, 'El descargador baja, sube y marca listo', [t1, l1]);
  ok(l1.find((v) => v.estado === 'error')?.motivo === 'no disponible', 'Lo que falla dice por qué');
  await pedir(`/ve/api/videos/${l1.find((v) => v.estado === 'error').id}`, 'DELETE');

  // ── Navegador ──
  navegador = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await navegador.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'es-MX' });
  const p = await ctx.newPage(); p.setDefaultTimeout(15000); const errores = []; p.on('pageerror', (x) => errores.push(x.message)); p.on('dialog', (x) => x.accept());
  const foto = (n) => process.env.FOTOS && p.screenshot({ path: join(process.env.FOTOS, `${n}.png`) });
  const boton = (n) => p.getByRole('button', { name: n }); const vista = () => p.locator('#vista').innerText();
  await p.goto(B); await p.getByLabel('Llave').fill('otra'); await boton('Entrar').click(); await p.getByText('Llave incorrecta.').waitFor(); ok(true, 'La entrada avisa si la llave está mal'); await foto('0-entrar');
  await p.getByLabel('Llave').fill(LLAVE); await boton('Entrar').click(); await p.waitForFunction(() => navigator.serviceWorker.controller);
  await boton('Agregar').click();
  const subir = async (archivos, carpeta) => { await p.getByLabel('Carpeta para lo que subas').selectOption(carpeta); await p.getByLabel('Archivos de música o video').setInputFiles(archivos); await p.getByText(/\d+ subidos?\./).waitFor(); };
  await subir([1, 2, 3].map((i) => ({ name: `Canción ${i} — Artista.wav`, mimeType: 'audio/wav', buffer: wav(20 + i) })), 'Cumbia'); await foto('1-agregar');
  await p.reload(); await boton('Agregar').click(); await subir([{ name: 'Clase uno.mp4', mimeType: 'video/mp4', buffer: wav(3) }], 'Cursos');
  const l2 = (await pedir('/ve/api/lista')).d.videos; ok(l2.length === 5 && l2.find((v) => v.titulo === 'Canción 1 — Artista')?.duracionSeg === 21, 'Subir desde la página, con su duración', l2.map((v) => [v.titulo, v.duracionSeg]));
  await boton('Sin conexión').first().click(); await boton('Guardar sin conexión').click(); await p.waitForFunction(() => /Canciones: 4 de 4 · Videos: 1 de 1/.test(document.querySelector('#vista').innerText), null, { timeout: 30000 }); ok(true, 'Se guarda todo sin conexión'); await foto('2-sin-conexion');
  await boton('Escuchar').click(); await boton(/^Guardadas 4/).waitFor(); await p.locator('summary', { hasText: 'Listas y géneros' }).click(); await foto('3-escuchar');
  ok(/Cumbia/.test(await vista()) && /Salsa/.test(await vista()), 'Los géneros salen de tus carpetas', await vista());
  await boton('Ver', { exact: true }).last().click(); await p.goto(`${B}/#/ver`); await p.locator('.ve-tarjeta').waitFor(); ok(/Clase uno/.test(await vista()), 'Ver enseña los videos');
  await ctx.setOffline(true); process.kill(-servidor.pid, 'SIGSTOP'); await p.goto(`${B}/#/escuchar`); await p.reload();
  await boton(/^Guardadas 4/).waitFor(); await p.locator('summary', { hasText: 'Listas y géneros' }).click(); await p.locator('.dj-cabeza', { hasText: 'Cumbia' }).click(); await p.locator('.dj-track-main').first().click();
  await p.waitForFunction(() => /^0:0[1-9]/.test(document.querySelector('.dj-rep-tiempo')?.textContent || '')); ok(true, 'Sin red la app abre y la canción suena'); await foto('4-sin-red');
  process.kill(-servidor.pid, 'SIGCONT'); await ctx.setOffline(false); await p.goto(`${B}/#/agregar`); await p.reload();
  await p.locator('summary', { hasText: /^Más/ }).click(); await p.locator('summary', { hasText: 'Borrar archivos' }).click(); await p.locator('.ve-hist-fila', { hasText: 'Canción 1' }).getByRole('button', { name: 'Borrar' }).click(); await p.getByText('Borrado.').waitFor();
  ok((await pedir('/ve/api/lista')).d.videos.length === 4, 'Borrar desde la página');
  ok(await p.evaluate(async (ids) => (await (await caches.open('dj-videos-offline-v1')).keys()).filter((k) => /\/ve\/video\//.test(k.url)).length === ids, 4), 'Y también se borra la copia del aparato');
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No se sale de la pantalla');
  await boton('Salir').click(); await p.getByLabel('Llave').waitFor(); ok(true, 'Salir pide la llave otra vez');
  ok(!errores.length, 'Sin errores de página', errores);
} catch (x) { ok(false, 'La prueba no terminó', String(x.stack).slice(0, 700)); if (navegador) { const pg = navegador.contexts()[0]?.pages()[0]; if (process.env.FOTOS) await pg?.screenshot({ path: join(process.env.FOTOS, 'error.png') }).catch(() => {}); console.log((await pg?.locator('#vista').innerText().catch(() => ''))?.slice(0, 400)); } console.log(bitacora.slice(-900)); }
await navegador?.close(); try { process.kill(-servidor.pid, 'SIGCONT'); process.kill(-servidor.pid, 'SIGTERM'); } catch { /* ya cerró */ }
await new Promise((r) => setTimeout(r, 800)); rmSync(dir, { recursive: true, force: true });
console.log(`\n${bien} bien, ${mal} mal`); process.exit(mal ? 1 : 0);
