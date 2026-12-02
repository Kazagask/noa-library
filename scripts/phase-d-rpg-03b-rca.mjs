#!/usr/bin/env node
// Read-only RPG-03B root-cause evidence collector.
// Inputs: R1550 backup JSON, original Batch-2 evidence, one hardened QA run.
// It never opens formal environments and never writes to input directories.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const BASELINE = '437a4d3fc14994e477643485eeaf9fec6f9f7351';
const EVIDENCE_BASELINE = '673c107be4191b737c3c71d60847b1858b7e36d6';
const EXPECTED_BACKUP_SHA256 = '80babb0ba6e5cab6166558c7dc1120791477a557f0508dda2b2b104823eb36f3';
const ORIGINAL_EVIDENCE_DIR = join(ROOT, 'reports', 'phase-d-evidence');
const DEFAULT_RUN = join(ROOT, 'reports', 'phase-d-evidence-runs', 'run-20261130T025547880Z-7AtoQL');
const OUTPUT_ROOT = join(ROOT, 'reports', 'phase-d-rpg-03b-rca');
const VIEWER = 'person.player';
const GROUP = '诸天万界聊天群';
const GROUP_RELATION = 'rel-GROUP-RESEARCH-SHARE-01-0';
const QUESTIONS = [
  '有几个群聊？', '诸天万界聊天群有几个人？', '诸天万界聊天群有哪些成员？',
  '诺娅在群里是什么身份？', '萧炎和五条悟是否属于同一个群聊？',
  '聊天群', '群聊', '群成员', '诸天万界', '群员'
];

function parseArgs(argv) {
  let backup = null;
  let run = null;
  for (const arg of argv) {
    if (arg.startsWith('--backup=')) backup = resolve(ROOT, arg.slice('--backup='.length));
    else if (arg.startsWith('--run=')) run = resolve(ROOT, arg.slice('--run='.length));
    else throw new Error(`unsupported argument: ${arg}`);
  }
  backup ??= join(ROOT, 'backups', 'R1550', 'noa-library-backup.json');
  run ??= DEFAULT_RUN;
  if (!existsSync(backup) || !statSync(backup).isFile()) throw new Error(`backup missing: ${backup}`);
  if (!existsSync(run) || !statSync(run).isDirectory()) throw new Error(`QA run dir missing: ${run}`);
  return { backup, run };
}

function shaFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
function digest(value) {
  return createHash('sha256').update(stable(value)).digest('hex');
}
function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
function knownByAllows(knownBy, viewer = VIEWER) {
  return Array.isArray(knownBy) && knownBy.length > 0 && (knownBy.includes('*') || knownBy.includes(viewer));
}
function textRows(rows) {
  return rows.map(row => ({ kind: row.kind, id: row.id, body: JSON.stringify(row.value) }));
}
function recordMatches(rows, query) {
  return rows.filter(row => row.body.includes(query)).map(row => `${row.kind}:${row.id}`);
}
function writeJson(outDir, name, value) {
  const path = join(outDir, name);
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  return path;
}

const { backup: backupPath, run: runDir } = parseArgs(process.argv.slice(2));
const backupSha256 = shaFile(backupPath);
if (backupSha256 !== EXPECTED_BACKUP_SHA256) {
  throw new Error(`R1550 backup SHA-256 mismatch: expected ${EXPECTED_BACKUP_SHA256}, got ${backupSha256}`);
}

const head = git(['rev-parse', 'HEAD']);
const status = git(['status', '--short']);
let evidenceDiffExit = 0;
try { git(['diff', '--exit-code', EVIDENCE_BASELINE, '--', 'reports/phase-d-evidence']); }
catch { evidenceDiffExit = 1; }

const evidenceNames = readdirSync(ORIGINAL_EVIDENCE_DIR).filter(name => statSync(join(ORIGINAL_EVIDENCE_DIR, name)).isFile()).sort();
const evidenceSha256 = {};
for (const name of evidenceNames) evidenceSha256[name] = shaFile(join(ORIGINAL_EVIDENCE_DIR, name));

const backup = readJson(backupPath);
const line = backup.document.campaigns['SAVE-481'].lines['wl-main'];
const sourceRows = [
  ...line.entities.map(value => ({ kind: 'entity', id: value.id, value })),
  ...line.relations.map(value => ({ kind: 'relation', id: value.id, value })),
  ...line.episodes.map(value => ({ kind: 'episode', id: value.id, value }))
];
const exactTextRows = textRows(sourceRows);
const entityIds = new Set(line.entities.map(entity => entity.id));
const groupRelation = line.relations.find(relation => relation.id === GROUP_RELATION) ?? null;

