import React from 'react';
import { Plus, Play, Square, Settings, Clock, Search, MousePointerClick, Film, Zap, Hand } from 'lucide-react';

/** Static pages of the beginner's tutorial (the extension page is ExtensionStep). */

export const WelcomeStep: React.FC = () => (
  <>
    <div className="tut-hero">
      <Zap size={34} color="#e0a526" />
      <div>
        <strong>Bienvenido a TurboGet</strong>
        <p>Un gestor de descargas: baja tus archivos más rápido y sin miedo a que se corten.</p>
      </div>
    </div>
    <ul className="tut-list">
      <li><b>Más rápido:</b> divide cada archivo en varias partes y las descarga a la vez.</li>
      <li><b>Sin perder nada:</b> puedes pausar y seguir otro día, aunque apagues el PC o se vaya Internet.</li>
      <li><b>Vídeos y música:</b> de YouTube, Instagram, TikTok, X y muchos sitios más, también en MP3.</li>
      <li><b>Ordenado:</b> cada tipo de archivo va a su carpeta (Vídeo, Música, Programas...).</li>
    </ul>
    <p>En unos pocos pasos te enseñamos a dejarlo listo. Puedes saltarte el tutorial y volver a verlo cuando quieras en <b>Ayuda → Tutorial de introducción</b>.</p>
  </>
);

export const FirstDownloadStep: React.FC = () => (
  <>
    <p style={{ marginBottom: 8 }}>Hay tres formas de descargar algo. Usa la que te resulte más cómoda:</p>
    <div className="tut-card">
      <MousePointerClick size={20} color="#1f78d1" />
      <div>
        <b>Desde el navegador (con la extensión).</b> Pulsa un enlace de descarga como siempre. TurboGet lo atrapa y
        te muestra una ventana con el nombre, el tamaño y la carpeta: pulsa <b>Iniciar descarga</b>.
      </div>
    </div>
    <div className="tut-card">
      <Plus size={20} color="#1f9d3a" strokeWidth={3} />
      <div>
        <b>Pegando el enlace.</b> Copia la dirección del archivo, pulsa <b>Añadir URL</b> (o Ctrl+N), pégala y pulsa Aceptar.
        Si copias un enlace de descarga, TurboGet suele darse cuenta solo y te lo propone.
      </div>
    </div>
    <div className="tut-card">
      <Hand size={20} color="#7a4fb5" />
      <div>
        <b>Arrastrando.</b> Arrastra un enlace desde el navegador (o un archivo .txt con varios enlaces) y suéltalo en esta ventana.
      </div>
    </div>
    <p className="hint">
      Cada descarga abre su propia ventanita de progreso; puedes minimizarla o cerrarla y la descarga sigue en la lista.
    </p>
  </>
);

export const VideoStep: React.FC = () => (
  <>
    <div className="tut-card">
      <Film size={20} color="#c0392b" />
      <div>
        <b>Botón sobre los vídeos.</b> Con la extensión instalada, al poner el ratón sobre un vídeo aparece el botón
        <b> Descargar</b>. Elige la calidad (1080p, 720p...) o <b>Solo audio (MP3)</b>.
      </div>
    </div>
    <div className="tut-card">
      <Plus size={20} color="#1f9d3a" strokeWidth={3} />
      <div>
        <b>Pegando el enlace del vídeo.</b> Copia el enlace de YouTube, Instagram, TikTok... y pégalo en <b>Añadir URL</b>.
        Si es una lista de reproducción, puedes marcar qué vídeos quieres.
      </div>
    </div>
    <p className="hint">
      También puedes pulsar el icono de TurboGet en el navegador para ver los vídeos que hay en la página.
      Descarga solo contenido que tengas derecho a guardar.
    </p>
  </>
);

export const TipsStep: React.FC = () => (
  <>
    <ul className="tut-list tut-tips">
      <li><Play size={14} color="#1f9d3a" /> <b>Reanudar</b> y <Square size={13} color="#d03a2c" /> <b>Detener</b>: selecciona una descarga en la lista y usa los botones de arriba.</li>
      <li><Search size={14} /> <b>Buscar:</b> Ctrl+F para encontrar una descarga por su nombre.</li>
      <li><Settings size={14} color="#4a6b8f" /> <b>Opciones:</b> cambia la carpeta de descargas, el número de conexiones (8 a 16 va bien) o activa el tema oscuro.</li>
      <li><Clock size={14} color="#4a6b8f" /> <b>Programador:</b> deja descargas para la noche y que el PC se apague al terminar.</li>
      <li><b>Alt + clic</b> en un enlace del navegador: esa descarga la hace el navegador, no TurboGet.</li>
      <li>Al cerrar la ventana, TurboGet sigue en la <b>bandeja</b> (junto al reloj) para seguir descargando.</li>
    </ul>
    <div className="tut-status ok">¡Ya está! Ya sabes todo lo necesario para empezar.</div>
  </>
);
