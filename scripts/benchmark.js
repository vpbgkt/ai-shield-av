/**
 * scripts/benchmark.js — measure detection quality (roadmap Phase 3).
 *
 *   node scripts/benchmark.js --malware <dir> [--clean <dir>] [--label <name>] [--out <dir>]
 *   npm run benchmark -- --malware D:\corpus\malware --clean D:\corpus\gsm-tools
 *
 * Scans the folders with the same engine settings the app uses (ClamAV with
 * PUA + heuristics, engine/scanner.js), then runs every hit through the same
 * classifier and BOTH profile policies (engine/threat-classifier.js,
 * engine/policy.js). Reports:
 *   malware corpus: detection rate, what each profile would do, categories,
 *                   and the missed files (the research to-do list)
 *   clean corpus:   false positives, split into ones a profile would block /
 *                   hold vs. only warn about (e.g. GSM tools for technicians)
 *   both:           files per second
 * Results go to dist/benchmark/<time>-<label>/ as report.json + report.md, so
 * releases can be compared.
 *
 * It only READS files: nothing is quarantined or changed. Run it on a test VM
 * with Microsoft Defender's real-time protection off for the malware folder,
 * or Defender will remove samples while they are being counted.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const scanner = require('../engine/scanner');
const { classify } = require('../engine/threat-classifier');
const { decide } = require('../engine/policy');
const { PROFILE_IDS } = require('../engine/profiles');
const signatureDb = require('../engine/signature-db');
const { version: appVersion } = require('../package.json');

const ROOT_DIR = path.resolve(__dirname, '..');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** All files under dir (no symlink following). */
function listFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { continue; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) out.push(p);
    }
  }
  return out;
}

/** Map a reported path (may be "archive.zip" or a member inside it) to a corpus file. */
function toCorpusFile(reported, fileSet) {
  const norm = path.normalize(reported);
  if (fileSet.has(norm.toLowerCase())) return norm;
  // clamscan may append archive member info; fall back to the longest matching prefix
  for (const f of fileSet) if (norm.toLowerCase().startsWith(f)) return f;
  return norm;
}

async function scanCorpus(dir, label) {
  const files = listFiles(dir);
  const fileSet = new Set(files.map((f) => path.normalize(f).toLowerCase()));
  const hits = new Map(); // file -> threat name (first)
  console.log(`\n[benchmark] ${label}: ${files.length} files in ${dir}`);
  const started = Date.now();
  let lastLog = 0;
  await scanner.scan([dir], {
    onThreat({ filePath, threatName }) {
      const f = toCorpusFile(filePath, fileSet).toLowerCase();
      if (!hits.has(f)) hits.set(f, threatName);
    },
    onProgress({ filesScanned }) {
      if (Date.now() - lastLog > 5000) {
        lastLog = Date.now();
        console.log(`  … ${filesScanned}/${files.length} scanned, ${hits.size} detected`);
      }
    },
  });
  const seconds = (Date.now() - started) / 1000;
  return { dir, files, hits, seconds };
}

/** Per-hit classification + what each profile would do. */
function analyse(hits) {
  const byCategory = {};
  const byProfile = Object.fromEntries(PROFILE_IDS.map((p) => [p, { block: 0, ask: 0, warn: 0, allow: 0 }]));
  const rows = [];
  for (const [file, threatName] of hits) {
    const { category, severity } = classify(threatName);
    byCategory[category] = (byCategory[category] || 0) + 1;
    const actions = {};
    for (const p of PROFILE_IDS) {
      const { action } = decide({ category }, p);
      byProfile[p][action] += 1;
      actions[p] = action;
    }
    rows.push({ file, threatName, category, severity, actions });
  }
  return { byCategory, byProfile, rows };
}

const pct = (n, d) => (d ? `${((n / d) * 100).toFixed(1)}%` : 'n/a');

