# DJ Videos

Tu música y tus videos en tu propio servidor, con modo sin conexión. Se instala en el celular como una app. Viene vacía: cada quien pone su contenido.

- **Escuchar:** géneros, favoritos, recientes, más escuchadas, temporizador para dormir y velocidad.
- **Ver:** videos por carpeta, con buscador.
- **Sin conexión:** qué está guardado, qué se está bajando, qué falta y cuánto ocupa. Se puede pausar.
- **Agregar:** sube tus archivos o pega enlaces.

Corre en Cloudflare Workers + R2. Sin dependencias en la app ni en el servidor.

## Probar en tu computadora

Necesitas Node 22 o más nuevo.

```
npm install
cp .dev.vars.example .dev.vars    # cambia la llave: 16 caracteres o más
npm run dev
```

Abre la dirección que aparece y entra con tu llave. Lo que subas se queda en tu computadora.

## Publicarla

Necesitas una cuenta de Cloudflare con R2 activado. R2 cobra si pasas de su nivel gratuito; revisa sus precios.

```
npx wrangler login
npm run crear       # crea el espacio para tus archivos
npm run publicar
npm run llave       # escribe tu llave: 16 caracteres o más
```

En el iPhone: abre la dirección en Safari → Compartir → **Agregar a inicio**.

## Bajar enlaces (opcional)

Pegar un enlace lo pone en cola; quien lo baja es este programa, en tu computadora. Necesita [yt-dlp](https://github.com/yt-dlp/yt-dlp) y ffmpeg.

```
SERVIDOR=https://tu-app.workers.dev LLAVE=tu-llave npm run descargar
```

Con `npm run descargar -- --seguir` se queda revisando la cola cada minuto.

Úsalo solo con contenido propio, libre o que tengas permiso de guardar, y respeta los términos de cada sitio.

## Límites

- Una sola llave, sin cuentas: quien la tenga puede ver, subir y borrar todo.
- Los favoritos se guardan en cada aparato.
- Hasta 4 GB por archivo. Lo que pase de 500 MB no se guarda sin conexión.
- En iPhone la descarga avanza solo con la app abierta y la pantalla encendida.

## Archivos

| Qué | Dónde |
|---|---|
| Pantallas | `publico/js/vistas/` |
| Modo sin conexión | `publico/sw.js` y `publico/js/vistas/videos-estados.js` |
| Servidor | `servidor/index.js` |
| Descargador | `scripts/descargar.mjs` |
| Pruebas | `pruebas/todo.mjs` (`npx playwright install chromium` y `npm test`) |

## Licencia

MIT: cualquiera puede usarla, cambiarla y compartirla. La licencia cubre el código, no la música ni los videos que agregues.