const originalEvidencePath = join(ORIGINAL_EVIDENCE_DIR, 'RPG-03B.json');
const latestEvidencePath = join(runDir, 'RPG-03B.json');
const originalRpg = readJson(originalEvidencePath);
const latestRpg = readJson(latestEvidencePath);
const mapping = readJson(join(runDir, 'phase-d-source-mapping.json'));

const recallReplay = QUESTIONS.map(query => {
  const rawMatches = recordMatches(exactTextRows, query);
  const visibleMatches = sourceRows.filter(row => {
    if (!JSON.stringify(row.value).includes(query)) return false;
    return knownByAllows(row.value.knownBy, VIEWER);
  }).map(row => `${row.kind}:${row.id}`);
  const endpointResolved = sourceRows.filter(row => {
    if (!JSON.stringify(row.value).includes(query) || !knownByAllows(row.value.knownBy, VIEWER)) return false;
    if (row.value.subject && row.value.object) {
      return entityIds.has(row.value.subject) && entityIds.has(row.value.object);
    }
    return true;
  }).map(row => `${row.kind}:${row.id}`);
  return {
    query,
    originalEvidenceHits: originalRpg.response.queries.find(item => item.query === query)?.response?.data?.hits?.length ?? null,
    latestRunHits: latestRpg.response.queries.find(item => item.query === query)?.response?.data?.hits?.length ?? null,
    rawExactSubstringMatches: rawMatches,
    rawMatchCount: rawMatches.length,
    knownByVisibleMatches: visibleMatches,
    endpointResolvedMatches: endpointResolved,
    firstBlockingLayer: rawMatches.length === 0
      ? 'query_not_in_exact_id_alias_event_or_bounded_LIKE_text'
      : visibleMatches.length === 0
        ? 'cognition_knownBy_filter'
        : endpointResolved.length === 0
          ? 'relation_endpoint_visibility'
          : 'no_further_static_block'
  };
});

const adjacentIds = [...new Set(latestRpg.response.adjacency.map(row => row.relation_id))];
const traverseTrace = adjacentIds.map(relationId => {
  const relation = line.relations.find(item => item.id === relationId) ?? null;
  const viewerAllowed = knownByAllows(relation?.knownBy, VIEWER);
  const missingEndpoints = relation
    ? [relation.subject, relation.object].filter(id => id && !entityIds.has(id))
    : ['relation_doc_missing'];
  const firstBlock = !relation
    ? 'relation_doc_missing'
    : !viewerAllowed
      ? 'relation_knownBy_denies_player'
      : missingEndpoints.length
        ? 'endpoint_entity_missing'
        : 'would_be_added';
  return {
    relationId,
    existsInBackup: Boolean(relation),
    subject: relation?.subject ?? null,
    object: relation?.object ?? null,
    knownBy: relation?.knownBy ?? null,
    viewerAllowed,
    missingEndpoints,
    firstBlock,
    isGroupRelation: relationId === GROUP_RELATION
  };
});

const missingEndpointRelations = line.relations.filter(relation => {
  return !entityIds.has(relation.subject) || !entityIds.has(relation.object);
}).map(relation => ({
  id: relation.id,
  subject: relation.subject,
  object: relation.object,
  missing: [relation.subject, relation.object].filter(id => !entityIds.has(id)),
  knownByViewerAllowed: knownByAllows(relation.knownBy, VIEWER)
}));

const episodeRefCounts = {};
let episodesWithNonFirstClassRefs = 0;
for (const episode of line.episodes) {
  const missing = (episode.entities ?? []).filter(id => !entityIds.has(id));
  if (!missing.length) continue;
  episodesWithNonFirstClassRefs++;
  for (const id of missing) episodeRefCounts[id] = (episodeRefCounts[id] ?? 0) + 1;
}

const businessMembers = originalRpg.response.business?.restored_members ?? [];
const sourceMembers = originalRpg.response.sourceState?.restored_members ?? [];
const extraMembers = businessMembers.filter(member => !sourceMembers.includes(member));
const missingFromBusiness = sourceMembers.filter(member => !businessMembers.includes(member));
const pendingGroupEvents = (line.working?.pendingEvents ?? []).map((event, index) => ({ index, event }))
  .filter(({ event }) => JSON.stringify(event).includes(GROUP) || extraMembers.some(member => JSON.stringify(event).includes(member)))
  .map(({ index, event }) => ({
    index,
    id: event.id,
    status: event.status,
    action: event.action ?? null,
    sourceEventId: event.sourceEventId ?? null,
    planGroupRestoredMembers: event.plan?.group?.restored_members ?? null,
    planMember: event.plan?.member ?? null
  }));

