/**
 * PendingDecisions — "Needs your decision" panel.
 *
 * Lists files the policy held in quarantine with action "ask" (e.g. an
 * unverified GSM/unlock tool for a technician, adware for anyone). The user
 * allows it (restore + trust its hash), keeps it quarantined, or deletes it.
 * Renders nothing when the queue is empty.
 */

import React, { useEffect, useState } from 'react';
import { HelpCircle, CheckCircle2, Archive, Trash2, Loader2 } from 'lucide-react';

import useProfileStore from '../store/profileStore';
import { CategoryBadge } from './ThreatBadges.jsx';

function baseName(p) {
  return String(p || '').split(/[\\/]/).pop();
}

export default function PendingDecisions() {
  const pending     = useProfileStore((s) => s.pending);
  const busyId      = useProfileStore((s) => s.busyId);
  const loadPending = useProfileStore((s) => s.loadPending);
  const resolve     = useProfileStore((s) => s.resolve);
  const [message, setMessage] = useState(null);

  useEffect(() => { loadPending(); }, [loadPending]);

  async function decide(row, decision) {
    setMessage(null);
    const r = await resolve(row.id, decision);
    if (!r?.success) {
      setMessage({ kind: 'error', text: r?.error || 'That did not work.' });
    } else if (r.note) {
      setMessage({ kind: 'info', text: r.note });
    } else if (decision === 'allow') {
      setMessage({ kind: 'info', text: `${baseName(row.file_path)} was restored${r.whitelisted ? ' and will be trusted from now on' : ''}.` });
    }
  }

  if (!pending.length && !message) return null;

  return (
    <section className="rounded-xl border border-amber-500/30 bg-amber-500/5 overflow-hidden" aria-label="Needs your decision">
      <div className="flex items-center gap-2 px-5 py-3 border-b border-amber-500/20">
        <HelpCircle className="w-4 h-4 text-amber-400" />
        <h2 className="text-sm font-semibold text-amber-200">
          Needs your decision {pending.length > 0 && <span className="text-amber-400">({pending.length})</span>}
        </h2>
      </div>

      {message && (
        <p className={`px-5 py-2 text-xs ${message.kind === 'error' ? 'text-red-300' : 'text-slate-300'}`}>{message.text}</p>
      )}

      <ul className="divide-y divide-slate-800/70">
        {pending.map((row) => {
          const busy = busyId === row.id;
          return (
            <li key={row.id} className="px-5 py-3">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <p className="text-sm text-slate-200 truncate" title={row.file_path}>{baseName(row.file_path)}</p>
                    <CategoryBadge category={row.category} severity={row.severity} />
                  </div>
                  <p className="text-xs font-mono text-slate-500 truncate" title={row.file_path}>{row.file_path}</p>
                  <p className="text-xs text-amber-300/80 mt-0.5">{row.threat_name}: held in quarantine until you decide.</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 mt-2">
                <button
                  type="button" disabled={busy} onClick={() => decide(row, 'allow')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50"
                  title="Put the file back and trust it from now on"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  Allow &amp; restore
                </button>
                <button
                  type="button" disabled={busy} onClick={() => decide(row, 'keep')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-50"
                >
                  <Archive className="w-3.5 h-3.5" /> Keep in quarantine
                </button>
                <button
                  type="button" disabled={busy} onClick={() => decide(row, 'delete')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-red-600/80 hover:bg-red-600 text-white disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
