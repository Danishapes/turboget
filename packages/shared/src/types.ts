export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'error'
  | 'canceled';

export type StreamType = 'direct' | 'hls' | 'dash' | 'ytdlp';

export type HashAlgorithm = 'md5' | 'sha1' | 'sha256';

export interface DownloadSegment {
  id: string;
  downloadId: string;
  segmentIndex: number;
  startByte: number;
  endByte: number;
  currentByte: number;
  status: 'pending' | 'downloading' | 'completed' | 'error';
  speedBps?: number;
}

export interface DownloadItem {
  id: string;
  url: string;
  mirrors: string[];
  filename: string;
  savePath: string;
  tempPath: string;
  totalBytes: number;
  downloadedBytes: number;
  status: DownloadStatus;
  mimeType?: string;
  etag?: string;
  lastModified?: string;
  hashExpected?: string;
  hashAlgorithm?: HashAlgorithm;
  hashVerified?: boolean;
  connectionsLimit: number;
  speedLimitBps: number; // 0 = unlimited
  categoryId?: string;
  queueId?: string;
  userAgent?: string;
  referer?: string;
  cookies?: string;
  proxyUrl?: string;
  retryCount: number;
  errorMessage?: string;
  isStreaming: boolean;
  /** The data is complete and the file is being flushed and moved into place (cannot be paused). */
  finishing?: boolean;
  streamType?: StreamType;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  lastTryAt?: number;
  description?: string;
  speedBps?: number;
  etaSeconds?: number;
  segments?: DownloadSegment[];
}

export interface Category {
  id: string;
  name: string;
  icon: string;
  defaultDirectory: string;
  fileExtensions: string[];
  isCustom: boolean;
}

export interface DownloadQueue {
  id: string;
  name: string;
  maxConcurrentDownloads: number;
  isActive: boolean;
  priority: number;
  scheduleStartTime?: string; // HH:MM
  scheduleStopTime?: string;  // HH:MM
  scheduleDays?: string[];
  speedLimitBps: number;
  onCompleteAction?: 'none' | 'shutdown' | 'sleep' | 'hibernate' | 'exit' | 'run_command';
  onCompleteCommand?: string;
  createdAt: number;
}

export interface SiteCredential {
  id: string;
  domain: string;
  authType: 'basic' | 'digest' | 'ntlm';
  username: string;
  passwordEncrypted: string;
}

export interface NativeMessagePayload<T = unknown> {
  type: string;
  token?: string;
  payload: T;
  timestamp: number;
}

export interface AddDownloadRequest {
  url: string;
  mirrors?: string[];
  filename?: string;
  savePath?: string;
  categoryId?: string;
  queueId?: string;
  connectionsLimit?: number;
  speedLimitBps?: number;
  userAgent?: string;
  referer?: string;
  cookies?: string;
  auth?: {
    username: string;
    password: string;
    type: 'basic' | 'digest' | 'ntlm';
  };
  hashExpected?: string;
  hashAlgorithm?: HashAlgorithm;
  autoStart?: boolean;
  description?: string;
  format?: string;
  headers?: Record<string, string>;
  /** A file with the same name already exists: save as "name (1).ext" (default) or replace it. */
  onDuplicate?: 'rename' | 'overwrite';
}
