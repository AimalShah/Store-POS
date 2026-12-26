import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { setupUpdater } from '../electron/updater.js';

afterEach(() => vi.useRealTimers());

function start(check, enabled = true) {
  vi.useFakeTimers();
  const updater = new EventEmitter();
  updater.checkForUpdates = vi.fn(check);
  updater.quitAndInstall = vi.fn();
  const handlers = {};
  setupUpdater(updater, { handle: (key, fn) => { handlers[key] = fn; } }, enabled, vi.fn());
  return { updater, handlers };
}

it('keeps a download ready for normal exit without forcing a restart', async () => {
  const { updater, handlers } = start(vi.fn());
  const info = { version: '3.0.1' };
  updater.emit('update-available', info);
  await handlers['updater:check-now']();
  expect(handlers['updater:restart']().ok).toBe(false);
  updater.emit('update-downloaded', info);
  await vi.advanceTimersByTimeAsync(1800000);
  expect(updater.autoDownload).toBe(true);
  expect(updater.autoInstallOnAppQuit).toBe(true);
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  expect(handlers['updater:get-state']().status).toBe('downloaded');
  expect(updater.quitAndInstall).not.toHaveBeenCalled();
});

it('retries after an interrupted download', async () => {
  const { updater, handlers } = start(() => ({ downloadPromise: Promise.reject(new Error('offline')) }));
  await vi.advanceTimersByTimeAsync(0);
  expect(handlers['updater:get-state']().status).toBe('error');
  updater.checkForUpdates.mockResolvedValue(null);
  await vi.advanceTimersByTimeAsync(1800000);
  expect(handlers['updater:get-state']().status).toBe('idle');
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
});

it('skips development builds', () => {
  expect(start(vi.fn(), false).updater.checkForUpdates).not.toHaveBeenCalled();
});
