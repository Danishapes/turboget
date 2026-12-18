import { EventEmitter } from 'node:events';
import * as path from 'node:path';
import * as fs from 'node:fs';
import type { DownloadItem, AddDownloadRequest, DownloadQueue } from '@turboget/shared';
import { DownloadTask } from './download-task.ts';
import { ensureDirSync } from './fs-utils.ts';
import type { DownloadTaskOptions } from './download-task.ts';
import { RateLimiter } from './rate-limiter.ts';
import { HostConnectionLimiter } from './host-limiter.ts';
import { QueueManager } from './queue-manager.ts';
import { Scheduler } from './scheduler.ts';
import { DownloadStore } from './store.ts';
import type { StoredDownload, StoreFile } from './store.ts';

export interface EngineOptions {
  defaultSaveDirectory: string;
  tempDirectory: string;
  defaultConnections?: number;
  globalSpeedLimitBps?: number;
  /** Max simultaneous downloads across all queues. */
  maxConcurrentDownloads?: number;
  /** Max open connections to one server, summing every download (0 = no cap). */
  maxConnectionsPerServer?: number;
  /** Saved login for a URL's site (Opciones > Inicios de sesión), used when a download has none. */
  authProvider?: DownloadTaskOptions['authProvider'];
  /** JSON file where downloads and queues survive restarts. */
  storePath?: string;
}

type EngineAddRequest = AddDownloadRequest & { id: string };

export class DownloadEngine extends EventEmitter {
  public readonly options: EngineOptions;
  public readonly queueManager: QueueManager;
  public readonly scheduler: Scheduler;
  private tasks = new Map<string, DownloadTask>();
  private saveDirs = new Map<string, string>();
  /** Tasks that should start by themselves as soon as a slot is free. */
  private autoStart = new Set<string>();
  private globalRateLimiter: RateLimiter;
  private hostLimiter: HostConnectionLimiter;
  private store: DownloadStore | null;
  public maxConcurrentDownloads: number;
  public defaultConnections: number;

  constructor(options: EngineOptions) {
    super();
    this.options = options;
    this.globalRateLimiter = new RateLimiter(options.globalSpeedLimitBps ?? 0);
    this.hostLimiter = new HostConnectionLimiter(options.maxConnectionsPerServer ?? 0);
    this.maxConcurrentDownloads = options.maxConcurrentDownloads ?? 5;
    this.defaultConnections = options.defaultConnections ?? 8;
    this.queueManager = new QueueManager();
    this.store = options.storePath ? new DownloadStore(options.storePath) : null;

    this.scheduler = new Scheduler(this.queueManager, {
      onStartQueue: async (queueId: string) => {
        await this.startQueue(queueId);
      },
      onStopQueue: async (queueId: string) => {
        await this.pauseQueue(queueId);
      },
      onSpeedLimitChange: (bps: number) => {
        this.setGlobalSpeedLimit(bps);
      },
    });

    this.restore();

    this.queueManager.on('queue_created', () => this.persist());
    this.queueManager.on('queue_updated', () => this.persist());
    this.queueManager.on('queue_deleted', () => this.persist());

    this.scheduler.start();
  }

  /** Stops timers and writes the final state to disk. */
  public async destroy(): Promise<void> {
    this.scheduler.stop();
    const running = Array.from(this.tasks.values()).filter((t) => t.status === 'downloading');
    await Promise.all(running.map((t) => t.pause().catch(() => {})));
    await this.store?.flush();
  }

  // --- Persistence ---

  private persist(): void {
    this.store?.schedule(() => this.snapshot());
  }

  private snapshot(): StoreFile {
    const downloads: StoredDownload[] = [];
    for (const task of this.tasks.values()) {
      downloads.push({
        id: task.id,
        url: task.url,
        mirrors: task.mirrors,
        filename: task.filename,
        saveDirectory: this.saveDirs.get(task.id) ?? path.dirname(task.savePath),
        savePath: task.savePath,
        headers: task.options.headers,
        auth: task.options.auth,
        connectionsLimit: task.connectionsLimit,
        speedLimitBps: task.speedLimitBps,
        categoryId: task.categoryId,
        queueId: this.queueManager.getTaskQueue(task.id) ?? 'main',
        description: task.description,
        format: task.options.format,
        hashExpected: task.options.hashExpected,
        hashAlgorithm: task.options.hashAlgorithm,
        onDuplicate: task.options.onDuplicate === 'overwrite' ? 'overwrite' : undefined,
        status: task.status,
        totalBytes: task.totalBytes,
        downloadedBytes: task.downloadedBytes,
        etag: task.etag,
        lastModified: task.lastModified,
        mimeType: task.mimeType,
        createdAt: task.createdAt,
        completedAt: task.completedAt,
        lastTryAt: task.lastTryAt,
        errorMessage: task.errorMessage,
        isStreaming: task.isStreaming,
      });
    }
    return { version: 1, downloads, queues: this.queueManager.getAllQueues() };
  }

