# Changelog

Cambios importantes de TurboGet, del más reciente al más antiguo.

## 2026-12-19 — Sin publicar: extensión 1.0.7

### Cambiado
- El botón "Descargar este vídeo" solo aparece cuando el vídeo está en pausa o ha terminado. Mientras se reproduce se oculta, para no tapar los controles del reproductor (pantalla completa, ajustes...), y vuelve al pausar. Si el reproductor cambia de vídeo dentro de la misma página (siguiente episodio, otro servidor), el botón sigue al nuevo.

## 2026-12-17 — TurboGet 1.3.0: listas, búsqueda, arrastrar enlaces e inicios de sesión

### Nuevo
- **Tutorial de introducción para principiantes.** Se abre solo la primera vez y luego desde Ayuda → Tutorial de introducción. Cinco pasos: qué es TurboGet, cómo instalar la extensión en Chrome, Edge, Brave u Opera (con los nombres exactos de cada botón, la ruta de la carpeta para copiar o abrir, y un aviso en directo de "✓ Extensión conectada" cuando ya funciona), la primera descarga, vídeos y música, y trucos útiles.
- **Arrastrar y soltar enlaces** sobre la ventana principal: un enlace del navegador, texto con direcciones o un archivo de lista (`.txt`, `.ef2`, `.json`). Un solo enlace abre el diálogo de información de siempre; varios abren una lista para marcar cuáles descargar.
- **Exportar e importar la lista de descargas** (Tareas → Exportar lista / Importar lista). En `.json` se conservan nombre, carpeta, descripción, hash y espejos; también se puede guardar como `.txt` (solo enlaces) o `.ef2`, el formato de otros gestores de descargas, que también se puede importar. Si una carpeta de la lista no existe en este equipo, se usa la de siempre.
- **Buscador** en la barra de herramientas (Ctrl+F): filtra por nombre, dirección o descripción; Esc lo borra.
- **"El archivo ya existe"**: el diálogo de información avisa si ya hay un archivo con ese nombre en la carpeta y deja elegir entre guardarlo como «nombre (1)» o reemplazarlo. El comportamiento por defecto se cambia en Opciones → Guardar en.
- **Categorías propias** (Opciones → Categorías): nombre, extensiones y carpeta (ruta completa, subcarpeta o la del nombre). Aparecen en el panel izquierdo y tienen prioridad sobre las de serie.
- **Inicios de sesión por sitio** (Opciones → Inicios de sesión): usuario y contraseña para un sitio y sus subdominios, usados por las descargas que no traen los suyos. Las contraseñas se cifran con el almacén seguro del sistema (DPAPI en Windows, el llavero en Linux), se guardan aparte de la lista de descargas y nunca vuelven a la ventana.
- **Progreso en la barra de tareas** (el botón de TurboGet se llena con el avance total) y **velocidad en el icono de la bandeja**.
- **El equipo no se suspende mientras hay descargas en curso** (Opciones → General, activado por defecto).
- **Extensión 1.0.6:** mantener **Alt** al hacer clic en un enlace deja esa descarga al navegador, y un **tamaño mínimo** (opciones de la extensión) deja los archivos pequeños en el navegador.

### Corregido
- Si el enlace principal deja de funcionar a mitad de la descarga (404, 403, 410...), TurboGet continúa desde el siguiente servidor espejo sin perder lo ya descargado. Antes los espejos solo se probaban al empezar.
- Tras un reintento, una descarga podía volver a fallar al final con el error del intento anterior aunque esta vez todo hubiera ido bien.

## 2026-12-17 — TurboGet 1.2.0: conexiones más listas, antivirus, hash y tema oscuro

### Nuevo
- **Reparto más inteligente entre conexiones.** Cuando una conexión termina su parte, ayuda a la que más va a tardar en acabar (lo que le falta dividido entre su velocidad), no solo a la que tiene más bytes pendientes. Y reparte en proporción: si la conexión que ayuda es lenta, la nueva se queda con casi todo el trozo, así las dos terminan a la vez y el final de la descarga no espera a una conexión que se arrastra.
- **Conexiones atascadas o muy lentas se reabren solas.** Si una conexión pasa 12 s sin recibir datos, o va cinco veces más lenta que la mediana de las demás durante 8 s, se cierra y se abre otra (como mucho 3 veces por trozo, y nunca con un límite de velocidad activo). Antes había que esperar los 25 s del tiempo de espera de la red.
- **Límite de conexiones por servidor** (Opciones → Conexión, 16 por defecto). Suma todas las descargas al mismo servidor, para que subir a 24 o 32 conexiones no provoque cortes ni bloqueos. Y si un servidor rechaza conexiones extra con HTTP 429 o 503 mientras las demás siguen recibiendo, esa conexión se retira en vez de insistir.
- **Antivirus o comando tras cada descarga** (Opciones → Al terminar), con `%FILE%`, `%DIR%` y `%NAME%`. Botón para usar Microsoft Defender en Windows (ClamAV en Linux). Si el comando termina con error, como hace un antivirus al encontrar una amenaza, aparece un aviso.
- **Hash y servidores espejo al añadir una descarga.** En "Información de la descarga", la sección *Verificación y servidores espejo* acepta un MD5, SHA-1 o SHA-256 (el tipo se detecta por la longitud) y una lista de espejos. Si el hash no coincide, la descarga queda con error; si coincide, el aviso de completado lo confirma.
- **Tema oscuro** (Opciones → General → Tema: Claro, Oscuro o Según el sistema). Cambia la ventana principal y todas las ventanas de progreso a la vez.
- **Sonido al terminar o fallar una descarga** (Opciones → Al terminar), con botón para probarlo. Se genera con Web Audio, sin archivos de sonido.

