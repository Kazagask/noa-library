#!/usr/bin/env node
import { link, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import { openV2 } from '../apps/sites/src/storage-v2.js';
import { sha256 } from '../packages/core/shared.ts';
import '../apps/sites/src/shared-hash.ts';
import { assembleV2Backup } from '../apps/sites/src/v2-backup.js';

async function verifiedBackup(path) {
  const backup = JSON.parse(await readFile(path, 'utf8'));
  const restored = assembleV2Backup(backup.pages);
  const { format, snapshot, rows, digest, sourceDigest } = restored;
  const manifest = { format, snapshot, rows, digest, sourceDigest };
  if (sha256(manifest) !== sha256(backup.manifest)) throw new Error('Backup manifest hash mismatch');
  return backup;
}

async function restoreQa(backup, destination, owner) {
  if (!/^qa-[a-z0-9-]{3,60}$/.test(owner)) throw new Error('Use a dedicated qa-* owner');
  const output = resolve(destination);
  const temporary = await mkdtemp(join(dirname(output), '.noa-v2-restore-'));
  const sqlite = join(temporary, 'backup.sqlite');
  try {
    await writeFile(sqlite, '', { flag: 'wx', mode: 0o600 });
    const db = new D1Sqlite(sqlite);
    try {
      applyMigrations(db, fileURLToPath(new URL('../apps/sites', import.meta.url)));
      const { epoch, storageVersion, migration } = backup.manifest.snapshot;
      db.db.exec('BEGIN IMMEDIATE');
      try {
        db.db.prepare('INSERT INTO noa_head VALUES (?,?,?,?)').run(owner, epoch, storageVersion, JSON.stringify(migration));
        const insert = db.db.prepare('INSERT INTO noa_shard VALUES (?,?,?,?,?,?,?,?)');
        for (const page of backup.pages) {
          for (const row of page.rows) insert.run(owner, epoch, row.family, row.slot, row.ordinal, row.part, row.body, row.digest);
        }
        db.db.exec('COMMIT');
      } catch (error) {
        db.db.exec('ROLLBACK');
        throw error;
      }
      const restored = await openV2(db, owner);
      if (restored?.epoch !== epoch || restored?.version !== storageVersion
          || sha256(restored.document) !== backup.manifest.sourceDigest)
        throw new Error('Restored V2 baseline mismatch');
    } finally { db.close(); }
    await link(sqlite, output);
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

const [command, first, second, third] = process.argv.slice(2);
if (command === 'verify' && first && !second) {
  console.log(JSON.stringify((await verifiedBackup(first)).manifest));
} else if (command === 'restore-qa' && first && second && third) {
  const backup = await verifiedBackup(first);
  await restoreQa(backup, second, third);
  console.log(JSON.stringify(backup.manifest));
} else if (command === 'download' && first && second && third) {
  const endpoint = new URL('/api/production-maintenance', first);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hostname.includes(':'))
    throw new Error('A trusted HTTPS Site origin is required');
  const secret = process.env.NOA_PRODUCTION_MAINTENANCE_SECRET;
  if (!secret) throw new Error('NOA_PRODUCTION_MAINTENANCE_SECRET is required');
  const headers = { 'content-type': 'application/json', 'x-noa-production-maintenance': secret };
  const token = process.env.SITES_SERVICE_TOKEN;
  if (token) headers['OAI-Sites-Authorization'] = 'Bearer ' + token;
  const pages = [];
  let cursor;
  do {
    const response = await fetch(endpoint, {
      method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(30000),
      body: JSON.stringify({ op: 'backup', sessionId: second, cursor })
    });
    if (!response.ok) throw new Error(`Backup page rejected with HTTP ${response.status}`);
    const { ok, data } = await response.json();
    if (!ok || !data || JSON.stringify(data.cursor) !== JSON.stringify(cursor ?? null)
        || (data.nextCursor !== null && JSON.stringify(data.nextCursor) === JSON.stringify(cursor)))
      throw new Error('Invalid backup page or non-advancing cursor');
    pages.push(data);
    cursor = data.nextCursor;
  } while (cursor !== null);
  const { format, snapshot, rows, digest, sourceDigest } = assembleV2Backup(pages);
  const manifest = { format, snapshot, rows, digest, sourceDigest };
  await writeFile(third, JSON.stringify({ manifest, pages }) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify(manifest));
} else {
  console.error('Usage: node scripts/noa-release-v2-backup.mjs download <trusted-site-origin> <session-id> <new-path>');
  console.error('   or: node scripts/noa-release-v2-backup.mjs verify <backup-path>');
  console.error('   or: node scripts/noa-release-v2-backup.mjs restore-qa <backup-path> <new-sqlite-path> <qa-owner>');
  process.exitCode = 2;
}
