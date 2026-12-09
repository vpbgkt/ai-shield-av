'use strict';

/**
 * engine/detection-log.js — the `detections` table (schema v1).
 *
 * One row per detection with what the policy decided. Rows with
 * status = 'pending' are the "Needs your decision" queue (action 'ask').
 *
 *   record(row)                 → id
 *   listPending()               → rows waiting for the user
 *   listRecent(limit)           → latest rows (any status)
 *   get(id)                     → row | null
 *   markDecided(id, decision)   → void   decision: 'allowed' | 'kept' | 'deleted'
 */

function db() {
  return require('../database/init').getDb();
}

/**
 * @param {object} row
 * @returns {number} the new detection id
 */
function record(row) {
  const info = db().prepare(`
    INSERT INTO detections (file_path, file_hash, threat_name, category, severity, source,
                            context, profile, action, reason, quarantine_id, status)
    VALUES (@filePath, @fileHash, @threatName, @category, @severity, @source,
            @context, @profile, @action, @reason, @quarantineId, @status)
  `).run({
    filePath: row.filePath,
    fileHash: row.fileHash || null,
    threatName: row.threatName,
    category: row.category,
    severity: row.severity,
    source: row.source || 'clamav',
    context: row.context || 'scan',
    profile: row.profile,
    action: row.action,
    reason: row.reason || '',
    quarantineId: row.quarantineId || null,
    status: row.status || 'done',
  });
  return Number(info.lastInsertRowid);
}

function listPending() {
  return db()
    .prepare("SELECT * FROM detections WHERE status = 'pending' ORDER BY detected_at DESC, id DESC")
    .all();
}

function listRecent(limit = 100) {
  return db()
    .prepare('SELECT * FROM detections ORDER BY detected_at DESC, id DESC LIMIT ?')
    .all(limit);
}

function get(id) {
  return db().prepare('SELECT * FROM detections WHERE id = ?').get(id) || null;
}

function markDecided(id, decision) {
  db().prepare(`
    UPDATE detections
       SET status = 'decided', user_decision = ?, decided_at = datetime('now')
     WHERE id = ?
  `).run(decision, id);
}

/**
 * Close any pending decision for a quarantine entry the user handled directly
 * on the Quarantine page (restore / delete), so it doesn't stay "pending".
 *
 * @param {number} quarantineId
 * @param {string} decision  'allowed' | 'deleted'
 * @returns {number} rows closed
 */
function closePendingForQuarantine(quarantineId, decision) {
  return db().prepare(`
    UPDATE detections
       SET status = 'decided', user_decision = ?, decided_at = datetime('now')
     WHERE quarantine_id = ? AND status = 'pending'
  `).run(decision, quarantineId).changes;
}

module.exports = { record, listPending, listRecent, get, markDecided, closePendingForQuarantine };
