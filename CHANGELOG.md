# Changelog

Cambios importantes de TurboGet, del más reciente al más antiguo.

## 2026-12-05 — Vídeos de WhatsApp Web

### Corregido
- Descargar un estado o un vídeo de chat en WhatsApp Web fallaba con "yt-dlp falló: Unsupported URL". WhatsApp descifra sus vídeos dentro de la pestaña y los sirve desde su propio service worker (`web.whatsapp.com/stream/video?key=...`), así que esa dirección no lleva a ningún sitio fuera de la página. Ahora la extensión copia el vídeo ya descifrado desde la página, se lo pasa a TurboGet y aparece en la lista como cualquier descarga, en la carpeta Video, con el nombre `WhatsApp estado <fecha hora>.mp4`.
- En WhatsApp el menú del botón ofrece solo "Calidad original": el vídeo es el que es, no hay calidades que elegir.
- Desde el popup de la extensión también funciona: pide a la pestaña que copie el vídeo.

## 2026-12-02 — Botón de descarga en Instagram y redes sociales

### Corregido
- El botón "Descargar este vídeo" no aparecía en Instagram: se pegaba al primer vídeo de la página (el feed o un reel escondido) en lugar del que estás viendo. Ahora elige el vídeo visible, lo sigue al hacer scroll y flota por encima del reproductor en Instagram, X, TikTok, Facebook y similares.
- En esas redes se descarga el enlace del post o reel en vez de un trozo del vídeo capturado de la red.
- En el feed de Instagram se mandaba la dirección del feed (`instagram.com/?hl=es`) y yt-dlp fallaba con "Unable to extract": ahora busca el enlace del post que contiene el vídeo. Si no lo encuentra, el botón pide abrir el post en lugar de mandar algo que va a fallar.
- En Instagram, a veces el botón no respondía al pulsarlo:
  - Con un post abierto, el botón quedaba fuera de su ventana y Instagram tomaba el clic como un clic fuera del post. Ahora va dentro de esa ventana y no deja pasar el clic a la página.
  - El botón se rehacía varias veces por segundo porque el vídeo del feed de detrás también contaba como visible. Ahora se ignoran los vídeos tapados y se mantiene el vídeo actual mientras siga en pantalla.
  - Cada vez que se rehacía el botón se registraba un escuchador de clic nuevo en la página; ahora hay uno solo.
- Más redes reconocidas: Threads, Reddit, Bluesky, Pinterest, LinkedIn, Kick, Rumble, VK, 9GAG y Streamable.
- La extensión añadía escuchadores repetidos a los vídeos en cada cambio de la página; ahora se añaden una vez y el escaneo se limita a uno cada 250 ms.

## 2026-12-01 — Playlists, formatos y fiabilidad

### Añadido
- **Playlists de YouTube**: lista de vídeos con casillas, descarga en vídeo o MP3 y carpeta con el nombre de la lista.
- **Selector de formato** al añadir una URL de vídeo: mejor calidad, 1080p, 720p, 480p, 360p o solo audio MP3.
- **"Descargar como audio / como vídeo"** en el menú contextual de las descargas de vídeo.
- **Actualización automática de yt-dlp** una vez al día, y manual en *Ayuda*.
- **X para ocultar** el botón de descarga que aparece sobre los vídeos.
- **Registro de capturas** en las opciones de la extensión.

### Corregido
- Audio de YouTube fallaba con "Requested format is not available": yt-dlp actualizado y reintento sin las cookies del navegador.
- Las playlists solo descargaban un vídeo.
- Un vídeo podía darse por terminado aunque solo se hubiera guardado su pista de audio.
- El puente local fallaba cuando Windows reservaba su puerto (Hyper-V / WSL): ahora prueba varios puertos.
- El host nativo ya no da por entregada una descarga si no pudo conectar con la app.
- El programador mostraba valores por defecto en lugar del horario guardado de la cola.
- Los nombres largos ocultaban el icono del tipo de archivo.
- El límite de 1.000 URLs de las descargas por lote no se aplicaba.
- Las pruebas usan su propio canal y carpeta, sin tocar un TurboGet abierto.

## 2026-11-16 — Instalador de Linux

### Añadido
- **Instalador de Linux** `.run` autoextraíble: instalación por usuario sin `sudo`, entrada en el menú, comando `turboget` y registro del host nativo en Chrome, Chromium, Brave, Edge, Vivaldi y Opera.
- Soporte de Linux en la app: autoarranque con la sesión y herramientas propias en `tools/linux`.

## 2026-10-26 — Primera versión completa

Incluye:
- Motor de descargas segmentado con división dinámica, reanudación, reintentos, límite de velocidad, hashes, espejos, FTP, proxy y autenticación.
- App de escritorio con Electron + React: categorías, colas, programador, diálogo de progreso por conexión, opciones y bandeja del sistema.
- Extensión Manifest V3 con captura de descargas, detector de vídeos y streams, y host de Native Messaging.
- Vídeo y streaming: HLS, DASH, yt-dlp, unión con FFmpeg y detección de DRM.
- Descargas por lote y Site Grabber.
- Instalador de Windows con Inno Setup.
