// The update flow behind Settings → Updates and the daily check. No Electron imports: the updater is
// passed in, so the whole flow (check, ask, download, ask, restart) is tested with a fake (update-controller.test.ts).
//
// Two ways in:
// - the daily check (only when "Update automatically" is on) downloads in the background, as before;
// - "Check now" (always allowed) only looks. Downloading waits for the user's "Download", and installing
//   for "Restart now" or a normal quit. A backup of the database is taken before anything is installed.
import { readyUpdate, shouldCheck, updaterOptions, type ReadyUpdate, type UpdatePrefs } from './update-policy';

type Info = Parameters<typeof readyUpdate>[0];

/** The part of electron-updater's AppUpdater this flow uses. */
export interface UpdaterLike {
  allowPrerelease: boolean;
  allowDowngrade: boolean;
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: 'update-available' | 'update-downloaded', cb: (info: Info) => void): unknown;
  on(event: 'download-progress', cb: (p: { percent: number }) => void): unknown;
  on(event: 'error', cb: (e: Error) => void): unknown;
  checkForUpdates(): Promise<{ isUpdateAvailable?: boolean; updateInfo: Info } | null>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(): void;
}

/** Everything Settings shows. Error details stay in the log: the window only learns which step failed. */
export type UpdateState =
  | { kind: 'unsupported'; reason: 'mac' | 'dev' }
  | { kind: 'idle'; lastCheck?: number }
  | { kind: 'checking' }
  | { kind: 'current'; lastCheck: number }
  | { kind: 'available'; version: string; notes: ReadyUpdate['notes'] }
  | { kind: 'downloading'; version: string; percent: number }
  | { kind: 'ready'; version: string; notes: ReadyUpdate['notes'] }
  | { kind: 'error'; step: 'check' | 'download' | 'install'; lastCheck?: number };

type Deps = {
  /** null when this build can't update itself: macOS (unsigned, docs/CODE_SIGNING.md) or not packaged. */
  updater: UpdaterLike | null;
  unsupported?: 'mac' | 'dev';
  prefs: () => Promise<UpdatePrefs>;
  backup: () => Promise<unknown>;
  lastCheck: () => number | undefined;
  setLastCheck: (time: number) => void;
  /** Tell the window: every state change, and the ready update for the note on Home. */
  onState: (s: UpdateState) => void;
  onReady: (r: ReadyUpdate) => void;
  now?: () => number;
  log?: (msg: string) => void;
};

const BUSY = new Set<UpdateState['kind']>(['checking', 'downloading']);

export class UpdateController {
  private s: UpdateState;
  private readyInfo: ReadyUpdate | null = null;
  private available: Info | null = null;
  /** A check is under way (set before the settings are read, so a double click checks once). */
  private looking = false;
  private readonly now: () => number;
  private readonly log: (msg: string) => void;

  constructor(private readonly deps: Deps) {
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? ((m) => console.error(m));
    this.s = deps.updater
      ? { kind: 'idle', lastCheck: deps.lastCheck() }
      : { kind: 'unsupported', reason: deps.unsupported ?? 'dev' };
    const u = deps.updater;
    if (!u) return;
    u.on('update-available', (info) => {
      this.available = info;
      // The daily check downloads on its own; a manual check stops here and asks.
      if (u.autoDownload) this.set({ kind: 'downloading', version: info.version, percent: 0 });
      else this.set({ kind: 'available', version: info.version, notes: readyUpdate(info).notes });
    });
    u.on('download-progress', (p) => {
      if (this.s.kind !== 'downloading') return;
      // Whole percents only: a few dozen messages per download, not hundreds.
      const percent = Math.max(0, Math.min(100, Math.floor(p.percent)));
      if (percent !== this.s.percent) this.set({ ...this.s, percent });
    });
    u.on('update-downloaded', (info) => void this.downloaded(info));
    u.on('error', (e) => this.fail(e));
  }

  state(): UpdateState {
    return this.s;
  }

  /** The downloaded update waiting for a restart (the note on Home). */
  ready(): ReadyUpdate | null {
    return this.readyInfo;
  }

  /** The daily check: only with "Update automatically" on, at most once a day, downloads by itself. */
  async autoCheck(): Promise<void> {
    const u = this.deps.updater;
    if (!u || this.looking || this.readyInfo || BUSY.has(this.s.kind) || this.s.kind === 'available') return;
    this.looking = true;
    try {
      const prefs = await this.deps.prefs();
      const now = this.now();
      if (!shouldCheck(prefs, this.deps.lastCheck(), now)) return;
      await this.run(prefs, true, now);
    } catch (e) {
      this.fail(e);
    } finally {
      this.looking = false;
    }
  }

  /** "Check now": looks right away, whatever the settings, and never downloads without asking. */
  async checkNow(): Promise<UpdateState> {
    const u = this.deps.updater;
    if (!u || this.looking || this.readyInfo || BUSY.has(this.s.kind)) return this.s;
    this.looking = true;
    try {
      await this.run(await this.deps.prefs(), false, this.now());
    } catch (e) {
      this.fail(e);
    } finally {
      this.looking = false;
    }
    return this.s;
  }

  /** "Download": only after a check found an update. */
  async download(): Promise<UpdateState> {
    const u = this.deps.updater;
    if (!u || this.s.kind !== 'available' || !this.available) return this.s;
    this.set({ kind: 'downloading', version: this.available.version, percent: 0 });
    try {
      await u.downloadUpdate();
    } catch (e) {
      this.fail(e);
    }
    return this.s;
  }

  /** "Restart now": back up, then quit and install. Nothing happens unless an update is ready. */
  async install(): Promise<boolean> {
    const u = this.deps.updater;
    if (!u || !this.readyInfo) return false;
    try {
      await this.deps.backup();
    } catch (e) {
      // No backup, no install: the update stays ready and installs on the next normal quit.
      this.log(`Backup before update failed: ${(e as Error)?.message ?? e}`);
      this.set({ kind: 'error', step: 'install' });
      return false;
    }
    u.quitAndInstall();
    return true;
  }

  private async run(prefs: UpdatePrefs, auto: boolean, now: number) {
    const u = this.deps.updater!;
    // Beta setting respected either way; a manual check only looks.
    Object.assign(u, updaterOptions(prefs), auto ? {} : { autoDownload: false });
    this.deps.setLastCheck(now);
    this.set({ kind: 'checking' });
    const res = await u.checkForUpdates();
    // 'update-available' has already moved the state on; anything else means this version is the newest.
    if (this.s.kind === 'checking' && !res?.isUpdateAvailable) this.set({ kind: 'current', lastCheck: now });
  }

  private async downloaded(info: Info) {
    // Installing also happens on a normal quit, so take the backup now as well.
    await this.deps.backup().catch((e: unknown) => this.log(`Backup failed: ${(e as Error)?.message ?? e}`));
    this.readyInfo = readyUpdate(info);
    this.set({ kind: 'ready', ...this.readyInfo });
    this.deps.onReady(this.readyInfo);
  }

  private fail(e: unknown) {
    this.log(`Update failed: ${(e as Error)?.message ?? e}`);
    // An error from the background (e.g. a dropped download) never hides an update that is ready, and
    // electron-updater reports one failure twice (event and rejected promise): keep the first.
    if (this.readyInfo || this.s.kind === 'error') return;
    const step = this.s.kind === 'downloading' ? 'download' : 'check';
    this.set({ kind: 'error', step, lastCheck: this.deps.lastCheck() });
  }

  private set(s: UpdateState) {
    this.s = s;
    this.deps.onState(s);
  }
}
