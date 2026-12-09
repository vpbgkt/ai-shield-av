/**
 * renderer/src/store/updateStore.js — app updates (electron/ipc/update-handlers.js)
 *
 * phase: idle | checking | available | none | downloading | ready | installing | error
 */

import { create } from 'zustand';

const useUpdateStore = create((set, get) => {
  // Store-level subscriptions (preload's off* cannot remove listeners).
  if (typeof window !== 'undefined' && window.electronAPI) {
    window.electronAPI.onUpdateProgress?.((p) => set({ progress: p }));
    window.electronAPI.onUpdateAvailable?.(() => { get().loadStatus(); });
  }

  const fromCheck = (r) => {
    if (!r) return { phase: 'error', error: 'No answer from the updater.' };
    if (r.error) return { phase: 'error', error: r.error, lastCheck: r };
    return { phase: r.available ? 'available' : 'none', lastCheck: r, error: null };
  };

  return {
    phase: 'idle',
    currentVersion: '',
    lastCheck: null,
    progress: null,
    error: null,

    loadStatus: async () => {
      const s = await window.electronAPI?.updateStatus?.();
      if (!s) return;
      const base = { currentVersion: s.currentVersion, lastCheck: s.lastCheck };
      if (s.downloading) set({ ...base, phase: 'downloading' });
      else if (s.downloaded) set({ ...base, phase: 'ready' });
      else if (s.lastCheck) set({ ...base, ...fromCheck(s.lastCheck) });
      else set(base);
    },

    check: async () => {
      set({ phase: 'checking', error: null });
      try {
        set(fromCheck(await window.electronAPI.updateCheck()));
      } catch (err) {
        set({ phase: 'error', error: err?.message ?? 'Update check failed' });
      }
    },

    download: async () => {
      set({ phase: 'downloading', progress: null, error: null });
      const r = await window.electronAPI.updateDownload();
      set(r?.success ? { phase: 'ready' } : { phase: 'error', error: r?.error || 'Download failed' });
    },

    install: async () => {
      set({ phase: 'installing', error: null });
      const r = await window.electronAPI.updateInstall();
      if (!r?.success) set({ phase: 'error', error: r?.error || 'Could not start the installer' });
    },
  };
});

export default useUpdateStore;
