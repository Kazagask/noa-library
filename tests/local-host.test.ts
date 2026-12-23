import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLocalHost } from '../packages/local/host.ts';

test('local host 可启动、重启并读取真实 V5 SQLite', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'noa-local-host-'));
  const dbPath = join(dir, 'local.sqlite');
  try {
    const host = await openLocalHost({ dbPath });
    const boot = await host.call('session_bootstrap', { campaignId: 'demo', worldlineId: 'wl-main' });
    assert.equal(boot.ok, true, JSON.stringify(boot));
    assert.equal(boot.data.release, '5.1-cutover-001');
    const list = await host.call('worldline_manage', { op: 'listCampaigns' });
    assert.equal(list.ok, true, JSON.stringify(list));
    assert.ok(list.data.campaigns.some((c: any) => c.id === 'demo'), JSON.stringify(list.data));
    // CUTOVER-001: retired recovery/archive tools are not callable on the local host.
    const retired = await host.call('session_recover', { campaignId: 'demo', worldlineId: 'wl-main' });
    assert.equal(retired.ok, false);
    assert.equal(retired.code, 'unknown_tool');
    host.close();
    const restarted = await openLocalHost({ dbPath });
    const reborn = await restarted.call('session_bootstrap', { campaignId: 'demo', worldlineId: 'wl-main' });
    assert.equal(reborn.ok, true, JSON.stringify(reborn));
    assert.equal(reborn.data.revision, boot.data.revision);
    assert.equal(reborn.data.release, '5.1-cutover-001');
    restarted.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
