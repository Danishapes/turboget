import { contextBridge, ipcRenderer } from 'electron';
import type { DownloadItem, AddDownloadRequest, DownloadStatus, DownloadQueue } from '@turboget/shared';

export interface ProbeResult {
  ok: boolean;
  error?: string;
  filename?: string;
  totalBytes?: number;
  acceptRanges?: boolean;
  mimeType?: string;
  finalUrl?: string;
  isHtml?: boolean;
}

export interface AppSettings {
  saveDirectory: string;
  useCategoryFolders: boolean;
  defaultConnections: number;
  maxConcurrent: number;
  globalSpeedLimitBps: number;
  monitorClipboard: boolean;
  confirmExternal: boolean;
  showCompleteDialog: boolean;
  startWithWindows: boolean;
  closeToTray: boolean;
  theme: 'light' | 'dark' | 'system';
  proxyMode: 'none' | 'system' | 'manual';
  proxyUrl: string;
  /** Max connections to one server across all downloads (0 = no cap). */
  maxConnectionsPerServer: number;
  soundOnComplete: boolean;
  runAfterDownload: boolean;
  afterDownloadCommand: string;
  /** When the file being saved already exists: add (1), (2)... or replace it. */
  onDuplicate: 'rename' | 'overwrite';
  customCategories: CustomCategory[];
  /** Keep the PC awake while something is downloading. */
  preventSleep: boolean;
  /** The beginner's tutorial was shown (it opens by itself until then). */
  tutorialSeen: boolean;
  categoryFolders?: Record<string, string>;
}

export interface CustomCategory {
  id: string;
  name: string;
  extensions: string[];
  /** Absolute folder, a subfolder of the download folder, or empty for one named like the category. */
  folder?: string;
}

/** One address read from a list file or dropped text. */
export interface ListEntry {
  url: string;
  filename?: string;
  savePath?: string;
  description?: string;
  referer?: string;
  userAgent?: string;
  cookies?: string;
  mirrors?: string[];
  hashExpected?: string;
  hashAlgorithm?: 'md5' | 'sha1' | 'sha256';
}

/** A saved site login; the password never comes back from the main process. */
export interface SiteLogin {
  id: string;
  domain: string;
  username: string;
  /** Only when typed again; empty keeps the saved one. */
  password?: string;
  /** Added in Opciones and not saved yet (so it has no password to keep). */
  isNew?: boolean;
}

