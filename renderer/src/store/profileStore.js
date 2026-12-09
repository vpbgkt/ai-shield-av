/**
 * renderer/src/store/profileStore.js — protection profile + "needs your decision" queue
 *
 * Profile: 'home' | 'technician' (engine/profiles.js); Defender mode:
 * 'coexist' | 'replace'. Pending detections are files held in quarantine
 * (policy action "ask") until the user allows, keeps or deletes them.
 *
 * All IPC goes through window.electronAPI (contextBridge).
 */

import { create } from 'zustand';

/** Opened by the Settings page when a technician chooses to replace Defender. */
export const DEFENDER_CONSENT_EVENT = 'aishield:defender-consent';

const useProfileStore = create((set, get) => {
  // One store-level subscription (preload's off* cannot remove listeners, so
  // components must not subscribe on every mount).
  if (typeof window !== 'undefined' && window.electronAPI?.onDetectionsPendingChanged) {
    window.electronAPI.onDetectionsPendingChanged(() => {
      get().loadPending();
    });
  }

  return {
    // ── State ────────────────────────────────────────────────────────────
    loaded: false,
    profile: 'home',
    defenderMode: 'coexist',
    /** where the profile came from: default | installer | user | migrated */
    profileSource: 'default',
    /** @type {Array<{ id: string, label: string, description: string }>} */
    profiles: [],
    /** @type {Array<object>} rows of the detections table with status 'pending' */
    pending: [],
    /** detection id currently being resolved */
    busyId: null,

    // ── Actions ──────────────────────────────────────────────────────────
    load: async () => {
      try {
        const state = await window.electronAPI?.profileGet?.();
        if (state) set({ ...state, loaded: true });
      } catch (_) {
        set({ loaded: true });
      }
    },

    /**
     * @param {'home'|'technician'} profile
     * @param {'coexist'|'replace'} [defenderMode]
     */
    setProfile: async (profile, defenderMode) => {
      const result = await window.electronAPI.profileSet({ profile, defenderMode });
      if (result?.success) {
        set({ profile: result.profile, defenderMode: result.defenderMode, profileSource: 'user' });
        if (result.needsConsent) window.dispatchEvent(new CustomEvent(DEFENDER_CONSENT_EVENT));
      }
      return result;
    },

    loadPending: async () => {
      try {
        const rows = await window.electronAPI?.detectionsPending?.();
        set({ pending: Array.isArray(rows) ? rows : [] });
      } catch (_) { /* keep the current list */ }
    },

    /**
     * @param {number} id
     * @param {'allow'|'keep'|'delete'} decision
     */
    resolve: async (id, decision) => {
      set({ busyId: id });
      try {
        const result = await window.electronAPI.detectionsResolve({ id, decision });
        await get().loadPending();
        return result;
      } catch (err) {
        return { success: false, error: err?.message ?? 'Unknown error' };
      } finally {
        set({ busyId: null });
      }
    },
  };
});

export default useProfileStore;