### Cambiado
- El bucle de conexiones salió de `download-task.ts` a su propio módulo (`segment-workers.ts`), con el vigilante (`connection-watchdog.ts`) y el límite por servidor (`host-limiter.ts`) aparte. `download-task.ts` baja de 932 a ~840 líneas.
- La velocidad de cada conexión se suaviza (media móvil de ~1 s) en lugar de medirse en ventanas sueltas de 250 ms.

## 2026-12-09 — TurboGet 1.1.0: actualizaciones automáticas

### Nuevo
- TurboGet se actualiza solo desde las Releases de GitHub. Cada pocas horas mira si hay una versión nueva, la descarga en segundo plano, comprueba su SHA-256 y la instala en la misma carpeta. Después se vuelve a abrir. Nunca corta descargas: espera a que no haya ninguna en curso y a que la ventana principal esté minimizada o en la bandeja, o instala al cerrar TurboGet.
- **Ayuda → Buscar actualizaciones de TurboGet** para buscarla a mano, y "Acerca de" muestra la versión real.
- La versión sale de un solo sitio (`apps/desktop/package.json`) y `npm run publish:release` publica el instalador con su `.sha256` y las notas del CHANGELOG.

### Corregido
- Elegir otra carpeta en "Información de la descarga" (por ejemplo la raíz de un disco, `E:`) cerraba el cuadro y la descarga no se añadía. En Windows, crear carpetas "recursivamente" falla con EPERM en la raíz de una unidad aunque exista; ahora solo se crean las carpetas que faltan. Y si algo falla al añadir una descarga, el cuadro sigue abierto y dice por qué, en vez de perderla.

## 2026-12-09 — Ventanas de progreso independientes y Pausar/Eliminar que siempre responden

### Cambiado
- Cada descarga abre su propia ventana de progreso (como un gestor de descargas clásico): se puede minimizar, mover o dejar abierta, cada descarga tiene la suya y la ventana principal sigue usable detrás. Antes era un cuadro dentro de la ventana principal que la bloqueaba entera y solo dejaba ver una descarga.
- Al terminar, la misma ventana muestra el aviso de "Descarga completada" (o se cierra, según "Al terminar").

### Corregido
- Pausar y Eliminar podían quedarse sin responder y dejar la app como colgada: esperaban a que todas las conexiones terminaran de cerrarse antes de avisar a la interfaz, y con archivos de varios GB una escritura lenta al disco las retenía. Ahora el cambio se ve al instante y la limpieza termina en segundo plano (con un tiempo máximo).
- Una descarga eliminada sale de la lista en el acto y no vuelve a aparecer.
- Reanudar justo después de pausar espera a que las conexiones viejas se cierren, así no escriben en el archivo nuevo.
- Mientras TurboGet guarda un archivo grande al terminar, la ventana muestra "Guardando el archivo..." en lugar de quedarse congelada en el 100 %.
- Extensión 1.0.4: las pestañas abiertas antes de recargar la extensión llenaban la página de errores "Extension context invalidated" al reproducir vídeos. Ahora esos mensajes se descartan sin error.
- Extensión 1.0.5: tampoco falla el envío de vídeos de WhatsApp desde una pestaña cuya extensión se recargó; avisa de que hay que recargar la página. Las copias 1.0.3 que sigan en pestañas abiertas desde antes pueden dar ese error una última vez hasta que se recarga la pestaña.

## 2026-12-06 — Extensión 1.0.3: sin peleas entre versiones

### Corregido
- Tras actualizarse sola, la copia vieja de la extensión seguía viva en las pestañas abiertas y se peleaba con la nueva por el botón: cada una borraba el de la otra y el botón subía y bajaba sin dejar descargar. Ahora una copia vieja detecta que la extensión se recargó y se apaga sola.
- La versión nueva reutilizaba los estilos que había dejado la vieja en la página, así que le faltaban las reglas nuevas (en WhatsApp el menú se abría hacia abajo, fuera de la pantalla). Ahora cada versión pone los suyos.

## 2026-12-06 — Extensión 1.0.2: botón usable en los estados de WhatsApp

### Corregido
- En los estados de WhatsApp Web, la barra de progreso y la cabecera del estado quedaban encima del botón "Descargar este vídeo" y se llevaban el clic. Ahora el botón flota por encima de toda la página, en la esquina inferior derecha del vídeo, y su menú se abre hacia arriba.

## 2026-12-06 — Extensión 1.0.1: se actualiza sola

### Corregido
- Después de instalar una versión nueva de TurboGet, Chrome seguía usando la extensión vieja hasta recargarla a mano (y las pestañas abiertas se quedaban con un botón que ya no conectaba con nada). Ahora la extensión vigila su propia versión en disco, se recarga sola cuando el instalador la cambia y vuelve a poner su código en las pestañas abiertas, quitando el botón huérfano.
- WhatsApp Web: si la extensión no consigue el vídeo con su propia petición (o le llega la página HTML en lugar del vídeo), lo lee desde dentro de la página, por el mismo camino que usa el reproductor de WhatsApp.
- Los fallos al copiar un vídeo de WhatsApp quedan apuntados en el registro de la extensión (Opciones), y también los envíos que salen bien.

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
