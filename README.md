# ⚡ TurboGet

**Gestor de descargas multiconexión para Windows y Linux**: aplicación de escritorio, motor de descargas propio y extensión para Chrome, Edge y Brave.

TurboGet divide cada archivo en varias partes que se descargan en paralelo, reanuda donde se quedó si se corta la conexión, organiza las descargas en colas con horario y captura automáticamente lo que descargas desde el navegador: programas, documentos, música, comprimidos y cualquier otro archivo, y también vídeos de YouTube, Instagram, X (Twitter), TikTok, Facebook y muchos sitios más, en vídeo o MP3.

![Electron](https://img.shields.io/badge/Electron-42-47848F?logo=electron&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)
![Chrome Extension](https://img.shields.io/badge/Chrome-Manifest_V3-4285F4?logo=googlechrome&logoColor=white)
![Tests](https://img.shields.io/badge/tests-72%20pasando-brightgreen)
![Plataformas](https://img.shields.io/badge/plataformas-Windows%2010%2F11%20%7C%20Linux-0078D6)
![Licencia](https://img.shields.io/badge/licencia-MIT-blue)

![Ventana principal de TurboGet](docs/screenshots/ventana-principal.png)

---

## Contenido

1. [Capturas](#-capturas)
2. [Funcionalidades](#-funcionalidades)
3. [Tecnologías](#-tecnologías)
4. [Cómo funciona por dentro](#-cómo-funciona-por-dentro)
5. [Estructura del repositorio](#-estructura-del-repositorio)
6. [Instalación en Windows](#-instalación-en-windows)
7. [Instalación en Linux](#-instalación-en-linux)
8. [Compilar desde el código](#-compilar-desde-el-código)
9. [Pruebas automatizadas](#-pruebas-automatizadas)
10. [Uso responsable](#-uso-responsable)

---

## 📸 Capturas

| Progreso con 8 conexiones en paralelo | Playlist de YouTube en MP3 |
|---|---|
| ![Progreso por segmentos](docs/screenshots/progreso-segmentos.png) | ![Playlist en MP3](docs/screenshots/playlist-mp3.png) |
| **Colas con horario y acciones al terminar** | **Menú contextual: volver a descargar como audio** |
| ![Programador](docs/screenshots/programador.png) | ![Menú contextual](docs/screenshots/menu-contextual.png) |

| Botón sobre los vídeos (con X para ocultarlo) | Ventana de la extensión |
|---|---|
| ![Botón de descarga sobre un vídeo](docs/screenshots/boton-video.png) | ![Popup de la extensión](docs/screenshots/extension-popup.png) |

---

## ✨ Funcionalidades

### Primeros pasos
- **Tutorial de introducción** que se abre la primera vez (y en *Ayuda → Tutorial de introducción*): cómo instalar la extensión en Chrome, Edge, Brave u Opera paso a paso, con la ruta de la carpeta para copiar y un aviso en directo cuando la extensión ya está conectada; cómo hacer la primera descarga, bajar vídeos y música, y los trucos básicos.

### Motor de descargas
- **Descarga multiconexión (1 a 32 conexiones, 8 por defecto).** El archivo se reparte en segmentos que se descargan a la vez.
- **División dinámica de segmentos.** Cuando una conexión termina su parte, ayuda a la que más va a tardar en acabar (lo que le falta dividido entre su velocidad) y reparte en proporción, así ninguna conexión se queda parada y el final no espera a una conexión lenta.
- **Reconexión de conexiones atascadas o muy lentas.** Si una conexión deja de recibir datos 12 s o va cinco veces más lenta que las demás, se cierra y se abre otra.
- **Límite de conexiones por servidor** (16 por defecto), sumando todas las descargas, para que muchas conexiones no provoquen cortes ni bloqueos. Si el servidor rechaza conexiones extra (HTTP 429/503), TurboGet sigue con menos.
- **Pausar y reanudar sin perder nada**, también después de cerrar la app o reiniciar el PC (usa cabeceras HTTP `Range`).
- **Una ventana de progreso por descarga**, independiente: se puede minimizar, mover o dejar abierta, y la ventana principal sigue usable detrás. Pausar y Eliminar responden al instante aunque una conexión tarde en cerrarse.
- **Reintentos automáticos** con espera exponencial cuando se cae la conexión.
- **Escritura directa al disco** en la posición de cada segmento: no carga el archivo en memoria, aunque pese varios GB.
- **Límite de velocidad** global y por descarga.
- **Verificación MD5 / SHA-1 / SHA-256** (se pega el hash al añadir la descarga y el tipo se detecta solo), **servidores espejo** de respaldo (si el enlace principal muere a mitad, sigue desde un espejo sin perder lo descargado) y **renovación de enlaces caducados** sin perder el progreso.
- **HTTP, HTTPS y FTP**, con autenticación Basic y Digest, proxy del sistema o manual.
- **Inicios de sesión por sitio**: usuario y contraseña guardados para un sitio y sus subdominios, con la contraseña cifrada por el sistema (DPAPI / llavero) y fuera de la lista de descargas.
- **Si el archivo ya existe**, avisa y deja elegir entre guardar como «nombre (1)» o reemplazarlo.

### Vídeo y audio
- **YouTube, Instagram (reels y posts), X / Twitter, TikTok, Facebook, Threads, Reddit, Bluesky, Vimeo, Twitch, Kick, Rumble, Dailymotion, SoundCloud y más de mil sitios** a través de [yt-dlp](https://github.com/yt-dlp/yt-dlp): vídeo en la mejor calidad, 1080p, 720p, 480p, 360p o **solo audio en MP3**.
- **Playlists**: muestra la lista de vídeos para marcar cuáles bajar y los guarda en una carpeta con el nombre de la lista.
- **Volver a descargar en otro formato** desde el menú contextual (por ejemplo, un vídeo ya bajado como MP3).
- **Streams HLS (`.m3u8`) y MPEG-DASH (`.mpd`)**: descarga los fragmentos en paralelo y los une sin recomprimir con FFmpeg.
- **Actualización automática de yt-dlp** una vez al día, porque los sitios de vídeo cambian cada pocas semanas.

### Organización y automatización
- **Categorías automáticas** por tipo de archivo (Comprimidos, Documentos, Música, Programas, Vídeo), cada una en su carpeta, y **categorías propias** con sus extensiones y su carpeta.
- **Buscador** (Ctrl+F) por nombre, dirección o descripción.
- **Arrastrar y soltar** enlaces, texto con direcciones o listas sobre la ventana.
- **Exportar e importar la lista** en `.json` (con nombres, carpetas, hash y espejos), `.txt` o `.ef2` (el formato de otros gestores de descargas).
- **Colas** con descargas simultáneas configurables.
- **Programador** por horas y días de la semana (también horarios que cruzan la medianoche, como 23:00 a 07:00).
- **Al terminar una cola**: apagar, suspender o hibernar el equipo, o ejecutar un comando (por ejemplo, un antivirus).
- **Descargas por lote** con patrones: `archivo[001-100].jpg`, `[a-z]`, rangos inversos.
- **Site Grabber**: recorre una web hasta 4 niveles de profundidad y lista los archivos que encuentra, filtrados por tipo.
- **Antivirus o comando tras cada descarga** (`%FILE%`, `%DIR%`, `%NAME%`), con acceso directo a Microsoft Defender o ClamAV; si el comando falla, avisa.
- **Sonido** al terminar o fallar una descarga y **tema oscuro** (claro, oscuro o según el sistema).
- **Detección de enlaces copiados** al portapapeles, icono en la bandeja del sistema (con la velocidad actual) e inicio con el sistema.
- **Progreso en la barra de tareas** y el equipo **no se suspende** mientras hay descargas en curso.

### Integración con el navegador
- **Captura automática** de las descargas de Chrome, Edge, Brave y Opera según la extensión del archivo (configurable).
- **Botón "Descargar este vídeo"** sobre los reproductores, con selector de calidad y una X para ocultarlo. Solo aparece con el vídeo en pausa, para no tapar los controles del reproductor mientras se ve. En feeds y visores de reels (Instagram, X, TikTok...) aparece sobre el vídeo que estás viendo y lo sigue al hacer scroll. En **WhatsApp Web** descarga estados y vídeos de chat.
- **Abre TurboGet solo** si estaba cerrado cuando capturas una descarga.
- **Alt + clic** en un enlace lo deja al navegador, y un **tamaño mínimo** configurable deja los archivos pequeños en el navegador.
- **Registro de capturas** en las opciones de la extensión, para ver qué pasó con cada descarga.

---

## 🛠 Tecnologías

| Área | Tecnología | Para qué se usa |
|---|---|---|
| Lenguaje | **TypeScript** (modo estricto) | Todo el proyecto: motor, app, extensión y host nativo |
| Escritorio | **Electron 42** | Ventana nativa, bandeja del sistema, notificaciones, acceso a disco |
| Interfaz | **React 18** + **Vite 5** + **lucide-react** | Interfaz de la app de escritorio |
| Motor | **Node.js** (`http`, `https`, `net`, `fs`, `crypto`) | Descargas segmentadas, FTP, proxy, escritura en disco, hashes. Sin librerías externas |
| Extensión | **Chrome Extension Manifest V3** | Service worker, `downloads`, `webRequest`, `nativeMessaging`, content scripts |
| Comunicación | **Native Messaging**, **Named Pipes / Unix sockets**, **HTTP local** | Paso de descargas del navegador a la app |
| Vídeo | **yt-dlp** + **FFmpeg** | Sitios de vídeo, playlists, conversión a MP3, unión de streams |
| Empaquetado | **esbuild**, **Inno Setup** (Windows), instalador `.run` autoextraíble (Linux) | Compilación e instaladores |
| Pruebas | **Test runner nativo de Node** (`node:test`) | 72 pruebas de unidad e integración con un servidor HTTP simulado |
| Organización | **npm workspaces** (monorepo) | Cinco paquetes que comparten tipos y utilidades |

---

## 🧠 Cómo funciona por dentro

### Arquitectura general

```mermaid
graph LR
    subgraph Navegador
      EXT[Extensión MV3<br/>service worker + content script]
    end
    subgraph "App de escritorio (Electron)"
      UI[Interfaz React] -- IPC seguro<br/>contextBridge --> MAIN[Proceso principal]
      MAIN --> ENG[Motor de descargas]
      IPCS[Servidor IPC<br/>pipe + HTTP local] --> MAIN
    end
    EXT -- "1. HTTP local 127.0.0.1<br/>(token + validación de origen)" --> IPCS
    EXT -- "2. Native Messaging" --> HOST[Host nativo]
    HOST -- Named Pipe / Unix socket --> IPCS
    HOST -. "app cerrada:<br/>cola en disco + abre la app" .-> MAIN
    ENG --> HTTP[HTTP/HTTPS/FTP<br/>segmentado]
    ENG --> YTDLP[yt-dlp + FFmpeg]
    ENG --> DISK[(Disco:<br/>escritura por offset)]
```

El proyecto es un **monorepo con cinco paquetes**:

- **`packages/engine`**: el motor. No sabe nada de Electron, así que se prueba con Node directamente.
- **`packages/shared`**: tipos y utilidades comunes (categorías, nombres de archivo seguros).
- **`packages/native-host`**: el programa que el navegador lanza para hablar con la app.
- **`apps/desktop`**: la app de Electron (proceso principal + interfaz React).
- **`apps/extension`**: la extensión del navegador.

### Recorrido de una descarga

1. **Sondeo.** El motor pide la cabecera del archivo para saber su tamaño, su nombre real (`Content-Disposition`) y si el servidor acepta `Range`. Si no lo acepta, descarga con una sola conexión.
2. **Reparto.** Divide el archivo en N segmentos iguales (`segmenter.ts`) y abre una conexión por segmento. Las conexiones reutilizan la sesión TLS gracias a *keep-alive*.
3. **Escritura.** Reserva el espacio en disco y cada conexión escribe directamente en la posición (offset) de su segmento (`disk-writer.ts`). Nunca se junta el archivo en memoria.
4. **Reparto dinámico.** Cuando una conexión acaba, el segmentador busca el segmento que más va a tardar (bytes pendientes entre su velocidad, suavizada en ~1 s) y, si quedan al menos 1 MB, lo parte en proporción a las velocidades: si la conexión dueña es lenta, la libre se queda con casi todo. Un vigilante (`connection-watchdog.ts`) reabre las conexiones atascadas o muy lentas, y un limitador compartido (`host-limiter.ts`) reparte las plazas de cada servidor entre todas las descargas. Todo esto vive en `segment-workers.ts`.
5. **Persistencia.** El estado de cada segmento se guarda en un archivo `.meta` junto al temporal, y la lista de descargas en un JSON con copia de seguridad y escritura atómica (`store.ts`). Por eso se puede reanudar tras cerrar la app.
6. **Errores.** Los fallos de red se reintentan con espera exponencial (1 s, 2 s, 4 s… hasta 15 s); los errores definitivos (404, 403) no se reintentan. Si hay espejos, se cambia al siguiente.
7. **Final.** Se mueve el archivo a su carpeta, se comprueba el hash si se pidió y se avisa a la interfaz.

### Del navegador a la app

La extensión escucha `chrome.downloads.onDeterminingFilename`. Ese evento llega cuando el servidor ya respondió, así que el nombre y el tipo de archivo son los reales. Si la extensión del archivo está en la lista, se lo pasa a TurboGet **antes** de cancelar la descarga del navegador: si TurboGet no responde, el navegador sigue descargando y no se pierde nada. Hay tres caminos:

1. **HTTP local** en `127.0.0.1`, con token y validación de `Origin` contra CSRF y de `Host` contra DNS rebinding. Windows reserva bloques de puertos al azar en cada arranque (Hyper-V, WSL), así que la app prueba varios puertos y la extensión los busca en el mismo orden.
2. **Native Messaging**: el navegador lanza el host nativo, que habla con la app por un *named pipe* (Windows) o un *socket Unix* (Linux). Los mensajes van con el formato de Chrome: 4 bytes de longitud + JSON.
3. **App cerrada**: el host guarda la descarga en una carpeta de pendientes y abre TurboGet, que la recoge al arrancar.

### Vídeos

Las URLs de sitios de vídeo van a **yt-dlp**. En redes sociales el vídeo llega al navegador en trozos (MSE), así que la extensión no manda lo que captura de la red: manda el enlace del post o reel (`instagram.com/reel/...`, `x.com/.../status/...`), junto con las cookies de la sesión para los que piden estar conectado (Instagram no deja bajar nada sin sesión). En un feed, sube por el HTML desde el vídeo hasta encontrar el enlace de su post; si en ese punto hay varios posts, se queda con el enlace más cercano al vídeo en pantalla. TurboGet elige el formato (prefiere H.264 + AAC en MP4, lo que reproduce cualquier equipo), le pasa FFmpeg para unir vídeo y audio o convertir a MP3, y lee el progreso de su salida. Para playlists usa `--flat-playlist`, que lista los vídeos en segundos sin descargar nada. Si una descarga falla usando las cookies del navegador, la reintenta sin ellas, y si yt-dlp solo deja una de las partes (`.f251.webm`), lo marca como error en lugar de darlo por bueno.

WhatsApp Web es un caso aparte: cifra sus vídeos de punta a punta y solo la pestaña los descifra, sirviéndolos desde su service worker en una dirección (`/stream/video?key=...`) que fuera de la página no existe. Por eso la extensión lee el vídeo dentro de la página (pidiendo el resto por rangos si el service worker contesta a trozos), lo pasa en bloques de 3 MB a su parte de fondo y lo sube al puente local (`POST /api/stage`). El puente lo guarda en un archivo temporal y lo sirve en `127.0.0.1/api/staged/<id aleatorio>` con soporte de rangos, y TurboGet lo descarga desde ahí como un archivo HTTP más. Los archivos preparados se borran a la hora o al cerrar la app.

---

## 📂 Estructura del repositorio

```text
turboget/
├── apps/
│   ├── desktop/                 App de escritorio
│   │   ├── src/main/            Proceso principal de Electron + servidor IPC
│   │   ├── src/preload/         Puente seguro entre la interfaz y el proceso principal
│   │   └── src/renderer/        Interfaz en React (ventanas, tabla, diálogos)
│   └── extension/               Extensión Manifest V3
│       ├── src/background/      Interceptor de descargas, cliente de la app, detector de vídeos
│       ├── src/content/         Botón flotante sobre los reproductores
│       └── src/popup/ options/  Ventana de la extensión y página de opciones
├── packages/
│   ├── engine/                  Motor: segmentador, HTTP/FTP, disco, colas, programador, yt-dlp
│   │   └── test/                52 pruebas + servidor HTTP simulado
│   ├── native-host/             Host de Native Messaging y puente HTTP local (+ 7 pruebas)
│   └── shared/                  Tipos, categorías y utilidades comunes
├── scripts/                     Empaquetado portable, instalador de Windows (Inno Setup) y de Linux
└── docs/screenshots/            Capturas de este README
```

---

## 🪟 Instalación en Windows

**Requisitos:** Windows 10 u 11 de 64 bits.

1. Descarga el `TurboGet_Installer_vX.Y.Z.exe` más reciente desde la página de [**Releases**](https://github.com/Danishapes/turboget/releases) y ejecútalo. Se instala solo para tu usuario, sin permisos de administrador. Trae yt-dlp y FFmpeg incluidos.
2. Abre TurboGet y pulsa **Navegador** en la barra de herramientas.
3. Pulsa **Registrar host**: así el navegador puede hablar con la app.
4. Instala la extensión:
   1. Entra en `chrome://extensions` (o `edge://extensions`, `brave://extensions`).
   2. Activa el **Modo de desarrollador**, arriba a la derecha.
   3. Pulsa **Cargar descomprimida** y elige la carpeta `extension` dentro de la carpeta de instalación de TurboGet (el diálogo **Navegador** tiene un botón que la abre).
5. Listo. Las descargas del navegador pasarán por TurboGet y verás el botón de descarga sobre los vídeos.

### Actualizaciones automáticas

Desde la versión 1.1.0, TurboGet se actualiza solo. Cada pocas horas mira si hay una versión nueva en [Releases](https://github.com/Danishapes/turboget/releases), la descarga en segundo plano y comprueba su SHA-256 antes de usarla. Luego la instala en la misma carpeta sin preguntar nada y se vuelve a abrir. Nunca corta una descarga: espera a que no haya ninguna en curso y a que la ventana principal esté minimizada o en la bandeja, o la instala al cerrar TurboGet. La extensión del navegador se recarga sola con la versión nueva.

También se puede buscar a mano en **Ayuda → Buscar actualizaciones de TurboGet**. Si tienes una versión anterior a la 1.1.0, instala la nueva encima una vez: conserva tus descargas y ajustes, y a partir de ahí las siguientes llegan solas.

---

## 🐧 Instalación en Linux

**Requisitos:** Linux de 64 bits (probado en Ubuntu 24.04), con `tar`, `xz-utils` y `gawk`.

El instalador de Linux es un archivo `.run` autoextraíble que se genera desde el código:

```bash
git clone https://github.com/Danishapes/turboget.git
cd turboget
npm ci
npm run build:installer:linux        # descarga Electron, yt-dlp y FFmpeg y verifica sus SHA-256
./release/installer/TurboGet_Installer_v1.0.0_linux_x64.run
```

El instalador:

- Instala TurboGet **solo para tu usuario**, sin `sudo`, en `~/.local/share/turboget`.
- Crea la entrada del menú de aplicaciones, el acceso directo y el comando `turboget`.
- **Registra el host nativo** en Chrome, Chromium, Brave, Edge, Vivaldi y Opera.
- Si lo ejecutas otra vez, actualiza la instalación existente.

Después carga la extensión en el navegador igual que en Windows, eligiendo la carpeta `~/.local/share/turboget/extension`.

Para desinstalar: `~/.local/share/turboget/uninstall.sh` (añade `--purge` para borrar también los ajustes).

---

## 🧑‍💻 Compilar desde el código

**Requisitos:** Node.js 20 o superior y npm.

```bash
npm ci                    # instala las dependencias de todos los paquetes
npm run build             # compila motor, host nativo, app y extensión
npm test                  # ejecuta las 72 pruebas
npm --workspace=apps/desktop start   # abre la app de escritorio
```

Para el instalador de Windows (`npm run build:installer`), copia antes `yt-dlp.exe` y `ffmpeg.exe` en una carpeta `tools/` en la raíz. No están en el repositorio porque FFmpeg pasa del límite de 100 MB de GitHub.

### Publicar una versión (llega sola a todos)

```bash
# 1. sube "version" en apps/desktop/package.json (p. ej. 1.1.0 -> 1.2.0) y haz commit
npm run build:installer               # TurboGet_Installer_v1.2.0.exe + su .sha256
# 2. en Linux: npm run build:installer:linux, y copia TurboGet_v1.2.0_Linux.zip a release/installer
npm run publish:release -- --dry-run  # muestra qué se publicaría (--sin-linux: solo Windows)
npm run publish:release               # crea la release en GitHub con las notas del CHANGELOG
```

La versión solo sale de un sitio (`apps/desktop/package.json`): el ejecutable, el instalador y el actualizador la leen de ahí. La release se crea como borrador y se hace pública cuando el instalador y su `.sha256` ya están subidos, así nadie recibe una versión a medias.

---

## 🧪 Pruebas automatizadas

72 pruebas con el test runner nativo de Node, contra un **servidor HTTP simulado** que puede cortar conexiones, redirigir, pedir autenticación o no aceptar `Range`.

| Archivo | Pruebas | Qué comprueba |
|---|---|---|
| `engine.test.ts` | 12 | Segmentación dinámica, integridad SHA-256 con 8 conexiones, pausa y reanudación, reintentos, servidores sin `Range`, redirecciones, autenticación Basic, nombres duplicados, límite de velocidad, renovación de enlaces caducados |
| `queue-scheduler.test.ts` | 6 | Colas por defecto y personalizadas, horarios que cruzan la medianoche, reglas de velocidad, comandos tras descargar y acciones al terminar la cola |
| `streaming.test.ts` | 6 | Detección de DRM (Widevine, FairPlay), parseo de HLS y DASH, descarga concurrente de fragmentos, detección de sitios de vídeo y de yt-dlp |
| `network.test.ts` | 5 | FTP con login e integridad, contraseña FTP incorrecta, autenticación Digest con varias conexiones, proxy HTTP con credenciales |
| `grabber-batch.test.ts` | 3 | Patrones de lote, rastreo de webs, cambio a servidores espejo |
| `robustness.test.ts` | 3 | Conexiones cortadas sin corromper el archivo, reanudación tras reiniciar la app, error 404 sin reintentos infinitos |
| `stop-responsiveness.test.ts` | 3 | Pausar responde al instante aunque una escritura al disco se atasque, una descarga eliminada no vuelve a la lista, reanudar justo tras pausar deja el archivo intacto |
| `smart-connections.test.ts` | 6 | Una conexión libre ayuda a la que acabará última y se lleva casi todo el trozo de una lenta, el vigilante detecta conexiones atascadas y lentas, el límite por servidor nunca se supera con 8 conexiones, una conexión colgada se reabre sin esperar el timeout, y un servidor que responde 429 se atiende con menos conexiones |
| `mirrors-duplicates.test.ts` | 4 | Un enlace que da 404 a mitad sigue desde un espejo sin repetir lo descargado, sin espejos el 404 sigue siendo error, un archivo existente se guarda como «nombre (1)» o se reemplaza, y el inicio de sesión guardado del sitio se usa sin quedar escrito en la descarga |
| `fs-utils.test.ts` | 2 | Elegir la raíz de una unidad (p. ej. `E:`) como destino no falla; se crean todas las carpetas que faltan |
| `lists-and-logins.test.ts` | 8 | Listas en texto, `.ef2` y `.json` (ida y vuelta con nombre, carpeta, hash y espejos), inicios de sesión que valen para subdominios pero nunca para otro sitio, y categorías propias con su carpeta |
| `update-core.test.ts` | 5 | Comparación de versiones, elección del instalador de la release, descarga verificada por SHA-256 y descarte de una descarga manipulada |
| `media-compat.test.ts` | 2 | Conversión del audio Opus a AAC para que los reproductores de Windows tengan sonido |
| `native-host.test.ts` | 4 | Protocolo de 4 bytes de Native Messaging, token y validación de origen del puente HTTP, y aviso de que la extensión está conectada (solo con origen de extensión) |
| `e2e-pipe.test.ts` | 2 | Paso de descargas por el named pipe hasta el motor, de punta a punta |

Las pruebas usan su propio canal y carpeta temporal, así que se pueden ejecutar con TurboGet abierto sin tocarlo.

---

## ⚖️ Uso responsable

- TurboGet **no evita protecciones DRM**: detecta Widevine, PlayReady y FairPlay en los streams y se niega a descargarlos.
- Descarga solo contenido que tengas derecho a descargar y respeta los términos de cada sitio.
- La interfaz se inspira en los gestores de descargas clásicos de escritorio, pero TurboGet es un proyecto independiente, sin relación con ningún producto comercial.

---

## 👤 Autor

Desarrollado por **[Danishapes](https://github.com/Danishapes)**.

Licencia [MIT](LICENSE).
