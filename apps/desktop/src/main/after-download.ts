import * as path from 'node:path';
import { Notification } from 'electron';
import { PowerManager } from '@turboget/engine';

/**
 * Runs the user's command (an antivirus scan, a script...) on every finished file.
 * %FILE%, %DIR% and %NAME% are replaced by the file's path, folder and name.
 * A command that fails (an antivirus usually exits with an error code when it finds something)
 * is reported with a notification so it never goes unnoticed.
 */
export async function runAfterDownloadCommand(
  template: string,
  filePath: string,
  log: (msg: string) => void
): Promise<void> {
  if (!template.trim()) return;
  const fileName = path.basename(filePath);
  const result = await PowerManager.executeCustomCommand(template, {
    filePath,
    saveDir: path.dirname(filePath),
    fileName,
  });
  if (result.success) {
    log(`Comando tras la descarga ejecutado: ${result.commandExecuted ?? template}`);
    return;
  }
  log(`Comando tras la descarga con error (${fileName}): ${result.error}`);
  if (Notification.isSupported()) {
    new Notification({
      title: 'El comando tras la descarga avisó de un problema',
      body: `${fileName}: el comando terminó con error. Revisa el archivo antes de abrirlo.`,
    }).show();
  }
}
