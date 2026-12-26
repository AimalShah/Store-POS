export function setupUpdater(updater, ipc, enabled, notify) {
  let state = { status: 'idle', version: null, error: null };
  const set = (status, version = null, error = null) => {
    state = { status, version, error };
    notify(state);
  };
  const fail = (err) => {
    if (state.status !== 'downloaded') set('error', null, err.message);
  };

  async function check() {
    if (!enabled) return { ...state, dev: true };
    if (!['idle', 'error'].includes(state.status)) return state;
    set('checking');
    try {
      const result = await updater.checkForUpdates();
      await result?.downloadPromise;
      if (state.status === 'checking') set('idle');
    } catch (err) {
      fail(err);
    }
    return state;
  }

  ipc.handle('updater:get-state', () => state);
  ipc.handle('updater:check-now', check);
  ipc.handle('updater:download', async () => {
    await check();
    return { ok: enabled && state.status !== 'error', error: state.error };
  });
  ipc.handle('updater:restart', () => {
    if (!enabled || state.status !== 'downloaded') return { ok: false };
    updater.quitAndInstall();
    return { ok: true };
  });
  if (!enabled) return;

  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('update-available', ({ version }) => set('downloading', version));
  updater.on('update-not-available', () => set('idle'));
  updater.on('update-downloaded', ({ version }) => set('downloaded', version));
  updater.on('error', fail);

  void check();
  setInterval(check, 30 * 60 * 1000).unref();
}
