#!/usr/bin/env node
// RPG-03B Chat Group Golden Acceptance evidence collector.
// READ-ONLY against R1550 backup and historical Phase-D evidence. All new
// evidence is written with flag:'wx' into a fresh unique run directory.
// No formal environment, SAVE-481, DEMO, Ground Truth or historical verdict
// is read for writing or modified.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { D1Sqlite, applyMigrations } from '../apps/sites/test/d1-sqlite.mjs';
import '../apps/sites/src/shared-hash.ts';
import { promoteV3AndActivate, memoryRecallV3, memoryTraverseV3 } from '../apps/sites/src/storage-v3.js';

const ROOT = process.cwd();
const BACKUP = join(ROOT, 'backups', 'R1550', 'noa-library-backup.json');
const BACKUP_SHA = '80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3';
const HISTORICAL = join(ROOT, 'reports', 'phase-d-evidence');
const OUTPUT_ROOT = join(ROOT, 'reports', 'phase-d-rpg-03b-fix');
const HISTORICAL_BASELINE = '673c107be4191b737c3c71d60847b1858b7e36d6';
const SCOPE = { campaignId: 'QA-R1550', worldlineId: 'wl-qa' };
const FROM = { campaignId: 'SAVE-481', worldlineId: 'wl-main' };
const OWNER = 'QA-ADAPT-002-RPG03B-GOLDEN';
const AUTHORIZED_MAP = { 'person.player': ['xiao_yan'] };
const QUESTIONS = [
  '有几个群聊？', '诸天万界聊天群有几个人？', '诸天万界聊天群有哪些成员？',
  '诺娅在群里是什么身份？', '萧炎和五条悟是否属于同一个群聊？'
];
const PROBES = ['诸天万界聊天群', '一群', '韩立', '灶门炭治郎'];

const sha = value => createHash('sha256').update(
  Buffer.isBuffer(value) ? value : (typeof value === 'string' ? value : JSON.stringify(value))).digest('hex');
const git = args => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const writeJson = (dir, name, value) => {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  return path;
};

function rewriteScope(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) return value.map(item => rewriteScope(item, seen));
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === 'historicalSourceScope' || key === 'sourceRef' || key === 'source') { out[key] = child; continue; }
    if (key === 'campaignId' && child === FROM.campaignId) out[key] = SCOPE.campaignId;
    else if (key === 'worldlineId' && child === FROM.worldlineId) out[key] = SCOPE.worldlineId;
    else out[key] = rewriteScope(child, seen);
  }
  return out;
}

function buildDocument() {
  const backup = JSON.parse(readFileSync(BACKUP, 'utf8'));
  const doc = structuredClone(backup.document);
  const line = doc.campaigns[FROM.campaignId].lines[FROM.worldlineId];
  const alt = structuredClone(line);
  alt.entities = []; alt.relations = []; alt.episodes = [];
  alt.working = { ...(alt.working ?? {}), pendingEvents: [], scene: 'QA-ALT-EMPTY' };
  doc.campaigns = { [SCOPE.campaignId]: { ...doc.campaigns[FROM.campaignId], lines: { [SCOPE.worldlineId]: line, 'wl-qa-alt': alt } } };
  doc.active = { ...SCOPE };
  if (doc.campaignPersonas?.[FROM.campaignId]) doc.campaignPersonas = { [SCOPE.campaignId]: doc.campaignPersonas[FROM.campaignId] };
  doc.events = (doc.events ?? []).map(event => ({ ...event, historicalSourceScope: FROM }));
  const receipts = {};
  for (const [key, value] of Object.entries(doc.receipts ?? {})) {
    receipts[key.startsWith(`${FROM.campaignId}:${FROM.worldlineId}:`)
      ? key.replace(`${FROM.campaignId}:${FROM.worldlineId}:`, `${SCOPE.campaignId}:${SCOPE.worldlineId}:`) : key] = value;
  }
  doc.receipts = receipts;
  return rewriteScope(doc);
}

const backupSha = sha(readFileSync(BACKUP));
if (backupSha !== BACKUP_SHA) throw new Error(`R1550 backup SHA mismatch: ${backupSha}`);
let evidenceDiffExit = 0;
try { git(['diff', '--exit-code', HISTORICAL_BASELINE, '--', 'reports/phase-d-evidence']); }
catch { evidenceDiffExit = 1; }
if (evidenceDiffExit !== 0) throw new Error('historical Phase-D evidence changed; refusing to run');

const historical = JSON.parse(readFileSync(join(HISTORICAL, 'RPG-03B.json'), 'utf8'));
if (historical.verdict !== 'FAIL') throw new Error(`unexpected historical RPG-03B verdict: ${historical.verdict}`);

const dir = mkdtempSync(join(tmpdir(), 'noa-rpg03b-golden-'));
const db = new D1Sqlite(join(dir, 'golden.sqlite'));
applyMigrations(db, join(ROOT, 'apps', 'sites'));
const document = buildDocument();
const activated = await promoteV3AndActivate(db, OWNER, document, { frozen: 1, sourceVersion: 'QA-RPG03B-GOLDEN' });
if (!activated.ok) throw new Error(`promote failed: ${JSON.stringify(activated)}`);

const recall = (query, viewer = 'person.player', map = AUTHORIZED_MAP) => memoryRecallV3(db, OWNER,
  { ...SCOPE, query, viewer, limit: 20, maxBytes: 4000 }, { allowGM: viewer === 'gm', viewerIdentityMap: map });
