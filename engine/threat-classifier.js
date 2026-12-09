'use strict';

/**
 * engine/threat-classifier.js — map a detection name to a category + severity.
 *
 *   classify('Win.Trojan.Agent-123')        → { category: 'malware',  severity: 'high',     family: 'Trojan' }
 *   classify('PUA.Win.Tool.Netcat-1')       → { category: 'hacktool', severity: 'medium',   family: 'Tool' }
 *   classify('Virus:Win32/Expiro.EK!MTB')   → { category: 'malware',  severity: 'critical', family: 'Expiro' }
 *
 * Categories (decided on by engine/policy.js):
 *   malware   real malicious code: always blocked, whatever the profile
 *   hacktool  hacking / cracking / remote-admin tools (PUA). GSM flashing and
 *             unlock tools land here, which is why technicians are asked, not blocked
 *   adware    adware, bundlers, toolbars (PUA)
 *   packed    legit-looking files that are only packed/obfuscated (PUA.*.Packer)
 *   heuristic generic ClamAV heuristics (broken executables, phishing, ...)
 *   test      EICAR and ClamAV test files (treated like malware)
 *   unknown   anything not recognised: fail safe, treated like malware
 *
 * Name formats handled:
 *   ClamAV    [PUA.]Platform.Category.Name-SigID-Rev   e.g. Win.Ransomware.Lockbit-1
 *   Heuristic Heuristics.Group.Detail                   e.g. Heuristics.Broken.Executable
 *   Microsoft Type:Platform/Family.Variant              e.g. Virus:Win32/Expiro.EK!MTB
 *
 * NOTE: non-PUA "Win.Packed.*" signatures in ClamAV's main database are
 * malware families recognised by their packer (e.g. Win.Packed.Razy), so they
 * are malware. Only "PUA.*.Packer.*" means "just packed".
 */

const CATEGORIES = Object.freeze(['malware', 'hacktool', 'adware', 'packed', 'heuristic', 'test', 'unknown']);
const SEVERITIES = Object.freeze(['low', 'medium', 'high', 'critical']);

/** ClamAV category tokens (second/third dot segment) that mean destructive malware. */
const CRITICAL_TOKENS = new Set(['ransomware', 'virus', 'wiper', 'rootkit', 'bootkit']);

/** ClamAV category tokens that mean malware (high). */
const MALWARE_TOKENS = new Set([
  'trojan', 'malware', 'worm', 'backdoor', 'exploit', 'downloader', 'dropper',
  'infostealer', 'stealer', 'spyware', 'keylogger', 'coinminer', 'miner', 'packed',
  'phishing', 'rat', 'botnet', 'ircbot', 'loader', 'injector', 'maldoc', 'macro',
]);

/** PUA sub-categories (PUA.Platform.<Sub>.Name). */
const PUA_ADWARE = new Set(['adware', 'downware', 'toolbar', 'bundler', 'browserhijacker']);
const PUA_PACKED = new Set(['packer', 'packed', 'protector', 'obfuscator']);

/** Microsoft-style type prefixes. */
const MS_CRITICAL = new Set(['virus', 'ransom', 'ransomware']);
const MS_MALWARE = new Set([
  'trojan', 'trojandownloader', 'trojandropper', 'trojanspy', 'backdoor', 'worm',
  'exploit', 'pws', 'spyware', 'behavior', 'trojanproxy', 'dos', 'rogue',
]);
const MS_HACKTOOL = new Set(['hacktool', 'risktool', 'remoteaccess', 'monitoringtool', 'tool']);
const MS_ADWARE = new Set(['adware', 'browsermodifier', 'softwarebundler', 'pua']);

function result(category, severity, family) {
  return { category, severity, family: family || '' };
}

/**
 * Classify a detection name.
 *
 * @param {string} threatName  name reported by the engine
 * @param {string} [source]    engine that produced it ('clamav', 'expiro', ...)
 * @returns {{ category: string, severity: string, family: string }}
 */
function classify(threatName, source) {
  const name = String(threatName || '').trim();
  const lower = name.toLowerCase();

  if (!name) return result('unknown', 'high', '');

  // Our own structural Expiro detector: a file infector (critical).
  if (source === 'expiro' || lower.includes('expiro')) return result('malware', 'critical', 'Expiro');

  // Test files: EICAR, ClamAV's own test signatures.
  if (/eicar/.test(lower) || lower.startsWith('clamav.test.') || /\.test\.(file|eicar)/.test(lower)) {
    return result('test', 'high', 'EICAR');
  }

  // Microsoft-style: Type:Platform/Family.Variant
  const ms = /^([a-z]+):[a-z0-9]+\/([^.!/]+)/i.exec(name);
  if (ms) {
    const type = ms[1].toLowerCase();
    const family = ms[2];
    if (MS_CRITICAL.has(type)) return result('malware', 'critical', family);
    if (MS_MALWARE.has(type)) return result('malware', 'high', family);
    if (MS_HACKTOOL.has(type)) return result('hacktool', 'medium', family);
    if (MS_ADWARE.has(type)) return result('adware', 'low', family);
    return result('unknown', 'high', family);
  }

  const parts = name.split('.');
  const seg = parts.map((p) => p.toLowerCase());

  // ClamAV heuristics: Heuristics.<Group>.<Detail>
  if (seg[0] === 'heuristics') {
    // Phishing heuristics on executables/documents are a real threat signal.
    if (seg[1] === 'phishing') return result('heuristic', 'medium', 'Phishing');
    return result('heuristic', 'medium', parts[1] || 'Heuristic');
  }

  // Potentially unwanted applications: PUA.<Platform>.<Sub>.<Name>
  if (seg[0] === 'pua') {
    const sub = seg[2] || '';
    const family = parts[2] || 'PUA';
    if (PUA_PACKED.has(sub)) return result('packed', 'low', family);
    if (PUA_ADWARE.has(sub)) return result('adware', 'low', family);
    // Tool, Hacktool, Crack, Keygen, Casino, Spy, RemoteAdmin, Trojan (PUA-grade), ...
    return result('hacktool', 'medium', family);
  }

  // Non-PUA ClamAV names: <Platform>.<Category>.<Name>[-ids]
  // (also tolerate a missing platform: "Trojan.Agent-1")
  const candidates = [seg[1], seg[0]].filter(Boolean).map((s) => s.replace(/-.*$/, ''));
  for (const token of candidates) {
    const family = token === seg[1] ? parts[1] : parts[0];
    if (CRITICAL_TOKENS.has(token)) return result('malware', 'critical', family);
    if (MALWARE_TOKENS.has(token)) return result('malware', 'high', family);
    if (token === 'tool' || token === 'hacktool' || token === 'crack' || token === 'keygen' || token === 'risktool') {
      return result('hacktool', 'medium', family);
    }
    if (token === 'adware') return result('adware', 'low', family);
  }

  // Free-form names from other engines ("HackTool.Win32.Crack", "Unknown Threat"...)
  if (/hack.?tool|risk.?tool|\bcrack|keygen|patcher|activator/.test(lower)) return result('hacktool', 'medium', 'HackTool');
  if (/ransom/.test(lower)) return result('malware', 'critical', 'Ransomware');
  if (/trojan|backdoor|stealer|worm|virus|malware|miner|spyware|exploit/.test(lower)) return result('malware', 'high', '');
  if (/adware/.test(lower)) return result('adware', 'low', 'Adware');

  return result('unknown', 'high', '');
}

module.exports = { classify, CATEGORIES, SEVERITIES };
