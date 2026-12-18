import { sendToExtension } from './messaging.ts';

/**
 * Holding Alt while clicking a link lets the browser download it itself (TurboGet does not take it),
 * the usual way to skip a download manager once. The background skips the next capture only.
 */
export function initAltBypass(): void {
  const onClick = (e: MouseEvent) => {
    if (!e.altKey || (e.button !== 0 && e.button !== 1)) return;
    const link = (e.target as Element | null)?.closest?.('a[href]');
    if (!link) return;
    sendToExtension({ type: 'skip_next_capture' });
  };
  // Capture phase: pages that stop the click from bubbling still let us see it.
  document.addEventListener('click', onClick, true);
  document.addEventListener('auxclick', onClick, true);
}
