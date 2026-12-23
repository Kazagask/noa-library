/**
 * NOA local CLI: db:init, dev:local, test:smoke.
 * V5.1-CUTOVER-001: the archive:export / archive:import commands were removed
 * together with the retired archive_export / archive_import MCP tools.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { openLocalHost } from './host.ts';
import { createLocalServer } from './http.ts';
import { runSmoke } from './smoke.ts';

const root = resolve(import.meta.dirname, '../..');
const dbPath = resolve(process.env.NOA_DB_PATH ?? `${root}/deploy/data/local.sqlite`);
const [command, ...rest] = process.argv.slice(2);
const arg = (name: string, fallback?: string) => {
  const index = rest.indexOf(`--${name}`);
  return index >= 0 ? rest[index + 1] : fallback;
};
const usage = () => { console.error('用法: node packages/local/cli.ts <db:init|dev:local|test:smoke> [--port port]'); process.exit(2); };

try {
  if (command === 'db:init') {
    mkdirSync(dirname(dbPath), { recursive: true });
    const host = await openLocalHost({ dbPath });
    console.log(JSON.stringify({ ok: true, dbPath, owner: host.owner }));
    host.close();
  } else if (command === 'dev:local') {
    const port = Number(arg('port', process.env.NOA_PORT ?? '8787'));
    const { server } = await createLocalServer({ dbPath, port });
    server.listen(port, '127.0.0.1', () => console.log(`NOA local MCP http://127.0.0.1:${port}/mcp`));
  } else if (command === 'test:smoke') {
    const result = await runSmoke({ dbPath: `${root}/deploy/data/smoke-${Date.now()}.sqlite` });
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  } else usage();
} catch (error: any) {
  console.error(error?.stack ?? error);
  process.exit(1);
}
