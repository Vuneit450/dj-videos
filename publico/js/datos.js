// Capa de datos. Con el Worker (producción) el catálogo llega de GET /api/catalogo (R2) y hace falta entrar con la
// llave; sin Worker (prototipo servido como archivos) se lee datos/catalogo.json. Las vistas no notan la diferencia.

async function leerJsonRespuesta(r) {
  const tipo = (r.headers.get('content-type') || '').toLowerCase();
  if (!r.ok && !tipo.includes('json')) return {};
  if (r.status === 204 || r.status === 205 || r.headers.get('content-length') === '0') return {};
  const texto = await r.text();
  if (!texto.trim()) return {};
  let crudo = null;
  if (tipo.includes('json')) { try { crudo = JSON.parse(texto); } catch { crudo = null; } }
  if (crudo && typeof crudo === 'object' && !Array.isArray(crudo)) return crudo;
  if (!r.ok) return {};
  throw Object.assign(new Error('El servidor respondió algo ilegible: reintenta en un momento.'), { ilegible: true });
}
function errorHttp(estado, mensajeServidor) {
  const reintentable = estado === 429 || estado === 502 || estado === 503 || estado === 504;
  const mensaje = typeof mensajeServidor === 'string' && mensajeServidor ? mensajeServidor
    : estado === 429 ? 'Demasiados intentos: espera unos segundos y reintenta.'
    : reintentable ? `Servidor ocupado (${estado}): reintenta en unos segundos.`
    : `Error ${estado}`;
  return Object.assign(new Error(mensaje), { estado, ...(reintentable ? { reintentable: true } : {}) });
}

export { errorHttp, leerJsonRespuesta };
