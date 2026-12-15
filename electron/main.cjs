// Desktop shell: a dedicated GPU-accelerated window that serves the built web app (dist/) over app://
// so fetch() works for the race data, models and audio. Updates come from the private GitHub repo
// through the GitHub CLI (`gh`), which carries the user's own sign-in.
const { app, BrowserWindow, Menu, dialog, protocol, net, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile, spawn } = require('child_process');
const { pathToFileURL } = require('url');

const REPO = '4d1t-Codezz/race-replay-3d';
const DIST = path.join(__dirname, '..', 'dist');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('force_high_performance_gpu'); // discrete GPU on dual-GPU machines
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// ---------- Updates via gh ----------
const GH_PATHS = process.platform === 'win32'
  ? ['gh', 'C:\\Program Files\\GitHub CLI\\gh.exe']
  : ['/opt/homebrew/bin/gh', '/usr/local/bin/gh', 'gh'];
const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { timeout: 120000, maxBuffer: 1 << 20 }, (e, out) => (e ? rej(e) : res(out))));
async function findGh() { for (const p of GH_PATHS) { try { await run(p, ['--version']); return p; } catch {} } return null; }
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

async function checkForUpdate(win) {
  if (!app.isPackaged) return;
  const gh = await findGh(); if (!gh) return;
  let tag; try { tag = (await run(gh, ['release', 'view', '--repo', REPO, '--json', 'tagName', '-q', '.tagName'])).trim(); } catch { return; }
  const latest = tag.replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(latest) || !newer(latest, app.getVersion())) return;
  const { response } = await dialog.showMessageBox(win, { type: 'info', buttons: ['Update now', 'Later'], defaultId: 0, cancelId: 1,
    message: `Race Replay 3D ${latest} is out`, detail: `You have ${app.getVersion()}. The app closes, installs the update and reopens.` });
  if (response !== 0) return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rr3d-update-'));
  try {
    if (process.platform === 'darwin') {
      const asset = `Race-Replay-3D-mac-${process.arch === 'arm64' ? 'arm64' : 'x64'}.zip`;
      await run(gh, ['release', 'download', tag, '--repo', REPO, '--pattern', asset, '--dir', tmp]);
      const out = path.join(tmp, 'new');
      await run('/usr/bin/ditto', ['-x', '-k', path.join(tmp, asset), out]);
      const fresh = path.join(out, 'Race Replay 3D.app'); if (!fs.existsSync(fresh)) throw new Error('update archive looks wrong');
      const appPath = path.resolve(process.execPath, '../../..'), q = (s) => `'${s.replace(/'/g, `'\\''`)}'`, sh = path.join(tmp, 'swap.sh');
      fs.writeFileSync(sh, `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done\nrm -rf ${q(appPath + '.new')} && /usr/bin/ditto ${q(fresh)} ${q(appPath + '.new')} && rm -rf ${q(appPath)} && mv ${q(appPath + '.new')} ${q(appPath)}\n/usr/bin/xattr -cr ${q(appPath)} 2>/dev/null\nopen ${q(appPath)}\nrm -rf ${q(tmp)}\n`);
      spawn('/bin/bash', [sh], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'win32') {
      await run(gh, ['release', 'download', tag, '--repo', REPO, '--pattern', 'Race-Replay-3D-Setup.exe', '--dir', tmp]);
      const setup = path.join(tmp, 'Race-Replay-3D-Setup.exe');
      const ps = `Start-Sleep -Seconds 2; Start-Process -FilePath '${setup.replace(/'/g, "''")}' -ArgumentList '/S' -Wait; Start-Process -FilePath '${process.execPath.replace(/'/g, "''")}'`;
      spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { detached: true, stdio: 'ignore' }).unref();
    } else return;
    app.quit();
  } catch (e) {
    const { response: r2 } = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Open release page', 'Close'], message: 'The update could not be installed automatically', detail: String(e.message || e) });
    if (r2 === 0) shell.openExternal(`https://github.com/${REPO}/releases/latest`);
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1600, height: 900, minWidth: 960, minHeight: 600, backgroundColor: '#05070b', title: 'Race Replay 3D', show: false, autoHideMenuBar: true,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); setTimeout(() => checkForUpdate(win), 4000); });
  win.loadURL('app://race/index.html');
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  });
}

const isMac = process.platform === 'darwin';
Menu.setApplicationMenu(isMac ? Menu.buildFromTemplate([{ role: 'appMenu' }, { label: 'View', submenu: [{ role: 'togglefullscreen' }] }, { role: 'windowMenu' }]) : null);

app.whenReady().then(() => {
  // Serve dist/ only; refuse anything that would escape it.
  protocol.handle('app', (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '');
    const file = path.normalize(path.join(DIST, rel || 'index.html'));
    if (!file.startsWith(DIST + path.sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  createWindow();
});
app.on('window-all-closed', () => app.quit());
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
