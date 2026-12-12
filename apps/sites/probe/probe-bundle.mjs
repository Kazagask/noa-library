/**
 * REVIEW-009A probe asset bundle: the exact Program, UI assets and Configs
 * that NOA publishes through action_manage. No Worker code changes are needed
 * to move the probe from asset V1 to V2.
 */
import '../src/shared-hash.ts';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../../../packages/core/shared.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
export const FORMAT = 'html-interactive/v1';
export const CAMPAIGN = 'PROBE009A';
export const WORLDLINE = 'wl-main';
export const ACTION_ID = 'probe.note';
export const SURFACE = 'probe.interactive';
export const ASSET_ID = 'probe.interactive.panel';

const read = name => readFileSync(join(HERE, name), 'utf8');

export function programOf(version, source) {
  return {
    schema: 'noa-v4-action-program/v1',
    programId: 'probe.interactive.program',
    version,
    language: 'javascript',
    source,
    digest: sha256(source)
  };
}

export function interactiveAssetOf(version, html) {
  return {
    schema: 'noa-v4-ui-asset/v1',
    assetId: ASSET_ID,
    version,
    surface: SURFACE,
    format: FORMAT,
    html,
    bindings: []
  };
}

export function configOf(version, program, asset) {
  return {
    schema: 'noa-v4-action-config/v1',
    actionId: ACTION_ID,
    version,
    campaignId: CAMPAIGN,
    rule: {
      kind: 'noa-v4-action-program/v1',
      program: { programId: program.programId, version: program.version, digest: program.digest },
      params: { note: 'string', tag: 'string', budget: 'integer' },
      stateScope: {
        reads: ['extension.probe.count'],
        writes: ['extension.probe.count', 'extension.probe.last']
      },
      limits: { rngBudget: 0, maxEffects: 4 }
    },
    ui: {
      surface: asset.surface,
      assetId: asset.assetId,
      assetVersion: asset.version,
      assetDigest: sha256({ ...asset, digest: undefined })
    }
  };
}

export function probeBundle() {
  const program = programOf(1, read('probe-program.js'));
  const assetV1 = interactiveAssetOf(1, read('interactive-ui-v1.html'));
  const assetV2 = interactiveAssetOf(2, read('interactive-ui-v2.html'));
  return {
    program,
    assetV1,
    assetV2,
    configV1: configOf(1, program, assetV1),
    configV2: configOf(2, program, assetV2)
  };
}
