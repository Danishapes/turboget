import { BrowserWindow, nativeTheme } from 'electron';

export type ThemeSetting = 'light' | 'dark' | 'system';

/**
 * Light, dark or follow the system. Electron passes the choice to every page as
 * prefers-color-scheme, so the main window and every progress window switch together.
 */
export function applyTheme(theme: ThemeSetting): void {
  nativeTheme.themeSource = theme === 'dark' || theme === 'system' ? theme : 'light';
  const bg = windowBackground();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.setBackgroundColor(bg);
  }
}

/** Shown while a window loads, so it does not flash white in dark mode. */
export function windowBackground(): string {
  return nativeTheme.shouldUseDarkColors ? '#202124' : '#f0f0f0';
}