  private restore(): void {
    if (!this.store) return;
    const data = this.store.load();

    for (const q of data.queues) {
      if (this.queueManager.getQueue(q.id)) {
        this.queueManager.updateQueue(q.id, { ...q, isActive: q.id === 'main' ? true : q.isActive });
      } else {
        this.queueManager.createQueue(q);
      }
    }

    for (const d of data.downloads) {
      const task = new DownloadTask({
        id: d.id,
        url: d.url,
        mirrors: d.mirrors,
        filename: d.filename,
        saveDirectory: d.saveDirectory,
        tempDirectory: this.options.tempDirectory,
        connectionsLimit: d.connectionsLimit,
        speedLimitBps: d.speedLimitBps,
        globalRateLimiter: this.globalRateLimiter,
        hostLimiter: this.hostLimiter,
        headers: d.headers,
        format: d.format,
        auth: d.auth,
        hashExpected: d.hashExpected,
        hashAlgorithm: d.hashAlgorithm,
        onDuplicate: d.onDuplicate,
        authProvider: this.options.authProvider,
        description: d.description,
        categoryId: d.categoryId,
        restored: {
          status: d.status,
          totalBytes: d.totalBytes,
          downloadedBytes: d.downloadedBytes,
          filename: d.filename,
          savePath: d.savePath,
          etag: d.etag,
          lastModified: d.lastModified,
          mimeType: d.mimeType,
          createdAt: d.createdAt,
          completedAt: d.completedAt,
          lastTryAt: d.lastTryAt,
          errorMessage: d.errorMessage,
          isStreaming: d.isStreaming,
        },
      });
      this.saveDirs.set(d.id, d.saveDirectory);
      this.attach(task);
      this.queueManager.addTaskToQueue(
        this.queueManager.getQueue(d.queueId) ? d.queueId : 'main',
        d.id
      );
    }
  }

  // --- Global speed ---

  public setGlobalSpeedLimit(bps: number): void {
    this.globalRateLimiter.setLimit(bps);
    this.emit('global_speed_limit_changed', bps);
  }

  public getGlobalSpeedLimit(): number {
    return this.globalRateLimiter.getLimit();
  }

  /** Caps the connections to one server across all downloads (0 = no cap). Applies at once. */
  public setMaxConnectionsPerServer(n: number): void {
    this.hostLimiter.setLimit(n);
  }

  public getMaxConnectionsPerServer(): number {
    return this.hostLimiter.getLimit();
  }

  // --- Task lifecycle ---

  private attach(task: DownloadTask): void {
    this.tasks.set(task.id, task);
    task.on('progress', () => {
      this.emit('task_progress', this.describe(task));
    });
    task.on('completed', async (data) => {
      this.autoStart.delete(task.id);
      this.emit('task_completed', { id: task.id, ...data, item: this.describe(task) });
      this.persist();
      await this.checkQueueCompletion(task.id, data.savePath);
      this.processQueue();
    });
    task.on('error', (err) => {
      this.autoStart.delete(task.id);
      this.emit('task_error', { id: task.id, error: (err as Error).message });
      this.persist();
      this.processQueue();
    });
    task.on('status_changed', (status) => {
      if (this.tasks.get(task.id) !== task) return; // deleted: do not bring it back to the list
      this.emit('task_status_changed', { id: task.id, status, item: this.describe(task) });
      this.persist();
    });
    task.on('retrying', (info) => this.emit('task_retrying', { id: task.id, ...info }));
  }

  private describe(task: DownloadTask): DownloadItem {
    return { ...task.toJSON(), queueId: this.queueManager.getTaskQueue(task.id) };
  }

