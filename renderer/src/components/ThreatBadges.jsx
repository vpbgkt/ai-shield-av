/**
 * ThreatBadges — small labels for a detection's category and the action taken.
 * Categories/actions come from engine/threat-classifier.js and engine/policy.js.
 */

import React from 'react';

const CATEGORY = {
  malware:   { label: 'Malware',           cls: 'bg-red-500/15 text-red-300 border-red-500/30' },
  test:      { label: 'Test file',         cls: 'bg-red-500/15 text-red-300 border-red-500/30' },
  unknown:   { label: 'Unknown threat',    cls: 'bg-red-500/15 text-red-300 border-red-500/30' },
  hacktool:  { label: 'Hacking / GSM tool', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  heuristic: { label: 'Suspicious',        cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  adware:    { label: 'Adware',            cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  packed:    { label: 'Packed file',       cls: 'bg-slate-500/20 text-slate-300 border-slate-500/30' },
};

const ACTION = {
  block: { label: 'Quarantined',          cls: 'bg-green-500/15 text-green-400 border-green-500/25' },
  ask:   { label: 'Held: your decision',  cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  warn:  { label: 'Left in place',        cls: 'bg-slate-500/20 text-slate-300 border-slate-500/30' },
  allow: { label: 'Allowed (trusted)',    cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
};

const base = 'shrink-0 inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border';

/** @param {{ category?: string, severity?: string }} props */
export function CategoryBadge({ category, severity }) {
  const c = CATEGORY[category];
  if (!c) return null;
  return (
    <span className={`${base} ${c.cls}`} title={severity ? `Severity: ${severity}` : undefined}>
      {c.label}
    </span>
  );
}

/** @param {{ action?: string, title?: string }} props */
export function ActionBadge({ action, title }) {
  const a = ACTION[action];
  if (!a) return null;
  return <span className={`${base} ${a.cls}`} title={title}>{a.label}</span>;
}
