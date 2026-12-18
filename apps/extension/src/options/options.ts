document.addEventListener('DOMContentLoaded', () => {
  const extensionsInput = document.getElementById('extensionsInput') as HTMLTextAreaElement;
  const excludedInput = document.getElementById('excludedInput') as HTMLTextAreaElement;
  const minSizeInput = document.getElementById('minSizeInput') as HTMLInputElement | null;
  const saveBtn = document.getElementById('saveBtn');
  const statusMsg = document.getElementById('statusMsg');

  // Keep in sync with DownloadInterceptor.interceptedExtensions
  const defaultExtensions = [
    'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'iso', 'img', 'dmg', 'cab',
    'exe', 'msi', 'msix', 'appx', 'apk', 'xapk', 'deb', 'rpm', 'appimage', 'jar',
    'mp4', 'mkv', 'avi', 'mov', 'webm', 'flv', 'wmv', 'm4v', 'mpg', 'mpeg', '3gp', 'ts',
    'mp3', 'flac', 'wav', 'aac', 'm4a', 'ogg', 'opus', 'wma',
    'pdf', 'epub', 'mobi', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
    'bin',
  ];

  // Diagnostic log written by the background worker (see background/log.ts)
  const logView = document.getElementById('logView') as HTMLTextAreaElement | null;
  const renderLog = () =>
    chrome.storage.local.get('turboget_log', (res) => {
      const lines: string[] = Array.isArray(res.turboget_log) ? res.turboget_log : [];
      if (logView) {
        logView.value = lines.length ? lines.join('\n') : '(vacío)';
        logView.scrollTop = logView.scrollHeight;
      }
    });
  renderLog();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.turboget_log) renderLog();
  });
  document.getElementById('copyLogBtn')?.addEventListener('click', () => {
    if (logView) void navigator.clipboard.writeText(logView.value);
  });
  document.getElementById('clearLogBtn')?.addEventListener('click', () => {
    chrome.storage.local.set({ turboget_log: [] });
  });

  // Restore saved options
  chrome.storage.sync.get(['turboget_extensions', 'turboget_excluded', 'turboget_min_size_kb'], (res) => {
    if (minSizeInput) minSizeInput.value = String(Number(res.turboget_min_size_kb) || 0);
    if (res.turboget_extensions) {
      extensionsInput.value = res.turboget_extensions.join(', ');
    } else {
      extensionsInput.value = defaultExtensions.join(', ');
    }

    if (res.turboget_excluded) {
      excludedInput.value = res.turboget_excluded.join(', ');
    }
  });

  // Save options
  saveBtn?.addEventListener('click', () => {
    const rawExts = extensionsInput.value
      .split(/[\s,]+/)
      .map((s) => s.trim().replace(/^\./, '').toLowerCase())
      .filter(Boolean);

    const rawExcluded = excludedInput.value
      .split(/[\s,]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    chrome.storage.sync.set(
      {
        turboget_extensions: rawExts,
        turboget_excluded: rawExcluded,
        turboget_min_size_kb: Math.max(0, Math.floor(Number(minSizeInput?.value.trim() || 0) || 0)),
      },
      () => {
        if (statusMsg) {
          statusMsg.style.display = 'block';
          setTimeout(() => {
            statusMsg.style.display = 'none';
          }, 3000);
        }
      }
    );
  });
});
