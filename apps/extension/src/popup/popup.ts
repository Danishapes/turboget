document.addEventListener('DOMContentLoaded', async () => {
  const statusBadge = document.getElementById('statusBadge');
  const statusDot = document.getElementById('statusDot');
  const statusText = document.getElementById('statusText');
  const retryBtn = document.getElementById('retryBtn');
  const interceptToggle = document.getElementById('interceptToggle') as HTMLInputElement;
  const optionsLink = document.getElementById('optionsLink');
  const openAppBtn = document.getElementById('openAppBtn');

  const videoDetectBox = document.getElementById('videoDetectBox');
  const emptyMediaState = document.getElementById('emptyMediaState');
  const videoTitle = document.getElementById('videoTitle');
  const videoSourceTag = document.getElementById('videoSourceTag');
  const qualitiesList = document.getElementById('qualitiesList');

  const YOUTUBE_QUALITIES = [
    { id: '1080p', label: '1080p Full HD (MP4)', badge: '1080p', badgeClass: 'q-fhd', ext: 'mp4', isAudio: false },
    { id: '720p', label: '720p HD (MP4)', badge: '720p', badgeClass: 'q-hd', ext: 'mp4', isAudio: false },
    { id: '480p', label: '480p Estándar (MP4)', badge: '480p', badgeClass: 'q-sd', ext: 'mp4', isAudio: false },
    { id: '360p', label: '360p Básico (MP4)', badge: '360p', badgeClass: 'q-sd', ext: 'mp4', isAudio: false },
    { id: 'audio', label: 'Solo Audio • MP3', badge: 'MP3', badgeClass: 'q-audio', ext: 'mp3', isAudio: true },
  ];

  // 1. Connection Status Checking
  function checkStatus(): void {
    if (statusText) statusText.textContent = 'Conectando...';
    chrome.runtime.sendMessage({ type: 'get_status' }, (response) => {
      if (chrome.runtime.lastError || !response) {
        setDisconnectedState();
        return;
      }

      if (response.isConnected) {
        statusBadge?.classList.remove('disconnected');
        statusBadge?.classList.add('connected');
        statusDot?.classList.remove('disconnected');
        statusDot?.classList.add('connected');
        if (retryBtn) retryBtn.style.display = 'none';

        const channelLabel = response.channel === 'native' ? 'Conectado (Nativo)' : 'Conectado (WS)';
        if (statusText) statusText.textContent = channelLabel;
      } else {
        setDisconnectedState();
      }

      if (interceptToggle && response.isEnabled !== undefined) {
        interceptToggle.checked = response.isEnabled;
      }
    });
  }

  function setDisconnectedState(): void {
    statusBadge?.classList.remove('connected');
    statusBadge?.classList.add('disconnected');
    statusDot?.classList.remove('connected');
    statusDot?.classList.add('disconnected');
    if (statusText) statusText.textContent = 'App Desconectada';
    if (retryBtn) retryBtn.style.display = 'inline';
  }

  retryBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    checkStatus();
  });

  checkStatus();

  // 2. Interception toggle
  interceptToggle?.addEventListener('change', () => {
    chrome.runtime.sendMessage({
      type: 'toggle_interception',
      enabled: interceptToggle.checked,
    });
  });

  // 3. Render Sniffed Media or Presets
  function displayMediaInterface(
    rawTitle: string,
    sourceName: string,
    sniffedItems: Array<{ url: string; filename: string; sizeFormatted?: string; isStream?: boolean }>,
    isYouTube: boolean,
    pageUrl: string
  ): void {
    if (videoTitle) videoTitle.textContent = rawTitle;
    if (videoSourceTag) videoSourceTag.textContent = sourceName;
    if (emptyMediaState) emptyMediaState.style.display = 'none';
    if (videoDetectBox) videoDetectBox.style.display = 'block';

    if (!qualitiesList) return;
    qualitiesList.innerHTML = '';

    // Only drop characters Windows forbids in file names; keep accents, ñ, emoji...
    const safeTitle =
      rawTitle
        .replace(/^\(\d+\+?\)\s*/, '') // "(66) " unread counter from the tab title
        .replace(/\s*-\s*YouTube\s*$/i, '')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
        .replace(/\s+/g, ' ')
        .trim() || 'video';

    // If on YouTube: show quality presets
    if (isYouTube) {
      YOUTUBE_QUALITIES.forEach((q) => {
        addDownloadRow({
          label: q.label,
          badge: q.badge,
          badgeClass: q.badgeClass,
          url: pageUrl,
          filename: `${safeTitle} [${q.badge}].${q.ext}`,
          format: q.id,
          category: q.isAudio ? 'music' : 'video',
          referrer: pageUrl,
        });
      });
      return;
    }

    // If we have sniffed video/streaming requests (embedded players)
    if (sniffedItems.length > 0) {
      sniffedItems.forEach((item, index) => {
        const isM3u8 = item.url.includes('.m3u8') || item.url.includes('/m3u8') || Boolean(item.isStream);
        const badge = isM3u8 ? 'HLS' : 'MP4';
        const badgeClass = isM3u8 ? 'q-hd' : 'q-fhd';
        const label = `${item.sizeFormatted || 'Flujo de Video'} (Opción ${index + 1})`;
        const filename = `${safeTitle} [Episodio].${isM3u8 ? 'mp4' : 'mp4'}`;

        addDownloadRow({
          label,
          badge,
          badgeClass,
          url: item.url,
          filename,
          format: isM3u8 ? 'm3u8' : 'mp4',
          category: 'video',
          referrer: pageUrl,
        });
      });

      // Also add Audio-only option
      addDownloadRow({
        label: 'Extraer Solo Audio • MP3',
        badge: 'MP3',
        badgeClass: 'q-audio',
        url: sniffedItems[0].url,
        filename: `${safeTitle} [Audio].mp3`,
        format: 'audio',
        category: 'music',
        referrer: pageUrl,
      });
      return;
    }

    // Generic HTML5 video fallback
    YOUTUBE_QUALITIES.forEach((q) => {
      addDownloadRow({
        label: q.label,
        badge: q.badge,
        badgeClass: q.badgeClass,
        url: pageUrl,
        filename: `${safeTitle} [${q.badge}].${q.ext}`,
        format: q.id,
        category: q.isAudio ? 'music' : 'video',
        referrer: pageUrl,
      });
    });
  }

  function addDownloadRow(opt: {
    label: string;
    badge: string;
    badgeClass: string;
    url: string;
    filename: string;
    format: string;
    category: string;
    referrer: string;
  }): void {
    if (!qualitiesList) return;

    const row = document.createElement('div');
    row.className = 'quality-row';

    const info = document.createElement('div');
    info.className = 'quality-info';
    info.innerHTML = `
      <span class="q-badge ${opt.badgeClass}">${opt.badge}</span>
      <span class="q-label">${opt.label}</span>
    `;

    const btn = document.createElement('button');
    btn.className = 'btn-dl-quality';
    btn.innerHTML = `
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
        <polyline points="7 10 12 15 17 10"></polyline>
        <line x1="12" y1="15" x2="12" y2="3"></line>
      </svg>
      <span>Descargar</span>
    `;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      btn.classList.add('sent');
      btn.innerHTML = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
        <span>¡Enviado!</span>
      `;

      chrome.runtime.sendMessage({
        type: 'add_download_from_content',
        payload: {
          url: opt.url,
          filename: opt.filename,
          referrer: opt.referrer,
          format: opt.format,
          category: opt.category,
        },
      }, () => {
        setTimeout(() => {
          btn.classList.remove('sent');
          btn.innerHTML = `
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
            <span>Descargar</span>
          `;
        }, 3000);
      });
    });

    row.appendChild(info);
    row.appendChild(btn);
    qualitiesList.appendChild(row);
  }

  // 4. Scan active tab for media (WebRequest Sniffer + Content Script)
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url && tab.id) {
      const isYouTube = tab.url.includes('youtube.com/watch') || tab.url.includes('youtu.be/') || tab.url.includes('youtube.com/shorts/');
      const pageTitle = (tab.title || 'Video').replace('- YouTube', '').trim();

      // First check sniffed media from background webRequest
      chrome.runtime.sendMessage({ type: 'get_sniffed_media', tabId: tab.id }, (sniffRes) => {
        const sniffedList = (sniffRes && sniffRes.media) ? sniffRes.media : [];

        if (sniffedList.length > 0) {
          displayMediaInterface(pageTitle, 'Streaming Detectado', sniffedList, false, tab.url!);
          return;
        }

        if (isYouTube) {
          displayMediaInterface(pageTitle, 'YouTube HD', [], true, tab.url!);
          return;
        }

        // Also query tab content scripts
        chrome.tabs.sendMessage(tab.id!, { type: 'get_page_media' }, (res) => {
          if (!chrome.runtime.lastError && res && res.url) {
            displayMediaInterface(res.title || pageTitle, res.isYouTube ? 'YouTube HD' : 'Video Web', [], res.isYouTube, res.url);
          } else {
            if (emptyMediaState) {
              emptyMediaState.innerHTML = `
                <div style="margin-bottom: 6px;">Buscando flujo de video...</div>
                <div style="font-size: 11px; color: #64748b;">Inicia la reproducción del video para capturar el enlace.</div>
              `;
            }
          }
        });
      });
    } else {
      if (emptyMediaState) emptyMediaState.textContent = 'Pestaña no disponible.';
    }
  } catch {
    if (emptyMediaState) emptyMediaState.textContent = 'Listo para capturar.';
  }

  // 5. Open Options
  optionsLink?.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  // 6. Open Desktop App button
  openAppBtn?.addEventListener('click', () => {
    checkStatus();
    // The background worker knows which channel/port reaches the app.
    chrome.runtime.sendMessage({ type: 'get_status' }, (res) => {
      if (res?.isConnected && res.channel === 'websocket') {
        alert('¡TurboGet Desktop ya está en ejecución y listo en segundo plano!');
      } else if (res?.isConnected) {
        alert('TurboGet está instalado: se abrirá solo cuando captures una descarga. También puedes abrirlo desde el menú Inicio.');
      } else {
        alert('Abre TurboGet desde el menú Inicio o acceso directo del escritorio.');
      }
    });
  });
});
