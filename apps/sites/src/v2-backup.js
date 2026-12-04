import { ok, fail, sha256, hashText } from '../../../packages/core/shared.ts';
import { inflateV2 } from './storage-v2.js';

const q = (db, sql, ...args) => db.prepare(sql).bind(...args);
const FORMAT = 'noa-v2-shards-v1';
const pageSize = 8;

export async function readV2Backup(db, owner, sessionId, cursor) {
  const validCursor = cursor === undefined || (Array.isArray(cursor) && cursor.length === 3
    && typeof cursor[0] === 'string' && typeof cursor[1] === 'string'
    && Number.isSafeInteger(cursor[2]) && cursor[2] >= 0);
  if (!validCursor) return fail('invalid_cursor', '备份游标无效');
  const head = await q(db, `SELECT h.epoch,h.version,h.migration,
    (SELECT count(*) FROM noa_shard d WHERE d.owner_id=h.owner_id AND d.epoch=h.epoch) AS shardCount FROM noa_head h JOIN noa_production_session s
    USING(owner_id) WHERE h.owner_id=? AND s.id=? AND s.phase IN ('paused','built','verified')
    AND h.epoch=s.epoch AND h.version=s.version`, owner, sessionId).first();
  if (!head) return fail('maintenance_state_conflict', '备份仅允许在同一停写 V2 基线上读取');
  const format = FORMAT;
  const snapshot = { epoch: head.epoch, storageVersion: head.version, shardCount: head.shardCount, migration: JSON.parse(head.migration) };
  const { results } = await q(db, `SELECT d.family,d.slot,d.ordinal,d.part,d.body,d.digest
    FROM noa_shard d JOIN noa_head h USING(owner_id,epoch)
    JOIN noa_production_session s USING(owner_id)
    WHERE d.owner_id=? AND s.id=? AND h.version=? AND h.epoch=?
      AND s.phase IN ('paused','built','verified') AND s.epoch=h.epoch AND s.version=h.version
      AND (?=0 OR (d.family,d.slot,d.part)>(?,?,?))
    ORDER BY d.family,d.slot,d.part LIMIT ?`, owner, sessionId, head.version, head.epoch,
    cursor ? 1 : 0, ...(cursor ?? ['', '', 0]), pageSize).all();
  if (results.some(row => hashText(row.body) !== row.digest)) return fail('shard_checksum', '备份源分片校验失败');
  const digest = sha256(results);
  const last = results.at(-1);
  const nextCursor = results.length === pageSize ? [last.family, last.slot, last.part] : null;
  return ok({ format, snapshot, cursor: cursor ?? null, rows: results, digest, nextCursor });
}

/** Offline QA/restore verification. It consumes complete pages, never the D1 UI projection. */
export function assembleV2Backup(pages) {
  if (!Array.isArray(pages) || !pages.length) throw new Error('v2_backup_missing');
  const snapshot = pages[0].snapshot;
  if (!snapshot?.epoch || !Number.isSafeInteger(snapshot.storageVersion)) throw new Error('v2_backup_invalid_snapshot');
  const rows = [];
  let cursor = null;
  for (const [index, page] of pages.entries()) {
    if (page.format !== FORMAT || sha256(page.snapshot) !== sha256(snapshot)
        || JSON.stringify(page.cursor) !== JSON.stringify(cursor) || sha256(page.rows) !== page.digest
        || (index < pages.length - 1 && page.nextCursor === null))
      throw new Error('v2_backup_chain_mismatch');
    rows.push(...page.rows);
    cursor = page.nextCursor;
  }
  if (cursor !== null || !rows.length || rows.length !== snapshot.shardCount) throw new Error('v2_backup_incomplete');
  const document = inflateV2(rows);
  return { format: FORMAT, snapshot, document, sourceDigest: sha256(document),
    digest: sha256({ snapshot, rows }), rows: rows.length };
}
