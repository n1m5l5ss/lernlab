// Settings → Updates: look for a new version by hand, then download and restart only when the user says so.
// The flow itself lives in the main process (electron/update-controller.ts); this shows where it is.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UpdateState } from './bridge';
import { Button, ProgressBar } from './components';
import { formatDate, formatPercent } from './i18n';
import { RELEASES_URL } from './about';
import { UPDATES_HASH } from './routes';
import { ReleaseNoteList } from './WhatsNew';

type Actions = { onCheck: () => void; onDownload: () => void; onInstall: () => void };

/** What the user sees for each state. Pure, so it renders in tests without Electron (UpdatePanel.test.ts). */
export function UpdatePanelView({
  state,
  version,
  restarting = false,
  onCheck,
  onDownload,
  onInstall,
}: { state: UpdateState; version?: string; restarting?: boolean } & Actions) {
  const { t } = useTranslation();
  const lastCheck = 'lastCheck' in state ? state.lastCheck : undefined;
  const checking = state.kind === 'checking';
  const canCheck = !['unsupported', 'downloading', 'ready'].includes(state.kind);
  const notes = state.kind === 'available' || state.kind === 'ready' ? state.notes : null;

  let message: string;
  let detail: string | null = null;
  switch (state.kind) {
    case 'unsupported':
      message = t(`settings.updates.unsupported.${state.reason}`);
      break;
    case 'idle':
      message = lastCheck ? t('settings.updates.lastCheck', { date: when(lastCheck) }) : t('settings.updates.never');
      break;
    case 'checking':
      message = t('settings.updates.checking');
      break;
    case 'current':
      message = t('settings.updates.current');
      detail = t('settings.updates.lastCheck', { date: when(state.lastCheck) });
      break;
    case 'available':
      message = t('settings.updates.available', { version: state.version });
      detail = t('settings.updates.availableAsk');
      break;
    case 'downloading':
      message = t('settings.updates.downloading', { version: state.version });
      break;
    case 'ready':
      message = t('settings.updates.ready', { version: state.version });
      detail = t('settings.updates.readyAsk');
      break;
    case 'error':
      message = t(`settings.updates.error.${state.step}`);
      break;
  }

  return (
    <div className="settings-block update-panel">
      {version && <span className="settings-label">{t('settings.updates.youHave', { version })}</span>}
      {/* Spoken once per change of state; the progress bar below is not a live region, so no percent chatter. */}
      <div role="status" aria-live="polite" className="update-panel-status">
        <span>{message}</span>
        {detail && <span className="settings-hint">{detail}</span>}
      </div>
      {state.kind === 'downloading' && (
        <ProgressBar
          value={state.percent}
          max={100}
          label={t('settings.updates.progress')}
          valueText={formatPercent(state.percent / 100)}
        />
      )}
      {notes && notes.added.length + notes.fixed.length > 0 && (
        <details className="update-notes">
          <summary>{t('update.notes')}</summary>
          <ReleaseNoteList notes={notes} compact />
        </details>
      )}
      <div className="settings-actions">
        {state.kind === 'available' && (
          <Button variant="primary" onClick={onDownload} data-update-action="">
            {t('settings.updates.download')}
          </Button>
        )}
        {(state.kind === 'ready' || (state.kind === 'error' && state.step === 'install')) && (
          <Button variant="primary" onClick={onInstall} disabled={restarting} data-update-action="">
            {restarting ? t('update.restarting') : t('update.restart')}
          </Button>
        )}
        {canCheck && !(state.kind === 'error' && state.step === 'install') && (
          // aria-disabled, not disabled: the button keeps focus while LernLab looks.
          <Button
            variant={state.kind === 'available' ? 'default' : 'primary'}
            aria-disabled={checking || undefined}
            onClick={() => !checking && onCheck()}
            data-update-check=""
          >
            {state.kind === 'error' ? t('settings.updates.retry') : t('settings.updates.check')}
          </Button>
        )}
        {state.kind === 'unsupported' && state.reason === 'mac' && (
          <a className="btn primary" href={RELEASES_URL} target="_blank" rel="noreferrer">
            {t('settings.updates.getNewest')}
          </a>
        )}
      </div>
    </div>
  );
}

const when = (time: number) => formatDate(time, { dateStyle: 'medium', timeStyle: 'short' });

/** Web dev mode (`npm start`) has no updater. */
const WEB: UpdateState = { kind: 'unsupported', reason: 'dev' };

export function UpdatePanel({ version }: { version?: string }) {
  const updates = typeof window !== 'undefined' ? window.lernlab?.updates : undefined;
  const [state, setState] = useState<UpdateState | null>(updates ? null : WEB);
  const [restarting, setRestarting] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!updates) return;
    let live = true;
    updates.state().then(
      (s) => live && s && setState(s),
      () => {},
    );
    const stop = updates.onState((s) => live && setState(s));
    return () => {
      live = false;
      stop();
    };
  }, [updates]);

  // A new question (Download, Restart now) takes the focus if the user was on the check button.
  const kind = state?.kind;
  useEffect(() => {
    const el = box.current;
    if (!el || !el.contains(document.activeElement)) return;
    el.querySelector<HTMLElement>('[data-update-action]')?.focus();
  }, [kind]);

  const check = () =>
    void updates?.check().then(
      (s) => s && setState(s),
      () => {},
    );

  // Help → Check for Updates… opens this section and looks at once.
  useEffect(() => {
    const open = () => {
      if (location.hash !== UPDATES_HASH) return;
      history.replaceState(null, '', '#/settings');
      box.current?.closest('section')?.scrollIntoView({ block: 'start' });
      box.current?.querySelector<HTMLElement>('[data-update-check]')?.focus();
      check();
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, [updates]);

  if (!state) return null;
  return (
    <div ref={box}>
      <UpdatePanelView
        state={state}
        version={version}
        restarting={restarting}
        onCheck={check}
        onDownload={() =>
          void updates?.download().then(
            (s) => s && setState(s),
            () => {},
          )
        }
        onInstall={async () => {
          setRestarting(true);
          if (!(await updates?.install().catch(() => false))) setRestarting(false);
        }}
      />
    </div>
  );
}
