// Renders build/icon.svg -> build/icon.png (512) and build/tray.svg -> build/tray.png (32).
//   env -u ELECTRON_RUN_AS_NODE npx electron scripts/icon.cjs
const { app, BrowserWindow } = require('electron');
app.on('window-all-closed', () => {});
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'build');

async function render(svgFile, size, out) {
  const svg = fs.readFileSync(path.join(dir, svgFile), 'utf8');
  const px = Math.max(size, 256); // tiny offscreen windows don't paint; render big, scale down
  const win = new BrowserWindow({ width: px, height: px, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  const tmp = path.join(require('node:os').tmpdir(), `scrawl-icon-${size}.html`);
  fs.writeFileSync(tmp, `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${px}" height="${px}" `)}</body></html>`);
  await win.loadFile(tmp);
  await new Promise((r) => setTimeout(r, 300));
  const img = (await win.webContents.capturePage()).resize({ width: size, height: size, quality: 'best' });
  fs.writeFileSync(path.join(dir, out), img.toPNG());
  win.destroy();
}

app.whenReady().then(async () => {
  try {
    await render('icon.svg', 512, 'icon.png');
    await render('tray.svg', 32, 'tray.png');
    console.log('icons written');
  } catch (err) {
    console.error(err);
  }
  app.quit();
});
