#!/usr/bin/env node
/**
 * NOA-ADAPT-002 Task 7 — offline QA isolation attestation.
 *
 * This script NEVER performs a network call. It validates that a proposed QA
 * environment is explicitly labelled, host-allowlisted, QA-scoped and separated
 * from the configured production owner/campaign. The real replay remains
 * `scripts/sites-qa-replay.mjs` and requires separate authorization.
 *
 * Usage:
 *   node scripts/qa-isolation-plan.mjs --plan
 *   node scripts/qa-isolation-plan.mjs --check
 */
const mode = process.argv.includes('--check') ? 'check' : process.argv.includes('--plan') ? 'plan' : null;
if (!mode) {
  console.error('用法：node scripts/qa-isolation-plan.mjs --plan|--check（不做任何网络请求）');
  process.exit(2);
}

const env = process.env;
const failures = [];
const checks = [];
const pass = (name, detail = {}) => checks.push({ name, ok: true, ...detail });
const fail = (name, detail = {}) => { checks.push({ name, ok: false, ...detail }); failures.push(name); };
const prefix = (value, wanted) => typeof value === 'string' && value.toLowerCase().startsWith(wanted.toLowerCase());

const rawUrl = env.NOA_QA_MCP_URL;
let host = null;
if (!rawUrl) fail('MCP URL is present');
else {
  try {
    const url = new URL(rawUrl);
    if (!['https:', 'http:'].includes(url.protocol)) fail('MCP URL uses http(s)');
    else pass('MCP URL uses http(s)', { protocol: url.protocol });
    host = url.hostname.toLowerCase();
    pass('MCP URL parses', { host });
  } catch {
    fail('MCP URL parses');
  }
}

const allowedHosts = String(env.NOA_QA_ALLOWED_HOSTS ?? '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
if (!allowedHosts.length) fail('NOA_QA_ALLOWED_HOSTS is explicitly configured');
else pass('NOA_QA_ALLOWED_HOSTS is explicitly configured', { count: allowedHosts.length });
if (host && !allowedHosts.includes(host)) fail('MCP host is allowlisted', { host, allowedHosts });
else if (host) pass('MCP host is allowlisted', { host });

const owner = env.NOA_QA_OWNER;
if (!owner) fail('NOA_QA_OWNER is present');
else if (!prefix(owner, 'QA-') && !prefix(owner, 'qa_')) fail('NOA_QA_OWNER uses the QA namespace', { owner });
else pass('NOA_QA_OWNER uses the QA namespace');

const campaignId = env.NOA_QA_CAMPAIGN;
if (!campaignId) fail('NOA_QA_CAMPAIGN is present');
else if (!prefix(campaignId, 'QA-') && !prefix(campaignId, 'qa_')) fail('NOA_QA_CAMPAIGN uses the QA namespace', { campaignId });
else pass('NOA_QA_CAMPAIGN uses the QA namespace');

const worldlineId = env.NOA_QA_WORLDLINE;
if (worldlineId !== 'wl-qa') fail('NOA_QA_WORLDLINE is wl-qa', { worldlineId });
else pass('NOA_QA_WORLDLINE is wl-qa');

const token = env.NOA_QA_ISOLATION_TOKEN;
if (!token || !token.startsWith('QA-ISOLATED-')) fail('NOA_QA_ISOLATION_TOKEN has the isolated prefix');
else pass('NOA_QA_ISOLATION_TOKEN has the isolated prefix');

const label = env.NOA_QA_ENVIRONMENT_LABEL;
if (!label || !label.startsWith('QA-ADAPT-002')) fail('NOA_QA_ENVIRONMENT_LABEL is QA-ADAPT-002');
else pass('NOA_QA_ENVIRONMENT_LABEL is QA-ADAPT-002', { label });

const productionOwner = env.NOA_QA_PRODUCTION_OWNER;
if (productionOwner && owner && owner.toLowerCase() === productionOwner.toLowerCase()) fail('QA owner is not the production owner');
else pass('QA owner is not the production owner');
const productionCampaign = env.NOA_QA_PRODUCTION_CAMPAIGN;
if (productionCampaign && campaignId && campaignId.toLowerCase() === productionCampaign.toLowerCase()) fail('QA campaign is not the production campaign');
else pass('QA campaign is not the production campaign');

const report = {
  mode,
  environmentLabel: label ?? null,
  target: { host, owner, campaignId, worldlineId },
  network: 'not-contacted',
  hostedExecution: 'BLOCKED — separate authorization required',
  requiredResources: {
    independentD1: true,
    independentWorkerEndpoint: true,
    independentAuthorityPointer: true,
    independentPersonaAndLedger: true,
    verifiedRestoreCopy: true,
    separateIdempotencyNamespace: true,
    noQaToProductionSedimentation: true
  },
  checks,
  ok: failures.length === 0,
  failures
};
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 2);
