import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

export type PowerActionType = 'none' | 'shutdown' | 'sleep' | 'hibernate' | 'exit' | 'run_command';

export interface PowerExecutionResult {
  success: boolean;
  action: PowerActionType;
  commandExecuted?: string;
  error?: string;
}

export class PowerManager {
  /**
   * Triggers system shutdown with an optional grace period (default 60 seconds).
   * On Windows, provides a cancel command `shutdown /a`.
   */
  public static async shutdown(graceSeconds = 60): Promise<PowerExecutionResult> {
    const isWindows = process.platform === 'win32';
    const isMac = process.platform === 'darwin';

    let cmd: string;
    if (isWindows) {
      cmd = `shutdown /s /t ${Math.max(0, graceSeconds)} /c "TurboGet: Todas las descargas completadas. El equipo se apagara en ${graceSeconds} segundos."`;
    } else if (isMac) {
      cmd = `osascript -e 'tell app "System Events" to shut down'`;
    } else {
      cmd = `shutdown -h +${Math.ceil(graceSeconds / 60)}`;
    }

    try {
      await execAsync(cmd);
      return { success: true, action: 'shutdown', commandExecuted: cmd };
    } catch (err: any) {
      return { success: false, action: 'shutdown', error: err.message };
    }
  }

  /**
   * Aborts a pending scheduled shutdown.
   */
  public static async cancelShutdown(): Promise<PowerExecutionResult> {
    const isWindows = process.platform === 'win32';
    const cmd = isWindows ? 'shutdown /a' : 'shutdown -c';

    try {
      await execAsync(cmd);
      return { success: true, action: 'none', commandExecuted: cmd };
    } catch (err: any) {
      return { success: false, action: 'none', error: err.message };
    }
  }

  /**
   * Suspends / sleeps the system.
   */
  public static async sleep(): Promise<PowerExecutionResult> {
    const isWindows = process.platform === 'win32';
    const isMac = process.platform === 'darwin';

    let cmd: string;
    if (isWindows) {
      // Standby / sleep mode on Windows
      cmd = 'rundll32.exe powrprof.dll,SetSuspendState 0,1,0';
    } else if (isMac) {
      cmd = `osascript -e 'tell app "System Events" to sleep'`;
    } else {
      cmd = 'systemctl suspend || pm-suspend';
    }

    try {
      await execAsync(cmd);
      return { success: true, action: 'sleep', commandExecuted: cmd };
    } catch (err: any) {
      return { success: false, action: 'sleep', error: err.message };
    }
  }

  /**
   * Hibernates the system to disk.
   */
  public static async hibernate(): Promise<PowerExecutionResult> {
    const isWindows = process.platform === 'win32';
    let cmd = isWindows ? 'shutdown /h' : 'systemctl hibernate || pm-hibernate';

    try {
      await execAsync(cmd);
      return { success: true, action: 'hibernate', commandExecuted: cmd };
    } catch (err: any) {
      return { success: false, action: 'hibernate', error: err.message };
    }
  }

  /**
   * Executes a user custom command (e.g. Antivirus scanner, post-processing script).
   * Supports placeholder tokens:
   *  - %FILE%: Full path to downloaded file
   *  - %DIR%: Directory of the file
   *  - %NAME%: Base name of the file
   */
  public static async executeCustomCommand(
    commandTemplate: string,
    fileInfo: { filePath: string; saveDir: string; fileName: string }
  ): Promise<PowerExecutionResult> {
    if (!commandTemplate || !commandTemplate.trim()) {
      return { success: true, action: 'run_command' };
    }

    // Sanitize quotes in paths for CLI execution
    const safePath = fileInfo.filePath.replace(/"/g, '\\"');
    const safeDir = fileInfo.saveDir.replace(/"/g, '\\"');
    const safeName = fileInfo.fileName.replace(/"/g, '\\"');

    const rendered = commandTemplate
      .replace(/%FILE%/gi, `"${safePath}"`)
      .replace(/%DIR%/gi, `"${safeDir}"`)
      .replace(/%NAME%/gi, `"${safeName}"`);

    try {
      await execAsync(rendered);
      return { success: true, action: 'run_command', commandExecuted: rendered };
    } catch (err: any) {
      return { success: false, action: 'run_command', error: err.message };
    }
  }

  /**
   * High-level action dispatcher.
   */
  public static async executeAction(
    action: PowerActionType,
    options?: {
      commandTemplate?: string;
      fileInfo?: { filePath: string; saveDir: string; fileName: string };
      graceSeconds?: number;
      onExitApp?: () => void;
    }
  ): Promise<PowerExecutionResult> {
    switch (action) {
      case 'shutdown':
        return this.shutdown(options?.graceSeconds ?? 60);
      case 'sleep':
        return this.sleep();
      case 'hibernate':
        return this.hibernate();
      case 'exit':
        if (options?.onExitApp) options.onExitApp();
        return { success: true, action: 'exit' };
      case 'run_command':
        if (options?.commandTemplate && options.fileInfo) {
          return this.executeCustomCommand(options.commandTemplate, options.fileInfo);
        }
        return { success: true, action: 'run_command' };
      case 'none':
      default:
        return { success: true, action: 'none' };
    }
  }
}