  /** Adds a download. With autoStart (default) it begins as soon as a slot is free. */
  public addDownload(request: EngineAddRequest): DownloadTask {
    const referer = request.referer || (request as any).referrer;
    const mergedHeaders: Record<string, string> = { ...(request.headers || {}) };
    const hasHeader = (name: string) =>
      Object.keys(mergedHeaders).some((k) => k.toLowerCase() === name.toLowerCase());
    if (referer && !hasHeader('referer')) mergedHeaders['Referer'] = referer;
    if (request.cookies && !hasHeader('cookie')) mergedHeaders['Cookie'] = request.cookies;
    if (request.userAgent && !hasHeader('user-agent')) mergedHeaders['User-Agent'] = request.userAgent;

    const saveDirectory = request.savePath ?? this.options.defaultSaveDirectory;
    ensureDirSync(saveDirectory);

    const taskOptions: DownloadTaskOptions = {
      id: request.id,
      url: request.url,
      mirrors: request.mirrors,
      filename: request.filename,
      saveDirectory,
      tempDirectory: this.options.tempDirectory,
      connectionsLimit: request.connectionsLimit ?? this.defaultConnections,
      speedLimitBps: request.speedLimitBps ?? 0,
      globalRateLimiter: this.globalRateLimiter,
      hostLimiter: this.hostLimiter,
      headers: Object.keys(mergedHeaders).length > 0 ? mergedHeaders : undefined,
      format: request.format,
      auth: request.auth,
      hashExpected: request.hashExpected,
      hashAlgorithm: request.hashAlgorithm,
      onDuplicate: request.onDuplicate,
      authProvider: this.options.authProvider,
      description: request.description,
      categoryId: request.categoryId,
    };

    const task = new DownloadTask(taskOptions);
    this.saveDirs.set(task.id, saveDirectory);
    this.attach(task);

    const targetQueueId = this.queueManager.getQueue(request.queueId ?? '') ? request.queueId! : 'main';
    this.queueManager.addTaskToQueue(targetQueueId, task.id);

    this.emit('task_added', this.describe(task));
    this.persist();

    if (request.autoStart !== false) {
      this.autoStart.add(task.id);
      this.processQueue();
    }
    return task;
  }

  private activeCount(): number {
    let n = 0;
    for (const t of this.tasks.values()) if (t.status === 'downloading') n++;
    return n;
  }

  /** Starts queued tasks while respecting the global and per-queue limits. */
  public processQueue(): void {
    const globalFree = () => this.maxConcurrentDownloads - this.activeCount();

    for (const queue of this.queueManager.getAllQueues()) {
      const queueTasks = this.queueManager
        .getTasksInQueue(queue.id)
        .map((id) => this.tasks.get(id))
        .filter((t): t is DownloadTask => Boolean(t));

      let perQueueFree =
        queue.maxConcurrentDownloads - queueTasks.filter((t) => t.status === 'downloading').length;

      for (const t of queueTasks) {
        if (globalFree() <= 0) return;
        if (t.status !== 'queued' || !this.autoStart.has(t.id)) continue;
        // Items explicitly added to a non-main queue only run while it is active
        if (!queue.isActive && queue.id !== 'main') continue;
        // Downloads started by hand in the main queue are not throttled by its per-queue cap
        if (perQueueFree <= 0 && queue.id !== 'main') break;
        perQueueFree--;
        t.start().catch(() => {});
      }
    }
  }

  private async checkQueueCompletion(completedTaskId: string, savePath: string): Promise<void> {
    const queueId = this.queueManager.getTaskQueue(completedTaskId);
    if (!queueId) return;

    const taskIds = this.queueManager.getTasksInQueue(queueId);
    const unfinished = taskIds
      .map((id) => this.tasks.get(id))
      .filter(
        (t) => t && (t.status === 'downloading' || (t.status === 'queued' && this.autoStart.has(t.id)))
      );

    if (unfinished.length === 0 && taskIds.length > 0) {
      await this.queueManager.handleQueueCompleted(queueId, {
        filePath: savePath,
        saveDir: path.dirname(savePath),
        fileName: path.basename(savePath),
      });
    }
  }

  // --- Queue Operations ---

  public getQueues(): DownloadQueue[] {
    return this.queueManager.getAllQueues();
  }

  public createQueue(queue: DownloadQueue): DownloadQueue {
    return this.queueManager.createQueue(queue);
  }

  public updateQueue(queueId: string, updates: Partial<DownloadQueue>): DownloadQueue {
    const { isActive, ...rest } = updates;
    const updated = this.queueManager.updateQueue(queueId, rest);
    if (isActive === true) void this.startQueue(queueId);
    else if (isActive === false) void this.pauseQueue(queueId);
    return updated;
  }

  public deleteQueue(queueId: string): boolean {
    return this.queueManager.deleteQueue(queueId);
  }

