import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { UpdateController, type UpdateState, type UpdaterLike } from './update-controller';
import { DAY_MS } from './update-policy';

const NOW = Date.UTC(2026, 10, 30, 9);
const html = '<h3>Added</h3><ul><li>check for updates by hand</li></ul>';

/** A stand-in for electron-updater: emits the same events, in the same order. */
class FakeUpdater extends EventEmitter implements UpdaterLike {
  allowPrerelease = false;
  allowDowngrade = false;
  autoDownload = true;
  autoInstallOnAppQuit = true;
  latest: string | null = '1.4.0';
  checkError: Error | null = null;
  downloadError: Error | null = null;
  checks = 0;
  downloads = 0;
  installs = 0;
  seen: { allowPrerelease: boolean; autoDownload: boolean }[] = [];
  async checkForUpdates() {
    this.checks++;
    this.seen.push({ allowPrerelease: this.allowPrerelease, autoDownload: this.autoDownload });
    if (this.checkError) {
      this.emit('error', this.checkError);
      throw this.checkError;
    }
    const updateInfo = { version: this.latest ?? '1.3.0', releaseNotes: html };
    if (!this.latest) return { isUpdateAvailable: false, updateInfo };
    this.emit('update-available', updateInfo);
    if (this.autoDownload) void this.downloadUpdate();
    return { isUpdateAvailable: true, updateInfo };
  }
  async downloadUpdate() {
    this.downloads++;
    if (this.downloadError) {
      this.emit('error', this.downloadError);
      throw this.downloadError;
    }
    for (const percent of [10.2, 10.7, 55.5, 100]) this.emit('download-progress', { percent });
    this.emit('update-downloaded', { version: this.latest, releaseNotes: html });
    await new Promise((r) => setImmediate(r));
    return [];
  }
  quitAndInstall() {
    this.installs++;
  }
}

function setup(
  over: { autoUpdate?: boolean; betaUpdates?: boolean; lastCheck?: number; backup?: () => Promise<unknown> } = {},
) {
  const updater = new FakeUpdater();
  const states: UpdateState[] = [];
  const readies: unknown[] = [];
  const backups: number[] = [];
  let lastCheck = over.lastCheck;
  const c = new UpdateController({
    updater,
    prefs: async () => ({ autoUpdate: over.autoUpdate ?? true, betaUpdates: over.betaUpdates ?? false }),
    backup: over.backup ?? (async () => backups.push(1)),
    lastCheck: () => lastCheck,
    setLastCheck: (t) => (lastCheck = t),
    onState: (s) => states.push(s),
    onReady: (r) => readies.push(r),
    now: () => NOW,
    log: () => {},
  });
  return { c, updater, states, readies, backups, lastCheck: () => lastCheck };
}
const settle = () => new Promise((r) => setImmediate(r));

test('"Check now" finds an update and asks before downloading anything', async () => {
  const { c, updater, states } = setup();
  const s = await c.checkNow();
  assert.deepEqual(s, {
    kind: 'available',
    version: '1.4.0',
    notes: { added: ['Check for updates by hand'], fixed: [] },
  });
  assert.equal(updater.downloads, 0);
  assert.equal(updater.seen[0]!.autoDownload, false);
  assert.deepEqual(
    states.map((x) => x.kind),
    ['checking', 'available'],
  );
});

test('"Download" shows whole-percent progress, backs up, then waits for "Restart now"', async () => {
  const { c, updater, states, readies, backups } = setup();
  await c.checkNow();
  await c.download();
  await settle();
  assert.deepEqual(
    states.filter((x) => x.kind === 'downloading').map((x) => (x as { percent: number }).percent),
    [0, 10, 55, 100],
  );
  assert.equal(c.state().kind, 'ready');
  assert.equal(backups.length, 1);
  assert.equal(readies.length, 1);
  assert.equal(updater.installs, 0, 'never restarts by itself');
  assert.equal(await c.install(), true);
  assert.equal(backups.length, 2, 'backs up again right before installing');
  assert.equal(updater.installs, 1);
});

