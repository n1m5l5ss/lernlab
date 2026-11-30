// Updates from GitHub Releases (electron-updater). With "Update automatically" on, LernLab checks at most
// once a day, downloads in the background and installs when the app quits. Settings → Updates checks by hand
// and asks before downloading and before restarting (update-controller.ts). The window shows a calm
// "Restart to update" note on Home, never during a session. The database is backed up before installing.
import { app, ipcMain, type BrowserWindow, type WebFrameMain } from 'electron';
// Deep imports on purpose: the package's main entry also bundles MacUpdater, which runs a local HTTP
// server. macOS updates need a signed app first (#39), so the Mac build doesn't update itself yet.
import type { AppUpdater } from 'electron-updater/out/AppUpdater';
import { AppImageUpdater } from 'electron-updater/out/AppImageUpdater';
import { DebUpdater } from 'electron-updater/out/DebUpdater';
import { NsisUpdater } from 'electron-updater/out/NsisUpdater';
import { DAY_MS, FIRST_CHECK_DELAY_MS, type UpdatePrefs } from './update-policy';
import { UpdateController } from './update-controller';

function createUpdater(): AppUpdater | null {
  if (process.platform === 'win32') return new NsisUpdater();
  if (process.platform === 'linux') return process.env.APPIMAGE ? new AppImageUpdater() : new DebUpdater();
  return null;
}

type Deps = {
  /** Only LernLab's own page may ask about, download or install updates. */
  trusted: (frame: WebFrameMain | null) => boolean;
  window: () => BrowserWindow | null;
  /** The user's update settings, read from the data process. */
  prefs: () => Promise<UpdatePrefs>;
  /** Back up the database; resolves when the copy is written. */
  backup: () => Promise<unknown>;
  lastCheck: () => number | undefined;
  setLastCheck: (time: number) => void;
};

export function setupUpdates(deps: Deps) {
  // Unpackaged (npm run desktop) there is nothing to update; the Mac build can't install updates (#39).
  const updater = app.isPackaged ? createUpdater() : null;
  if (updater) updater.logger = null;
  const send = (channel: string, value: unknown) => deps.window()?.webContents.send(channel, value);
  const updates = new UpdateController({
    updater,
    unsupported: app.isPackaged ? 'mac' : 'dev',
    prefs: deps.prefs,
    backup: deps.backup,
    lastCheck: deps.lastCheck,
    setLastCheck: deps.setLastCheck,
    onState: (s) => send('lernlab:update-state', s),
    onReady: (r) => send('lernlab:update-ready', r),
  });

  // The window asks; it never passes a URL, a version or a file. Untrusted frames get nothing.
  ipcMain.handle('lernlab:update-status', (e) => (deps.trusted(e.senderFrame) ? updates.ready() : null));
  ipcMain.handle('lernlab:update-state', (e) => (deps.trusted(e.senderFrame) ? updates.state() : null));
  ipcMain.handle('lernlab:update-check', (e) => (deps.trusted(e.senderFrame) ? updates.checkNow() : null));
  ipcMain.handle('lernlab:update-download', (e) => (deps.trusted(e.senderFrame) ? updates.download() : null));
  ipcMain.handle('lernlab:update-install', (e) => (deps.trusted(e.senderFrame) ? updates.install() : false));

  if (!updater) return;
  const check = () => void updates.autoCheck();
  setTimeout(check, FIRST_CHECK_DELAY_MS);
  // Apps left open for days still look once a day.
  setInterval(check, DAY_MS / 4).unref();
}
