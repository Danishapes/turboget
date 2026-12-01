import { EventEmitter } from 'node:events';
import type { DownloadQueue } from '@turboget/shared';
import { PowerManager, type PowerActionType } from './power-manager.ts';

export interface QueueTaskEntry {
  taskId: string;
  addedAt: number;
}

export class QueueManager extends EventEmitter {
  private queues: Map<string, DownloadQueue> = new Map();
  private queueTasks: Map<string, string[]> = new Map(); // queueId -> ordered taskIds

  constructor() {
    super();
    this.initDefaultQueues();
  }

  private initDefaultQueues(): void {
    // 1. Main Queue (Cola Principal)
    this.createQueue({
      id: 'main',
      name: 'Cola Principal',
      maxConcurrentDownloads: 2,
      isActive: true,
      priority: 1,
      speedLimitBps: 0,
      onCompleteAction: 'none',
      createdAt: Date.now(),
    });

    // 2. Scheduled Synchronization Queue (Cola Sincronizada)
    this.createQueue({
      id: 'sync',
      name: 'Cola de Sincronización',
      maxConcurrentDownloads: 1,
      isActive: false,
      priority: 2,
      scheduleStartTime: '02:00',
      scheduleStopTime: '07:00',
      scheduleDays: ['1', '2', '3', '4', '5', '6', '0'],
      speedLimitBps: 0,
      onCompleteAction: 'none',
      createdAt: Date.now(),
    });
  }

  public createQueue(queue: DownloadQueue): DownloadQueue {
    this.queues.set(queue.id, { ...queue });
    if (!this.queueTasks.has(queue.id)) {
      this.queueTasks.set(queue.id, []);
    }
    this.emit('queue_created', queue);
    return queue;
  }

  public getQueue(queueId: string): DownloadQueue | undefined {
    return this.queues.get(queueId);
  }

  public getAllQueues(): DownloadQueue[] {
    return Array.from(this.queues.values());
  }

  public updateQueue(queueId: string, updates: Partial<DownloadQueue>): DownloadQueue {
    const existing = this.queues.get(queueId);
    if (!existing) throw new Error(`Queue with id ${queueId} not found`);

    const updated = { ...existing, ...updates };
    this.queues.set(queueId, updated);
    this.emit('queue_updated', updated);
    return updated;
  }

  public deleteQueue(queueId: string): boolean {
    if (queueId === 'main') throw new Error('Cannot delete default Main Queue');
    const tasks = this.queueTasks.get(queueId) || [];
    // Move any orphan tasks to main queue
    for (const taskId of tasks) {
      this.addTaskToQueue('main', taskId);
    }
    this.queueTasks.delete(queueId);
    const deleted = this.queues.delete(queueId);
    if (deleted) this.emit('queue_deleted', queueId);
    return deleted;
  }

  public addTaskToQueue(queueId: string, taskId: string, index?: number): void {
    // Remove from previous queue if exists
    this.removeTaskFromAllQueues(taskId);

    const taskList = this.queueTasks.get(queueId) ?? [];
    if (typeof index === 'number' && index >= 0 && index <= taskList.length) {
      taskList.splice(index, 0, taskId);
    } else {
      taskList.push(taskId);
    }
    this.queueTasks.set(queueId, taskList);
    this.emit('task_queued', { queueId, taskId, index: taskList.indexOf(taskId) });
  }

  public removeTaskFromQueue(queueId: string, taskId: string): boolean {
    const taskList = this.queueTasks.get(queueId);
    if (!taskList) return false;
    const idx = taskList.indexOf(taskId);
    if (idx >= 0) {
      taskList.splice(idx, 1);
      this.emit('task_dequeued', { queueId, taskId });
      return true;
    }
    return false;
  }

  public removeTaskFromAllQueues(taskId: string): void {
    for (const [qId, list] of this.queueTasks.entries()) {
      const idx = list.indexOf(taskId);
      if (idx >= 0) {
        list.splice(idx, 1);
        this.emit('task_dequeued', { queueId: qId, taskId });
      }
    }
  }

  public getTasksInQueue(queueId: string): string[] {
    return [...(this.queueTasks.get(queueId) ?? [])];
  }

  public getTaskQueue(taskId: string): string | undefined {
    for (const [qId, list] of this.queueTasks.entries()) {
      if (list.includes(taskId)) return qId;
    }
    return undefined;
  }

  public moveTaskOrder(queueId: string, taskId: string, direction: 'up' | 'down' | 'top' | 'bottom'): boolean {
    const list = this.queueTasks.get(queueId);
    if (!list) return false;
    const currentIndex = list.indexOf(taskId);
    if (currentIndex < 0) return false;

    let targetIndex = currentIndex;
    if (direction === 'up') targetIndex = Math.max(0, currentIndex - 1);
    else if (direction === 'down') targetIndex = Math.min(list.length - 1, currentIndex + 1);
    else if (direction === 'top') targetIndex = 0;
    else if (direction === 'bottom') targetIndex = list.length - 1;

    if (targetIndex !== currentIndex) {
      list.splice(currentIndex, 1);
      list.splice(targetIndex, 0, taskId);
      this.emit('queue_reordered', { queueId, taskIds: list });
      return true;
    }
    return false;
  }

  /**
   * Called when all tasks in a queue have reached completed status.
   */
  public async handleQueueCompleted(
    queueId: string,
    fileInfo?: { filePath: string; saveDir: string; fileName: string }
  ): Promise<void> {
    const queue = this.queues.get(queueId);
    if (!queue) return;

    this.emit('queue_completed', { queueId, name: queue.name });

    if (queue.onCompleteAction && queue.onCompleteAction !== 'none') {
      const result = await PowerManager.executeAction(
        queue.onCompleteAction as PowerActionType,
        {
          commandTemplate: queue.onCompleteCommand,
          fileInfo,
        }
      );
      this.emit('power_action_executed', { queueId, result });
    }
  }
}
