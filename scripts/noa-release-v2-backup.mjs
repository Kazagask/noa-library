#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import '../apps/sites/src/shared-hash.ts';
import { assembleV2Backup } from '../apps/sites/src/v2-backup.js';

const [command, first, second, third] = process.argv.slice(2);
if (command === 'verify' && first && !second) {
  const backup = JSON.parse(await readFile(first, 'utf8'));
  const restored = assembleV2Backup(backup.pages);
  if (restored.digest !== backup.manifest.digest || restored.sourceDigest !== backup.manifest.sourceDigest)
    throw new Error('Backup manifest hash mismatch');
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
  process.exitCode = 2;
}