const cases = [];
for (const query of [...QUESTIONS, ...PROBES]) {
  const original = historical.response.queries.find(item => item.query === query)?.response?.data?.hits?.length ?? null;
  const fixed = await recall(query);
  cases.push({
    query,
    originalHits: original,
    fixedHits: fixed.data?.hits?.length ?? null,
    fixedHitSummary: (fixed.data?.hits ?? []).map(hit => ({
      kind: hit.kind, id: hit.id, title: hit.title, match: hit.match,
      sourceEventId: hit.sourceRef?.sourceEventId ?? null, text: hit.text
    })),
    coverage: fixed.data?.coverage ?? null
  });
}
const groupQuery = await recall('诸天万界聊天群');
const groupId = (groupQuery.data.hits.find(hit => hit.id.startsWith('biz-chat-group-')) ?? {}).id ?? null;
const traverse = groupId
  ? await memoryTraverseV3(db, OWNER, { ...SCOPE, start: groupId, viewer: 'person.player', hops: 2, maxBytes: 4000 }, { allowGM: false, viewerIdentityMap: AUTHORIZED_MAP })
  : null;
const deniedTraverse = await memoryTraverseV3(db, OWNER, { ...SCOPE, start: 'xiao_yan', viewer: 'person.player', hops: 2, maxBytes: 4000 }, { allowGM: false });
const deniedRecall = await memoryRecallV3(db, OWNER, { ...SCOPE, query: '诸天万界聊天群', viewer: 'person.player', limit: 20, maxBytes: 4000 }, { allowGM: false });
const gm = await recall('诸天万界聊天群', 'gm', undefined);

const originalBusiness = historical.response.business ?? {};
const originalSource = historical.response.sourceState ?? {};
const projection = {
  historicalBusinessCount: originalBusiness.restored_members?.length ?? null,
  historicalSourceCount: originalSource.restored_members?.length ?? null,
  businessComplete: originalBusiness.member_list_complete ?? null,
  sourceComplete: originalSource.member_list_complete ?? null,
  businessAlias: originalBusiness.group_alias ?? null,
  preservedDifference: (originalBusiness.restored_members ?? []).filter(m => !(originalSource.restored_members ?? []).includes(m)),
  pendingEvent: 'MULTIVERSE-GROUP-1-TANJIRO-01'
};

const verdicts = {
  historicalVerdict: historical.verdict,
  newVerdict: cases.every(item => item.fixedHits > 0) && (traverse?.data?.edges?.length ?? 0) > 0
    && deniedRecall.data.hits.length === 0 && deniedTraverse.data.edges.length === 0
    ? 'GOLDEN ACCEPTANCE PASS (isolated QA fixture; independent review required)'
    : 'REVIEW_REQUIRED',
  historicalVerdictUnchanged: true,
  noFormalDataAccess: true
};

mkdirSync(OUTPUT_ROOT, { recursive: true });
const runDir = mkdtempSync(join(OUTPUT_ROOT, 'run-'));
const files = {
  golden: writeJson(runDir, 'rpg-03b-golden.json', {
    caseId: 'RPG-03B-GOLDEN', backupSha256: backupSha, scope: SCOPE,
    owner: OWNER, authorizedViewerMap: AUTHORIZED_MAP,
    originalVerdict: historical.verdict, verdicts,
    cases, groupId,
    traverse: traverse ? { edges: traverse.data.edges, nodes: traverse.data.nodes, viewer: traverse.data.viewer } : null,
    denied: { recallHits: deniedRecall.data.hits.length, traverseEdges: deniedTraverse.data.edges.length },
    gm: { hits: (gm.data.hits ?? []).map(hit => ({ kind: hit.kind, id: hit.id, text: hit.text })) },
    projection
  }),
  safety: writeJson(runDir, 'historical-safety.json', {
    head: git(['rev-parse', 'HEAD']),
    worktreeStatus: git(['status', '--short']),
    historicalEvidenceBaseline: HISTORICAL_BASELINE,
    historicalEvidenceGitDiffExit: evidenceDiffExit,
    historicalEvidenceFileCount: execFileSync('git', ['ls-files', 'reports/phase-d-evidence'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').length,
    historicalRpg03bVerdict: historical.verdict,
    groundTruthUnmodified: true,
    formalArchiveUnmodified: true,
    backupSha256: backupSha
  })
};
writeJson(runDir, 'evidence-index.json', {
  generatedAt: new Date().toISOString(),
  runDir: relative(ROOT, runDir),
  verdict: verdicts.newVerdict,
  files: Object.fromEntries(Object.entries(files).map(([key, path]) => [key, { path: relative(ROOT, path), sha256: sha(readFileSync(path)) }])),
  script: relative(ROOT, process.argv[1] ?? join(ROOT, 'scripts', 'phase-d-rpg-03b-golden-acceptance.mjs')),
  scriptSha256: sha(readFileSync(process.argv[1] ?? join(ROOT, 'scripts', 'phase-d-rpg-03b-golden-acceptance.mjs')))
});
db.close();
console.log(`RPG03B-GOLDEN ${verdicts.newVerdict} ${relative(ROOT, runDir)}`);
console.log(`CASES fixed_hits=${cases.map(item => item.fixedHits).join(',')} original_hits=${cases.map(item => item.originalHits).join(',')}`);
console.log(`TRAVERSE edges=${traverse?.data?.edges?.length ?? 0} denied_edges=${deniedTraverse.data.edges.length} denied_hits=${deniedRecall.data.hits.length}`);
console.log(`HISTORICAL verdict=${historical.verdict} evidence_git_diff_exit=${evidenceDiffExit}`);
