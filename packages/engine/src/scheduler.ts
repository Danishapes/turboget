import { EventEmitter } from 'node:events';
import type { QueueManager } from './queue-manager.ts';

export interface SpeedScheduleRule {
  id: string;
  enabled: boolean;
  startTime: string; // HH:MM
  stopTime: string;  // HH:MM
  days: number[];    // 0 = Sun, 1 = Mon ... 6 = Sat
  speedLimitBps: number;
}

export class Scheduler extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private queueManager: QueueManager;
  private speedRules: SpeedScheduleRule[] = [];
  private activeSpeedLimit: number | null = null;
  private onStartQueue?: (queueId: string) => Promise<void>;
  private onStopQueue?: (queueId: string) => Promise<void>;
  private onSpeedLimitChange?: (bps: number) => void;

  constructor(
    queueManager: QueueManager,
    options?: {
      onStartQueue?: (queueId: string) => Promise<void>;
      onStopQueue?: (queueId: string) => Promise<void>;
      onSpeedLimitChange?: (bps: number) => void;
    }
  ) {
    super();
    this.queueManager = queueManager;
    this.onStartQueue = options?.onStartQueue;
    this.onStopQueue = options?.onStopQueue;
    this.onSpeedLimitChange = options?.onSpeedLimitChange;
  }

  public start(intervalMs = 15000): void {
    if (this.timer) return;
    this.checkSchedules();
    this.timer = setInterval(() => this.checkSchedules(), intervalMs);
    this.timer.unref();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public addSpeedRule(rule: SpeedScheduleRule): void {
    this.speedRules.push(rule);
    this.checkSpeedRules();
  }

  public setSpeedRules(rules: SpeedScheduleRule[]): void {
    this.speedRules = [...rules];
    this.checkSpeedRules();
  }

  /**
   * Main evaluation loop.
   */
  public async checkSchedules(): Promise<void> {
    const now = new Date();
    const currentDay = now.getDay(); // 0 = Sun
    const currentHours = String(now.getHours()).padStart(2, '0');
    const currentMins = String(now.getMinutes()).padStart(2, '0');
    const currentTimeStr = `${currentHours}:${currentMins}`;

    // 1. Evaluate Queue Start/Stop Schedules
    const queues = this.queueManager.getAllQueues();
    for (const q of queues) {
      if (!q.scheduleStartTime && !q.scheduleStopTime) continue;

      // Check day match
      if (q.scheduleDays && q.scheduleDays.length > 0) {
        const matchesDay = q.scheduleDays.includes(String(currentDay));
        if (!matchesDay) continue;
      }

      // Check start time
      if (q.scheduleStartTime && currentTimeStr === q.scheduleStartTime) {
        if (!q.isActive) {
          this.queueManager.updateQueue(q.id, { isActive: true });
          this.emit('schedule_start_triggered', { queueId: q.id, time: currentTimeStr });
          if (this.onStartQueue) await this.onStartQueue(q.id);
        }
      }

      // Check stop time
      if (q.scheduleStopTime && currentTimeStr === q.scheduleStopTime) {
        if (q.isActive) {
          this.queueManager.updateQueue(q.id, { isActive: false });
          this.emit('schedule_stop_triggered', { queueId: q.id, time: currentTimeStr });
          if (this.onStopQueue) await this.onStopQueue(q.id);
        }
      }
    }

    // 2. Evaluate Speed Limit Rules
    this.checkSpeedRules();
  }

  private checkSpeedRules(): void {
    const now = new Date();
    const currentDay = now.getDay();
    const currentHours = String(now.getHours()).padStart(2, '0');
    const currentMins = String(now.getMinutes()).padStart(2, '0');
    const currentTimeStr = `${currentHours}:${currentMins}`;

    let matchedLimit: number | null = null;

    for (const rule of this.speedRules) {
      if (!rule.enabled) continue;
      if (rule.days.length > 0 && !rule.days.includes(currentDay)) continue;

      if (this.isTimeWithinRange(currentTimeStr, rule.startTime, rule.stopTime)) {
        matchedLimit = rule.speedLimitBps;
        break;
      }
    }

    if (matchedLimit !== this.activeSpeedLimit) {
      this.activeSpeedLimit = matchedLimit;
      const targetBps = matchedLimit ?? 0;
      this.emit('speed_limit_scheduled', targetBps);
      if (this.onSpeedLimitChange) this.onSpeedLimitChange(targetBps);
    }
  }

  public isTimeWithinRange(current: string, start: string, stop: string): boolean {
    if (start <= stop) {
      return current >= start && current <= stop;
    } else {
      // Wraps around midnight (e.g. 22:00 to 06:00)
      return current >= start || current <= stop;
    }
  }
}
