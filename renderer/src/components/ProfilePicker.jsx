/**
 * ProfilePicker — one-time "Who uses this PC?" choice.
 *
 * Normally the installer asks this. The picker only appears when no choice was
 * ever made (profile_source = 'default': a dev build, a portable copy, or an
 * install by an older installer). The choice can be changed later in Settings.
 */

import React, { useEffect, useState } from 'react';
import { Home, Wrench, Loader2 } from 'lucide-react';

import useProfileStore from '../store/profileStore';

const ICONS = { home: Home, technician: Wrench };

export default function ProfilePicker() {
  const loaded        = useProfileStore((s) => s.loaded);
  const profileSource = useProfileStore((s) => s.profileSource);
  const profiles      = useProfileStore((s) => s.profiles);
  const load          = useProfileStore((s) => s.load);
  const setProfile    = useProfileStore((s) => s.setProfile);
  const [saving, setSaving] = useState(null);

  useEffect(() => { load(); }, [load]);

  if (!loaded || profileSource !== 'default' || profiles.length === 0) return null;

  async function choose(id) {
    setSaving(id);
    try {
      // Defender stays on; technicians can choose to replace it later in Settings.
      await setProfile(id, 'coexist');
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="profile-picker-title">
      <div className="w-full max-w-lg mx-4 rounded-xl border border-slate-700 bg-slate-900 shadow-2xl p-6">
        <h2 id="profile-picker-title" className="text-lg font-semibold text-slate-100">Who uses this PC?</h2>
        <p className="text-sm text-slate-400 mt-1">
          AI Shield adjusts how it treats hacking, flashing and unlock tools. Real malware is always blocked.
          You can change this later in Settings.
        </p>
        <div className="grid gap-3 mt-5">
          {profiles.map((p) => {
            const Icon = ICONS[p.id] || Home;
            return (
              <button
                key={p.id}
                type="button"
                disabled={!!saving}
                onClick={() => choose(p.id)}
                className="flex items-start gap-3 text-left rounded-lg border border-slate-700 hover:border-sky-500 hover:bg-slate-800/60 p-4 transition-colors disabled:opacity-60"
              >
                {saving === p.id
                  ? <Loader2 className="w-5 h-5 text-sky-400 mt-0.5 animate-spin" />
                  : <Icon className="w-5 h-5 text-sky-400 mt-0.5" />}
                <span>
                  <span className="block text-sm font-medium text-slate-100">{p.label}</span>
                  <span className="block text-xs text-slate-400 mt-0.5">{p.description}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