export interface TurboGetAPI {
  /** Node's process.platform: 'win32', 'linux' or 'darwin'. */
  platform: string;
  getDownloads: () => Promise<DownloadItem[]>;
  addDownload: (request: AddDownloadRequest) => Promise<DownloadItem>;
  probeUrl: (url: string, opts?: { headers?: Record<string, string>; auth?: { username: string; password: string } }) => Promise<ProbeResult>;
  pauseDownload: (id: string) => Promise<void>;
  pauseAll: () => Promise<void>;
  resumeDownload: (id: string) => Promise<void>;
  redownload: (id: string) => Promise<void>;
  cancelDownload: (id: string, deleteTemp?: boolean) => Promise<void>;
  deleteDownload: (id: string, deleteFile?: boolean) => Promise<void>;
  updateDownload: (id: string, changes: { speedLimitBps?: number; connectionsLimit?: number; description?: string; url?: string; saveDirectory?: string; filename?: string }) => Promise<void>;
  openFile: (filePath: string) => Promise<boolean>;
  openFolder: (filePath: string) => Promise<boolean>;
  fileExists: (filePath: string) => Promise<boolean>;
  copyToClipboard: (text: string) => Promise<void>;
  readClipboard: () => Promise<string>;
  refreshDownloadAddress: (id: string, newUrl: string) => Promise<void>;
  setGlobalSpeedLimit: (bps: number) => Promise<void>;
  getSettings: () => Promise<AppSettings>;
  saveSettings: (settings: Partial<AppSettings>) => Promise<boolean>;
  selectDirectory: (defaultPath?: string) => Promise<string | null>;
  getCategoryFolder: (filename: string) => Promise<string>;
  openExternal: (url: string) => Promise<void>;
  quit: () => Promise<void>;
  getQueues: () => Promise<DownloadQueue[]>;
  createQueue: (queue: DownloadQueue) => Promise<DownloadQueue>;
  updateQueue: (queueId: string, updates: Partial<DownloadQueue>) => Promise<DownloadQueue>;
  deleteQueue: (queueId: string) => Promise<boolean>;
  startQueue: (queueId: string) => Promise<void>;
  pauseQueue: (queueId: string) => Promise<void>;
  moveTaskInQueue: (queueId: string, taskId: string, direction: 'up' | 'down' | 'top' | 'bottom') => Promise<boolean>;
  assignTaskToQueue: (taskId: string, queueId: string, index?: number) => Promise<void>;
  expandBatchUrls: (pattern: string, min?: number, max?: number) => Promise<string[]>;
  addBatchDownloads: (items: AddDownloadRequest[], queueId?: string) => Promise<number>;
  runSiteGrabber: (options: { startUrl: string; maxDepth: number; allowedExtensions: string[]; sameDomainOnly: boolean }) => Promise<{ url: string; foundOnUrl: string; depth: number }[]>;
  getExtensionInfo: () => Promise<{ extensionPath: string; nativeHostInstalled: boolean; wsPort: number; platform?: string }>;
  registerNativeHost: () => Promise<{ success: boolean; manifestPath?: string; error?: string }>;
  openExtensionFolder: () => Promise<boolean>;
  /** When the browser extension last reached TurboGet (0 = not yet), and the main process clock. */
  getExtensionStatus: () => Promise<{ lastContact: number; now: number }>;
  getMediaInfo: (url: string) => Promise<{ title: string; thumbnail?: string; duration?: number; durationStr?: string; filesizeApprox?: number; ext?: string } | null>;
  /** Lists the videos of a playlist link (null if it is not a playlist or yt-dlp failed). */
  getPlaylist: (url: string) => Promise<{ title: string; entries: { id: string; url: string; title: string; duration?: number }[] } | null>;
  /** Updates the bundled yt-dlp now. */
  updateYtDlp: () => Promise<{ updated: boolean; version: string } | null>;
  onTaskAdded: (callback: (item: DownloadItem) => void) => () => void;
  /** A download was deleted (from any window). */
  onTaskRemoved: (callback: (id: string) => void) => () => void;
  onProgress: (callback: (item: DownloadItem) => void) => () => void;
  /** inWindow: the download has its own progress window, which shows the result. */
  onCompleted: (callback: (data: { id: string; savePath: string; item: DownloadItem; inWindow?: boolean }) => void) => () => void;
  onError: (callback: (data: { id: string; error: string }) => void) => () => void;
  onStatusChanged: (callback: (data: { id: string; status: DownloadStatus; item: DownloadItem }) => void) => () => void;
  onClipboardUrlDetected: (callback: (url: string) => void) => () => void;
  onNewDownloadRequest: (callback: (request: AddDownloadRequest) => void) => () => void;
  onTriggerNewDownload: (callback: () => void) => () => void;
  onSpeedLimitChanged: (callback: (bps: number) => void) => () => void;
  rendererReady: () => Promise<void>;
  /** Opens (or brings forward) the separate progress window of a download. */
  openProgressWindow: (id: string) => Promise<void>;
  /** From inside a progress window: resize it to its content. */
  fitProgressWindow: (height: number) => Promise<void>;
  getAppVersion: () => Promise<string>;
  /** Saves the list (or the given downloads) as .json, .txt or .ef2. */
  exportList: (ids?: string[]) => Promise<{ ok: boolean; count?: number; path?: string; error?: string }>;
  /** Asks for a list file and reads its addresses. */
  importList: () => Promise<{ ok: true; entries: ListEntry[]; fileName: string } | { ok: false; error?: string }>;
  /** Reads the addresses in dropped text or a dropped list file. */
  parseList: (text: string, fileName?: string) => Promise<ListEntry[]>;
  getSiteLogins: () => Promise<SiteLogin[]>;
  saveSiteLogins: (logins: SiteLogin[]) => Promise<boolean>;
  /** Looks for a newer TurboGet on GitHub; if one is downloaded, the main process asks to install it. */
  checkForUpdates: () => Promise<
    | { status: 'latest'; version: string }
    | { status: 'ready'; version: string }
    | { status: 'available'; version: string; url: string }
    | { status: 'busy'; version?: string }
    | { status: 'error'; error: string }
  >;
}