  /** Starts every unfinished download of the queue ("Start Queue"). */
  public async startQueue(queueId: string): Promise<void> {
    this.queueManager.updateQueue(queueId, { isActive: true });
    for (const id of this.queueManager.getTasksInQueue(queueId)) {
      const t = this.tasks.get(id);
      if (!t) continue;
      if (t.status === 'paused' || t.status === 'error') t.markQueued();
      if (t.status === 'queued') this.autoStart.add(id);
    }
    this.processQueue();
    this.emit('queue_started', queueId);
  }

  public async pauseQueue(queueId: string): Promise<void> {
    this.queueManager.updateQueue(queueId, { isActive: false });
    for (const id of this.queueManager.getTasksInQueue(queueId)) {
      this.autoStart.delete(id);
      const task = this.tasks.get(id);
      if (!task) continue;
      if (task.status === 'downloading') await task.pause();
      else if (task.status === 'queued') task.markStopped();
    }
    this.emit('queue_paused', queueId);
  }

  public moveTaskInQueue(queueId: string, taskId: string, direction: 'up' | 'down' | 'top' | 'bottom'): boolean {
    const moved = this.queueManager.moveTaskOrder(queueId, taskId, direction);
    if (moved) this.persist();
    return moved;
  }

  public assignTaskToQueue(taskId: string, queueId: string, index?: number): void {
    if (!this.queueManager.getQueue(queueId) || !this.tasks.has(taskId)) return;
    this.queueManager.addTaskToQueue(queueId, taskId, index);
    this.persist();
    this.processQueue();
  }

  // --- Task Operations ---

  public getTask(id: string): DownloadTask | undefined {
    return this.tasks.get(id);
  }

  public getAllTasks(): DownloadItem[] {
    return Array.from(this.tasks.values()).map((t) => this.describe(t));
  }

  public async pauseDownload(id: string): Promise<void> {
    const task = this.tasks.get(id);
    this.autoStart.delete(id);
    if (!task) return;
    if (task.status === 'queued') task.markStopped();
    else await task.pause();
    this.processQueue();
  }

  public async pauseAll(): Promise<void> {
    await Promise.all(Array.from(this.tasks.keys()).map((id) => this.pauseDownload(id)));
  }

  /** Resume ignores concurrency caps, like pressing Resume in a classic download manager. */
  public async resumeDownload(id: string): Promise<void> {
    const task = this.tasks.get(id);
    if (!task || task.status === 'downloading' || task.status === 'completed') return;
    this.autoStart.delete(id);
    await task.start();
  }

  /** Deletes the transfer data and restarts from byte 0. */
  public async redownload(id: string): Promise<void> {
    const task = this.tasks.get(id);
    if (!task) return;
    if (task.status === 'downloading') await task.pause();
    await task.reset();
    this.autoStart.add(id);
    this.processQueue();
  }

  public async cancelDownload(id: string, deleteTemp = true): Promise<void> {
    const task = this.tasks.get(id);
    if (!task) return;
    this.autoStart.delete(id);
    // Gone from the list right away, even if its connections take a moment to close.
    this.tasks.delete(id);
    this.saveDirs.delete(id);
    this.queueManager.removeTaskFromAllQueues(id);
    this.persist();
    await task.cancel(deleteTemp);
    task.removeAllListeners();
    this.processQueue();
  }

  /** Per-task tweaks from the progress dialog (speed limit, connections, destination...). */
  public updateDownload(
    id: string,
    changes: {
      speedLimitBps?: number;
      connectionsLimit?: number;
      description?: string;
      url?: string;
      saveDirectory?: string;
      filename?: string;
    }
  ): void {
    const task = this.tasks.get(id);
    if (!task) return;
    if (changes.speedLimitBps !== undefined) task.setSpeedLimit(changes.speedLimitBps);
    if (changes.connectionsLimit !== undefined) task.setConnections(changes.connectionsLimit);
    if (changes.description !== undefined) task.description = changes.description;
    if (changes.url) task.refreshUrl(changes.url);
    if (changes.saveDirectory || changes.filename) {
      task.setDestination(changes.saveDirectory ?? path.dirname(task.savePath), changes.filename);
      if (changes.saveDirectory) this.saveDirs.set(id, changes.saveDirectory);
    }
    this.persist();
    this.emit('task_progress', this.describe(task));
  }

  public refreshDownloadAddress(id: string, newUrl: string, newHeaders?: Record<string, string>): void {
    this.tasks.get(id)?.refreshUrl(newUrl, newHeaders);
    this.persist();
  }
}