const aliasIndexKeysForGroup = sourceRows.filter(row => {
  const names = [row.value?.name, ...(Array.isArray(row.value?.aliases) ? row.value.aliases : [])].filter(Boolean);
  return names.includes(GROUP);
}).map(row => `${row.kind}:${row.id}`);
const eventIndexKeysForGroup = sourceRows.filter(row => row.value?.sourceEventId && JSON.stringify(row.value).includes(GROUP))
  .map(row => ({ row: `${row.kind}:${row.id}`, memoryEventIndexKey: `${row.value.sourceEventId}:${row.id}` }));

const baseline = {
  head,
  worktreeStatus: status || '(clean)',
  originalEvidenceBaseline: EVIDENCE_BASELINE,
  originalEvidenceGitDiffExit: evidenceDiffExit,
  originalEvidenceCount: evidenceNames.length,
  originalEvidenceSha256: evidenceSha256,
  originalEvidenceDigest: digest(evidenceSha256),
  backupPath: relative(ROOT, backupPath),
  backupSha256,
  qaRun: relative(ROOT, runDir),
  qaRunRpgEvidenceSha256: shaFile(latestEvidencePath),
  sourceMappingSha256: shaFile(join(runDir, 'phase-d-source-mapping.json')),
  noFormalEnvironmentAccess: true
};

const callChain = {
  scopeRemap: {
    source: mapping.sourceSha256,
    sourceDocument: mapping.sourceDocumentSha256,
    transformedDocument: mapping.transformedDocumentSha256,
    mapping: mapping.mapping
  },
  stages: [
    {
      stage: 'R1550 backup',
      finding: 'Group exists as relation object, episode entity string, and state extension; no first-class entity row.',
      evidence: { groupRelation: GROUP_RELATION, object: GROUP, entityCount: line.entities.length, groupEntityFound: entityIds.has(GROUP) }
    },
    {
      stage: 'QA fixture transform',
      finding: 'Namespace-only remap; entity/relation/episode rows are not augmented with a group entity.',
      evidence: { mappingAddedField: mapping.mapping.addedField, transformedDocumentSha256: mapping.transformedDocumentSha256 }
    },
    {
      stage: 'Index build',
      finding: 'Adjacency is built from raw relation subject/object strings. memory.alias is built only from row.name/row.aliases; group string appears as object/entity-array value, not a name/alias field.',
      evidence: { aliasIndexKeysForGroup: aliasIndexKeysForGroup, eventIndexKeysForGroup: eventIndexKeysForGroup }
    },
    {
      stage: 'memory_recall',
      finding: 'Exact-id/name/alias/event lookup first; bounded body LIKE second; cognition guard requires knownBy match and, for relations, both endpoints visible.',
      evidence: { queryReplay: recallReplay }
    },
    {
      stage: 'memory_traverse',
      finding: 'Relation docs are filtered by knownBy before adjacency expansion; surviving edges additionally require both endpoint entities visible.',
      evidence: { adjacentRelationTrace: traverseTrace, observedEdges: latestRpg.response.traverse?.data?.edges?.length ?? null }
    }
  ],
  codeLandmarks: [
    'apps/sites/src/storage-v3.js:177-190 memoryIndexStatements (name/aliases/sourceEventId only)',
    'apps/sites/src/storage-v3.js:342-366 promoteV3 memory rows, tier indexes, edge/adjacency indexes',
    'apps/sites/src/storage-v3.js:1110-1289 memoryRecallV3 resolution and cognition filtering',
    'apps/sites/src/storage-v3.js:1291-1386 memoryTraverseV3 endpoint and relation visibility',
    'packages/edge/domain.ts:43-46 knownByAllows exact viewer or wildcard'
  ]
};

const replay = {
  verdict: 'ROOT_CAUSE_REPLAY_COMPLETE',
  originalEvidence: {
    requiredQuestions: originalRpg.request.questions,
    zeroHitQuestions: originalRpg.response.queries.filter(item => originalRpg.request.questions.includes(item.query) && item.response?.data?.hits?.length === 0).map(item => item.query),
    traverseEdges: originalRpg.response.traverse?.data?.edges?.length ?? null,
    adjacencyRows: originalRpg.response.adjacency?.length ?? null,
    groupRelationRowFound: Boolean(originalRpg.response.relationRow)
  },
  latestRun: {
    requiredQuestions: latestRpg.request.questions,
    zeroHitQuestions: latestRpg.response.queries.filter(item => latestRpg.request.questions.includes(item.query) && item.response?.data?.hits?.length === 0).map(item => item.query),
    traverseEdges: latestRpg.response.traverse?.data?.edges?.length ?? null,
    adjacencyRows: latestRpg.response.adjacency?.length ?? null,
    groupRelationRowFound: Boolean(latestRpg.response.relationRow)
  },
  queryReplay: recallReplay,
  traverseTrace,
  groupSpecific: {
    relationId: GROUP_RELATION,
    relationFound: Boolean(groupRelation),
    relationKnownBy: groupRelation?.knownBy ?? null,
    playerAllowedByKnownBy: knownByAllows(groupRelation?.knownBy, VIEWER),
    objectEntityFound: entityIds.has(GROUP),
    firstBlockForPlayerTraverse: 'relation_knownBy_denies_player',
    secondBlockForPlayerTraverse: 'group_endpoint_has_no_first_class_entity',
    aliasIndexKeysForGroup,
    eventIndexKeysForGroup
  }
};