function subscribe<T>(channel: string, callback: (data: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, data: T) => callback(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const invoke = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args);

const api: TurboGetAPI = {
  platform: process.platform,
  getDownloads: () => invoke('turboget:get-downloads'),
  addDownload: (req) => invoke('turboget:add-download', req),
  probeUrl: (url, opts) => invoke('turboget:probe-url', url, opts),
  pauseDownload: (id) => invoke('turboget:pause-download', id),
  pauseAll: () => invoke('turboget:pause-all'),
  resumeDownload: (id) => invoke('turboget:resume-download', id),
  redownload: (id) => invoke('turboget:redownload', id),
  cancelDownload: (id, deleteTemp) => invoke('turboget:cancel-download', id, deleteTemp),
  deleteDownload: (id, deleteFile) => invoke('turboget:delete-download', id, deleteFile),
  updateDownload: (id, changes) => invoke('turboget:update-download', id, changes),
  openFile: (p) => invoke('turboget:open-file', p),
  openFolder: (p) => invoke('turboget:open-folder', p),
  fileExists: (p) => invoke('turboget:file-exists', p),
  copyToClipboard: (text) => invoke('turboget:copy-clipboard', text),
  readClipboard: () => invoke('turboget:read-clipboard'),
  refreshDownloadAddress: (id, newUrl) => invoke('turboget:refresh-address', id, newUrl),
  setGlobalSpeedLimit: (bps) => invoke('turboget:set-speed-limit', bps),
  getSettings: () => invoke('turboget:get-settings'),
  saveSettings: (s) => invoke('turboget:save-settings', s),
  selectDirectory: (p) => invoke('turboget:select-directory', p),
  getCategoryFolder: (f) => invoke('turboget:get-category-folder', f),
  openExternal: (url) => invoke('turboget:open-external', url),
  quit: () => invoke('turboget:quit'),
  getQueues: () => invoke('turboget:get-queues'),
  createQueue: (q) => invoke('turboget:create-queue', q),
  updateQueue: (id, u) => invoke('turboget:update-queue', id, u),
  deleteQueue: (id) => invoke('turboget:delete-queue', id),
  startQueue: (id) => invoke('turboget:start-queue', id),
  pauseQueue: (id) => invoke('turboget:pause-queue', id),
  moveTaskInQueue: (q, t, d) => invoke('turboget:move-task-in-queue', q, t, d),
  assignTaskToQueue: (t, q, i) => invoke('turboget:assign-task-to-queue', t, q, i),
  expandBatchUrls: (p, min, max) => invoke('turboget:batch-expand', p, min, max),
  addBatchDownloads: (items, q) => invoke('turboget:batch-add', items, q),
  runSiteGrabber: (o) => invoke('turboget:site-grab', o),
  getExtensionInfo: () => invoke('turboget:get-extension-info'),
  registerNativeHost: () => invoke('turboget:register-native-host'),
  openExtensionFolder: () => invoke('turboget:open-extension-folder'),
  getExtensionStatus: () => invoke('turboget:extension-status'),
  getMediaInfo: (url) => invoke('turboget:get-media-info', url),
  getPlaylist: (url) => invoke('turboget:get-playlist', url),
  updateYtDlp: () => invoke('turboget:update-ytdlp'),
  onTaskAdded: (cb) => subscribe('turboget:task-added', cb),
  onTaskRemoved: (cb) => subscribe('turboget:task-removed', cb),
  onProgress: (cb) => subscribe('turboget:progress', cb),
  onCompleted: (cb) => subscribe('turboget:completed', cb),
  onError: (cb) => subscribe('turboget:error', cb),
  onStatusChanged: (cb) => subscribe('turboget:status-changed', cb),
  onClipboardUrlDetected: (cb) => subscribe('turboget:clipboard-url', cb),
  onNewDownloadRequest: (cb) => subscribe('turboget:new-download-request', cb),
  onTriggerNewDownload: (cb) => subscribe('turboget:trigger-new-download', () => cb()),
  onSpeedLimitChanged: (cb) => subscribe('turboget:speed-limit-changed', cb),
  rendererReady: () => invoke('turboget:renderer-ready'),
  openProgressWindow: (id) => invoke('turboget:open-progress-window', id),
  fitProgressWindow: (height) => invoke('turboget:fit-progress-window', height),
  getAppVersion: () => invoke('turboget:get-app-version'),
  exportList: (ids) => invoke('turboget:export-list', ids),
  importList: () => invoke('turboget:import-list'),
  parseList: (text, fileName) => invoke('turboget:parse-list', text, fileName),
  getSiteLogins: () => invoke('turboget:get-site-logins'),
  saveSiteLogins: (logins) => invoke('turboget:save-site-logins', logins),
  checkForUpdates: () => invoke('turboget:check-updates'),
};

contextBridge.exposeInMainWorld('turboGetAPI', api);