function markdown(report) {
  const L = [];
  L.push(`# AI Shield AV detection benchmark: ${report.label}`, '');
  L.push(`- Date: ${report.date}`);
  L.push(`- App version: ${report.appVersion}`);
  L.push(`- Signatures: ${report.signatures}`);
  L.push('- Engine: ClamAV with PUA + heuristics; actions from the profile policies', '');

  if (report.malware) {
    const m = report.malware;
    L.push('## Malware corpus', '');
    L.push(`| Files | Detected | Detection rate | Scan time | Files/s |`, '|---|---|---|---|---|');
    L.push(`| ${m.total} | ${m.detected} | **${pct(m.detected, m.total)}** | ${m.seconds.toFixed(1)} s | ${(m.total / Math.max(m.seconds, 0.001)).toFixed(1)} |`, '');
    L.push('What each profile would do with the detected samples (warn/allow = not stopped):', '');
    L.push('| Profile | Quarantine | Hold (ask) | Warn only | Allow |', '|---|---|---|---|---|');
    for (const [p, c] of Object.entries(m.byProfile)) L.push(`| ${p} | ${c.block} | ${c.ask} | ${c.warn} | ${c.allow} |`);
    L.push('', `Stopped (quarantine or hold) of ALL samples: ${Object.entries(m.byProfile).map(([p, c]) => `${p} ${pct(c.block + c.ask, m.total)}`).join(', ')}`, '');
    L.push('Categories: ' + Object.entries(m.byCategory).map(([k, v]) => `${k} ${v}`).join(', '), '');
    L.push(`Missed samples (${m.missed.length}${m.missed.length > 200 ? ', first 200' : ''}): research these first.`, '');
    for (const f of m.missed.slice(0, 200)) L.push(`- \`${f}\``);
    L.push('');
  }

  if (report.clean) {
    const c = report.clean;
    L.push('## Clean corpus (false positives)', '');
    L.push(`| Files | Flagged | Scan time |`, '|---|---|---|');
    L.push(`| ${c.total} | ${c.flagged} (${pct(c.flagged, c.total)}) | ${c.seconds.toFixed(1)} s |`, '');
    L.push('Real false positives = clean files a profile would quarantine or hold:', '');
    L.push('| Profile | Quarantine / hold | Warn only | Allowed |', '|---|---|---|---|');
    for (const [p, x] of Object.entries(c.byProfile)) L.push(`| ${p} | **${x.block + x.ask}** | ${x.warn} | ${x.allow} |`);
    L.push('', '| File | Detection | Category | home | technician |', '|---|---|---|---|---|');
    for (const r of c.rows.slice(0, 300)) {
      L.push(`| \`${path.basename(r.file)}\` | ${r.threatName} | ${r.category} | ${r.actions.home} | ${r.actions.technician} |`);
    }
    L.push('');
  }
  return L.join('\n');
}

async function main() {
  const malwareDir = arg('malware');
  const cleanDir = arg('clean');
  const label = (arg('label') || (malwareDir ? path.basename(malwareDir) : 'clean')).replace(/[^\w.-]+/g, '_');
  if (!malwareDir && !cleanDir) {
    console.error('Usage: node scripts/benchmark.js --malware <dir> [--clean <dir>] [--label <name>] [--out <dir>]');
    process.exit(2);
  }
  for (const d of [malwareDir, cleanDir].filter(Boolean)) {
    if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) { console.error(`Not a folder: ${d}`); process.exit(2); }
  }

  const defs = signatureDb.status();
  if (!defs.ok) { console.error(`[benchmark] ${defs.detail}. Run: npm run signatures`); process.exit(1); }

  const date = new Date().toISOString();
  const report = { label, date, appVersion, signatures: defs.detail };

  if (malwareDir) {
    const r = await scanCorpus(malwareDir, 'malware');
    const a = analyse(r.hits);
    const detectedSet = new Set(r.hits.keys());
    report.malware = {
      dir: r.dir, total: r.files.length, detected: r.hits.size, seconds: r.seconds,
      byCategory: a.byCategory, byProfile: a.byProfile,
      missed: r.files.filter((f) => !detectedSet.has(path.normalize(f).toLowerCase())),
      detections: a.rows,
    };
  }
  if (cleanDir) {
    const r = await scanCorpus(cleanDir, 'clean');
    const a = analyse(r.hits);
    report.clean = {
      dir: r.dir, total: r.files.length, flagged: r.hits.size, seconds: r.seconds,
      byCategory: a.byCategory, byProfile: a.byProfile, rows: a.rows,
    };
  }

  const outDir = path.resolve(arg('out') || path.join(ROOT_DIR, 'dist', 'benchmark'), `${date.replace(/[:.]/g, '-')}-${label}`);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(outDir, 'report.md'), markdown(report));

  console.log('');
  if (report.malware) console.log(`[benchmark] malware: ${report.malware.detected}/${report.malware.total} detected (${pct(report.malware.detected, report.malware.total)})`);
  if (report.clean) {
    const fp = Object.entries(report.clean.byProfile).map(([p, x]) => `${p} ${x.block + x.ask}`).join(', ');
    console.log(`[benchmark] clean: ${report.clean.flagged}/${report.clean.total} flagged; blocking false positives: ${fp}`);
  }
  console.log(`[benchmark] report: ${path.join(outDir, 'report.md')}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[benchmark] failed:', err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

module.exports = { analyse, markdown, listFiles, toCorpusFile };