test('"Check now" says when LernLab is up to date, and remembers when it looked', async () => {
  const { c, updater, lastCheck } = setup();
  updater.latest = null;
  assert.deepEqual(await c.checkNow(), { kind: 'current', lastCheck: NOW });
  assert.equal(lastCheck(), NOW);
});

test('"Check now" works with automatic updates off and ignores the once-a-day limit', async () => {
  const { c, updater } = setup({ autoUpdate: false, lastCheck: NOW - 60_000 });
  assert.equal((await c.checkNow()).kind, 'available');
  assert.equal(updater.checks, 1);
});

test('the beta setting decides whether pre-releases are offered', async () => {
  const a = setup({ betaUpdates: true });
  await a.c.checkNow();
  assert.equal(a.updater.seen[0]!.allowPrerelease, true);
  const b = setup();
  await b.c.checkNow();
  assert.equal(b.updater.seen[0]!.allowPrerelease, false);
  assert.equal(b.updater.allowDowngrade, false);
});

test('the daily check keeps working as before: once a day, only when on, downloads by itself', async () => {
  const off = setup({ autoUpdate: false });
  await off.c.autoCheck();
  assert.equal(off.updater.checks, 0);

  const recent = setup({ lastCheck: NOW - DAY_MS / 2 });
  await recent.c.autoCheck();
  assert.equal(recent.updater.checks, 0);

  const { c, updater, backups } = setup({ lastCheck: NOW - DAY_MS });
  await c.autoCheck();
  await settle();
  assert.equal(updater.seen[0]!.autoDownload, true);
  assert.equal(c.state().kind, 'ready');
  assert.equal(backups.length, 1, 'backup taken when the download finishes');
  assert.equal(updater.installs, 0);
});

test('failed checks and downloads show an error, and "Check now" can try again', async () => {
  const { c, updater } = setup();
  updater.checkError = new Error('net::ERR_INTERNET_DISCONNECTED');
  assert.deepEqual(await c.checkNow(), { kind: 'error', step: 'check', lastCheck: NOW });
  updater.checkError = null;
  await c.checkNow();
  updater.downloadError = new Error('sha512 checksum mismatch');
  assert.equal((await c.download()).kind, 'error');
  assert.equal((c.state() as { step: string }).step, 'download');
  assert.equal(updater.installs, 0);
  assert.equal((await c.checkNow()).kind, 'available');
});

test('no install without a ready update, and none when the backup fails', async () => {
  const { c, updater } = setup();
  assert.equal(await c.install(), false);
  await c.checkNow();
  assert.equal(await c.install(), false, 'available is not downloaded yet');

  let fail = false;
  const b = setup({ backup: async () => (fail ? Promise.reject(new Error('disk full')) : 1) });
  await b.c.checkNow();
  await b.c.download();
  await settle();
  fail = true;
  assert.equal(await b.c.install(), false);
  assert.equal(b.updater.installs, 0);
  assert.deepEqual(b.c.state(), { kind: 'error', step: 'install' });
  assert.equal(updater.installs, 0);
});

test('a second click while checking or downloading does nothing', async () => {
  const { c, updater } = setup();
  const first = c.checkNow();
  const second = c.checkNow();
  await Promise.all([first, second]);
  assert.equal(updater.checks, 1);
  const d1 = c.download();
  const d2 = c.download();
  await Promise.all([d1, d2]);
  assert.equal(updater.downloads, 1);
  assert.equal((await c.checkNow()).kind, 'ready', 'a ready update is not checked again');
});

test('builds that cannot update themselves say so and never go online', async () => {
  const c = new UpdateController({
    updater: null,
    unsupported: 'mac',
    prefs: async () => ({ autoUpdate: true, betaUpdates: false }),
    backup: async () => {},
    lastCheck: () => undefined,
    setLastCheck: () => assert.fail('no check'),
    onState: () => {},
    onReady: () => {},
  });
  assert.deepEqual(await c.checkNow(), { kind: 'unsupported', reason: 'mac' });
  assert.equal((await c.download()).kind, 'unsupported');
  assert.equal(await c.install(), false);
});
