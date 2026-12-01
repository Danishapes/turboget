// Prints the Linux installation guide to PDF with Electron. Called by scripts/package-linux.mjs:
//   electron --no-sandbox --ozone-platform=headless guide-to-pdf.cjs <input.html> <output.pdf> <version>
const { app, BrowserWindow, Menu } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const [input, output, version] = process.argv.slice(-3);

app
  .whenReady()
  .then(async () => {
    // Without a display (headless ozone) the default GTK menu bar makes Electron segfault
    // as soon as a window is created.
    Menu.setApplicationMenu(null);
    const win = new BrowserWindow({ show: false, width: 900, height: 1200 });
    await win.loadFile(path.resolve(input));
    const pdf = await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { top: 0.55, bottom: 0.6, left: 0.6, right: 0.6 },
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate:
        '<div style="width:100%;font-size:7.5px;color:#8a94a3;text-align:center;font-family:sans-serif">' +
        `TurboGet ${version} para Linux · Guía de instalación · <span class="pageNumber"></span>/<span class="totalPages"></span></div>`,
    });
    fs.writeFileSync(path.resolve(output), pdf);
    app.exit(0);
  })
  .catch((err) => {
    console.error(err);
    app.exit(1);
  });