const scopeImpact = {
  entityCount: line.entities.length,
  relationCount: line.relations.length,
  episodeCount: line.episodes.length,
  playerVisibleEntities: line.entities.filter(entity => knownByAllows(entity.knownBy, VIEWER)).length,
  playerVisibleRelations: line.relations.filter(relation => knownByAllows(relation.knownBy, VIEWER)).length,
  playerVisibleEpisodes: line.episodes.filter(episode => knownByAllows(episode.knownBy, VIEWER)).length,
  relationsWithMissingFirstClassEndpoint: missingEndpointRelations.length,
  relationsWithMissingFirstClassEndpointSamples: missingEndpointRelations,
  episodesWithNonFirstClassEntityRefs: episodesWithNonFirstClassRefs,
  topNonFirstClassEpisodeRefs: Object.entries(episodeRefCounts).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([id, count]) => ({ id, count })),
  interpretation: 'The group endpoint issue is one instance of a broader canonical-ID/reference alignment gap; no fact was missing from the backup.'
};

const memberProjection = {
  group: GROUP,
  businessRestoredMembers: businessMembers,
  sourceStateRestoredMembers: sourceMembers,
  businessCount: businessMembers.length,
  sourceStateCount: sourceMembers.length,
  extraInBusiness: extraMembers,
  missingFromBusiness: missingFromBusiness,
  businessCompleteFlag: originalRpg.response.business?.member_list_complete ?? null,
  sourceCompleteFlag: originalRpg.response.sourceState?.member_list_complete ?? null,
  businessGroupAlias: originalRpg.response.business?.group_alias ?? null,
  relatedPendingEvents: pendingGroupEvents,
  conclusion: '7 vs 6 is a source-data projection divergence: pending event MULTIVERSE-GROUP-1-TANJIRO-01 (status joined) appears in business projection but not sourceState; neither projection claims completeness.'
};

mkdirSync(OUTPUT_ROOT, { recursive: true });
const outDir = mkdtempSync(join(OUTPUT_ROOT, 'rca-'));
const files = {
  baseline: writeJson(outDir, 'baseline.json', baseline),
  callChain: writeJson(outDir, 'call-chain.json', callChain),
  replay: writeJson(outDir, 'recall-traverse-replay.json', replay),
  scopeImpact: writeJson(outDir, 'scope-impact.json', scopeImpact),
  memberProjection: writeJson(outDir, 'member-projection.json', memberProjection)
};
const index = {
  generatedAt: new Date().toISOString(),
  verdict: scopeImpact.relationsWithMissingFirstClassEndpoint > 0 && replay.groupSpecific.playerAllowedByKnownBy === false ? 'ROOT_CAUSE_SUPPORTED' : 'REVIEW_REQUIRED',
  outputDir: relative(ROOT, outDir),
  files: Object.fromEntries(Object.entries(files).map(([key, path]) => [key, { path: relative(ROOT, path), sha256: shaFile(path) }])),
  script: relative(ROOT, process.argv[1] ?? join(ROOT, 'scripts', 'phase-d-rpg-03b-rca.mjs')),
  scriptSha256: shaFile(process.argv[1] ?? join(ROOT, 'scripts', 'phase-d-rpg-03b-rca.mjs'))
};
writeJson(outDir, 'evidence-index.json', index);

console.log(`RPG-03B-RCA-EVIDENCE ${index.verdict} ${index.outputDir}`);
console.log(`BASELINE evidence_git_diff_exit=${evidenceDiffExit} original_count=${evidenceNames.length} aggregate=${baseline.originalEvidenceDigest}`);
console.log(`RECALL zero_hit_questions=${replay.originalEvidence.zeroHitQuestions.length}/${replay.originalEvidence.requiredQuestions.length} traverse_edges=${replay.originalEvidence.traverseEdges} adjacency_rows=${replay.originalEvidence.adjacencyRows}`);
console.log(`SCOPE player_visible_relations=${scopeImpact.playerVisibleRelations}/${scopeImpact.relationCount} missing_endpoint_relations=${scopeImpact.relationsWithMissingFirstClassEndpoint}`);
