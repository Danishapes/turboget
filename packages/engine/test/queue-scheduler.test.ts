import { test, describe, before, after } from 'node:test';
import * as assert from 'node:assert';
import { QueueManager } from '../src/queue-manager.ts';
import { Scheduler } from '../src/scheduler.ts';
import { PowerManager } from '../src/power-manager.ts';
import type { DownloadQueue } from '@turboget/shared';

describe('TurboGet Phase 5: Queues, Scheduler & Power Manager Tests', () => {
  test('QueueManager initializes default queues and manages task ordering', () => {
    const qm = new QueueManager();
    const queues = qm.getAllQueues();

    assert.strictEqual(queues.length, 2);
    assert.ok(queues.some((q) => q.id === 'main' && q.name === 'Cola Principal'));
    assert.ok(queues.some((q) => q.id === 'sync' && q.name === 'Cola de Sincronización'));

    // Add tasks
    qm.addTaskToQueue('main', 'task-1');
    qm.addTaskToQueue('main', 'task-2');
    qm.addTaskToQueue('main', 'task-3');

    assert.deepStrictEqual(qm.getTasksInQueue('main'), ['task-1', 'task-2', 'task-3']);

    // Reorder task-3 to top
    qm.moveTaskOrder('main', 'task-3', 'top');
    assert.deepStrictEqual(qm.getTasksInQueue('main'), ['task-3', 'task-1', 'task-2']);

    // Reorder task-3 down
    qm.moveTaskOrder('main', 'task-3', 'down');
    assert.deepStrictEqual(qm.getTasksInQueue('main'), ['task-1', 'task-3', 'task-2']);

    // Move task-2 to sync queue
    qm.addTaskToQueue('sync', 'task-2');
    assert.deepStrictEqual(qm.getTasksInQueue('main'), ['task-1', 'task-3']);
    assert.deepStrictEqual(qm.getTasksInQueue('sync'), ['task-2']);
    assert.strictEqual(qm.getTaskQueue('task-2'), 'sync');
  });

  test('QueueManager creates, updates, and deletes custom queues', () => {
    const qm = new QueueManager();
    const custom: DownloadQueue = {
      id: 'iso-queue',
      name: 'ISOs y Juegos',
      maxConcurrentDownloads: 1,
      isActive: true,
      priority: 5,
      speedLimitBps: 1024 * 1024,
      onCompleteAction: 'none',
      createdAt: Date.now(),
    };

    qm.createQueue(custom);
    assert.strictEqual(qm.getAllQueues().length, 3);

    qm.updateQueue('iso-queue', { maxConcurrentDownloads: 3 });
    assert.strictEqual(qm.getQueue('iso-queue')?.maxConcurrentDownloads, 3);

    qm.addTaskToQueue('iso-queue', 'iso-task-1');
    qm.deleteQueue('iso-queue');

    assert.strictEqual(qm.getQueue('iso-queue'), undefined);
    // Orphan tasks moved to main
    assert.ok(qm.getTasksInQueue('main').includes('iso-task-1'));
  });

  test('Scheduler accurately calculates time ranges with midnight rollover', () => {
    const qm = new QueueManager();
    const scheduler = new Scheduler(qm);

    // Standard daytime range: 09:00 to 18:00
    assert.strictEqual(scheduler.isTimeWithinRange('12:00', '09:00', '18:00'), true);
    assert.strictEqual(scheduler.isTimeWithinRange('08:59', '09:00', '18:00'), false);
    assert.strictEqual(scheduler.isTimeWithinRange('18:01', '09:00', '18:00'), false);

    // Midnight rollover range: 22:00 to 06:00
    assert.strictEqual(scheduler.isTimeWithinRange('23:30', '22:00', '06:00'), true);
    assert.strictEqual(scheduler.isTimeWithinRange('03:15', '22:00', '06:00'), true);
    assert.strictEqual(scheduler.isTimeWithinRange('06:00', '22:00', '06:00'), true);
    assert.strictEqual(scheduler.isTimeWithinRange('07:00', '22:00', '06:00'), false);
    assert.strictEqual(scheduler.isTimeWithinRange('15:00', '22:00', '06:00'), false);
  });

  test('Scheduler triggers speed rule changes and emits events', () => {
    const qm = new QueueManager();
    let scheduledBps = -1;

    const scheduler = new Scheduler(qm, {
      onSpeedLimitChange: (bps) => {
        scheduledBps = bps;
      },
    });

    const now = new Date();
    const h = String(now.getHours()).padStart(2, '0');
    const m = String(now.getMinutes()).padStart(2, '0');
    const current = `${h}:${m}`;

    // Add rule covering current minute
    scheduler.addSpeedRule({
      id: 'day-throttle',
      enabled: true,
      startTime: current,
      stopTime: current,
      days: [], // all days
      speedLimitBps: 256 * 1024,
    });

    assert.strictEqual(scheduledBps, 256 * 1024);
  });

  test('PowerManager renders custom antivirus and post-process commands with placeholders', async () => {
    const fileInfo = {
      filePath: 'C:\\Downloads\\installer.exe',
      saveDir: 'C:\\Downloads',
      fileName: 'installer.exe',
    };

    // Test with dummy echo command
    const cmdTemplate = 'echo File: %FILE%, Dir: %DIR%, Name: %NAME%';
    const result = await PowerManager.executeCustomCommand(cmdTemplate, fileInfo);

    assert.strictEqual(result.success, true);
    assert.strictEqual(result.action, 'run_command');
    assert.ok(result.commandExecuted?.includes('"C:\\Downloads\\installer.exe"'));
    assert.ok(result.commandExecuted?.includes('"C:\\Downloads"'));
    assert.ok(result.commandExecuted?.includes('"installer.exe"'));
  });

  test('Queue completion executes configured PowerManager action callback', async () => {
    const qm = new QueueManager();
    let powerTriggered = false;

    qm.on('power_action_executed', () => {
      powerTriggered = true;
    });

    qm.updateQueue('sync', {
      onCompleteAction: 'none', // Safe action for unit test
    });

    await qm.handleQueueCompleted('sync');
    // None action doesn't emit power_action_executed
    assert.strictEqual(powerTriggered, false);

    let queueCompletedFired = false;
    qm.on('queue_completed', (info) => {
      if (info.queueId === 'sync') queueCompletedFired = true;
    });

    await qm.handleQueueCompleted('sync');
    assert.strictEqual(queueCompletedFired, true);
  });
});
