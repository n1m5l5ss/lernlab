// Settings → Updates in every state, rendered to HTML (no DOM, no Electron).
// Written without JSX so the hard-coded-text check in i18n.test.ts never mistakes test strings for UI text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import './i18n';
import { UpdatePanelView } from './UpdatePanel';
import type { UpdateState } from './bridge';
import { RELEASES_URL } from './about';
import { UPDATES_HASH, routeFromHash } from './routes';

const noop = () => {};
const render = (state: UpdateState, extra: { restarting?: boolean; version?: string } = {}) =>
  renderToStaticMarkup(h(UpdatePanelView, { state, onCheck: noop, onDownload: noop, onInstall: noop, ...extra }));
const notes = { added: ['Check for updates by hand'], fixed: [] };
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

test('before any check: the version you have and a "Check now" button', () => {
  const html = render({ kind: 'idle' }, { version: '1.3.0' });
  assert.match(text(html), /You have LernLab 1\.3\.0\./);
  assert.match(text(html), /hasn't looked for a new version yet/);
  assert.deepEqual(buttons(html), ['Check now']);
});

test('state changes are announced through one polite live region', () => {
  const html = render({ kind: 'checking' });
  assert.match(html, /<div role="status" aria-live="polite"[^>]*><span>Looking for a new version…<\/span>/);
  // Still focusable while looking, but marked as unavailable.
  assert.match(html, /<button aria-disabled="true"[^>]*>Check now<\/button>/);
  assert.equal((html.match(/aria-live/g) ?? []).length, 1);
});

test('up to date: says so, with when it last looked', () => {
  const html = text(render({ kind: 'current', lastCheck: Date.UTC(2026, 10, 30, 9) }));
  assert.match(html, /You have the newest version\./);
  assert.match(html, /Last checked .*2026/);
});

test('an update is available: the version, what is in it, and a question before downloading', () => {
  const html = render({ kind: 'available', version: '1.4.0', notes });
  assert.match(text(html), /LernLab 1\.4\.0 is available\. Download it now\?/);
  assert.match(text(html), /Check for updates by hand/);
  assert.deepEqual(buttons(html), ['Download', 'Check now']);
  assert.match(html, /class="btn primary"[^>]*>Download/);
});

test('downloading: a labelled progress bar, outside the live region, and no buttons', () => {
  const html = render({ kind: 'downloading', version: '1.4.0', percent: 42 });
  assert.match(text(html), /Downloading LernLab 1\.4\.0…/);
  assert.match(html, /role="progressbar" aria-label="Download progress"[^>]*aria-valuenow="42" aria-valuetext="42%"/);
  assert.doesNotMatch(html.slice(html.indexOf('aria-live'), html.indexOf('</div>')), /progressbar/);
  assert.deepEqual(buttons(html), []);
});

test('ready: asks before restarting, and says it also installs on the next close', () => {
  const html = render({ kind: 'ready', version: '1.4.0', notes });
  assert.match(text(html), /ready to install\. Restart now to install it, or keep going/);
  assert.deepEqual(buttons(html), ['Restart now']);
  assert.deepEqual(buttons(render({ kind: 'ready', version: '1.4.0', notes }, { restarting: true })), ['Restarting…']);
});

test('errors say which step failed and offer to try again', () => {
  assert.match(text(render({ kind: 'error', step: 'check' })), /couldn't look for updates.*internet connection/);
  assert.deepEqual(buttons(render({ kind: 'error', step: 'check' })), ['Try again']);
  assert.match(text(render({ kind: 'error', step: 'download' })), /download didn't finish\. Nothing was changed/);
  const install = render({ kind: 'error', step: 'install' });
  assert.match(text(install), /couldn't back up your data, so it didn't restart/);
  assert.deepEqual(buttons(install), ['Restart now']);
});

test('the Mac build links to the newest release; dev builds just explain', () => {
  const mac = render({ kind: 'unsupported', reason: 'mac' });
  assert.match(text(mac), /On a Mac, LernLab can't install updates by itself yet/);
  assert.ok(mac.includes(`href="${RELEASES_URL}"`));
  assert.match(mac, /rel="noreferrer"/);
  assert.deepEqual(buttons(mac), []);
  assert.match(text(render({ kind: 'unsupported', reason: 'dev' })), /Updates work in the installed app\./);
});

test('Help → Check for Updates… opens Settings', () => {
  assert.equal(routeFromHash(UPDATES_HASH), 'settings');
});
