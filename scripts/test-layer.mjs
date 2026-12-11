/**
 * Test layer runner. Each test file belongs to exactly one layer; `npm test`
 * remains the single complete regression entry point. Layers only provide a
 * faster, explicit way to run the part relevant to a change.
 *
 *   node scripts/test-layer.mjs l1|l2|l3|l4
 */
import { spawnSync } from 'node:child_process';

const LAYERS = {
  // Pure functions, schemas, budgets and local codecs. No deployment fixture.
  l1: [
    'contract', 'local-d1-contract', 'noa-adapt-002-phase-c-task1-protocol',
    'noa-adapt-002-phase-c-task3-budget', 'noa-adapt-002-phase-c-task5-memory',
    'noa-adapt-002-phase-c-task9-persona', 'storage-contract-local',
    'storage-failure', 'v211', 'v221'
  ],
  // V3/V4 components: atomic commit, CAS, isolation, RNG, idempotency, versions.
  l2: [
    'acceptance', 'noa-adapt-002-persona-bounded-amendments', 'noa-adapt-002-phase-b',
    'noa-adapt-002-phase-b-rework', 'noa-adapt-002-phase-c-review-amendments',
    'noa-adapt-002-phase-c-task2-state-access', 'noa-adapt-002-phase-c-task4-scope',
    'noa-adapt-002-phase-c-task6-transaction', 'noa-adapt-002-rpg-03b-chat-group',
    'noa-adapt-003a-persona-lifecycle', 'noa-adapt-004-persona-authority',
    'noa-hotfix-001-campaign-create', 'noa-incident-001-concurrency',
    'noa-v4-review-amendments', 'noa-v4-ui-manage', 'noa-v4-worldline-restart',
    'phase2', 'phase3', 'phase4', 'phase5', 'v21', 'v22', 'v222'
  ],
  // Real MCP tool chain: tools/list schema, arguments, returns and cross-tool flow.
  l3: [
    'local-host', 'local-http', 'miniflare-d1',
    'noa-adapt-002-phase-c-task7-qa-isolation',
    'noa-adapt-002-rpg-03b-remediation', 'noa-adapt-003-hosted-mcp-persona',
    'noa-v4-action-first-cut', 'noa-v4-mcp-apps', 'noa-v4-worldline-manage-mcp', 'sites-d1', 'v223'
  ],
  // Hosted compatibility, DR drills, incident forensics and scale probes.
  // Not required for every ordinary code change.
  l4: [
    'noa-infra-003', 'noa-infra-004', 'noa-infra-006a-maintenance-owner-scope',
    'noa-release-002b-maintenance', 'noa-uat-001-rpg-functional-remediation',
    'save481-like'
  ]
};

const layer = process.argv[2];
if (!Object.hasOwn(LAYERS, layer)) {
  console.error(`usage: node scripts/test-layer.mjs ${Object.keys(LAYERS).join('|')}`);
  process.exit(2);
}
const files = LAYERS[layer].map(name => `tests/${name}.test.ts`);
const started = Date.now();
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
console.log(JSON.stringify({ layer, files: files.length, ms: Date.now() - started, exit: result.status }));
process.exit(result.status ?? 1);
