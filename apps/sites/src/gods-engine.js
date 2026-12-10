/**
 * GODS V0.8 deterministic settlement kernel.
 *
 * This is a focused rule evaluator, not an Action SDK. It performs no I/O and
 * owns no storage primitives. The versioned rule catalog is supplied by the
 * immutable Action config; the locked game input is supplied by authoritative
 * worldline state. The caller commits every result in one existing V3 batch.
 *
 * Rule baseline: NOA-GODS-CONTRACT-001 (489 lines / 44,455 bytes) and the
 * approved supplement NOA-GODS-CONTRACT-001A. See reports/noa-gods-contract-lock-record.md.
 */

import { sha256, isObject, deterministicRoll } from '../../../packages/core/shared.ts';

export const GODS_CONTRACT_HASH = '3bde3306d26e65d6babc229e1c6cd384a0492a0db510be1270b9c029dccfa971';
export const GODS_SUPPLEMENT_HASH = 'c643ac0d7ff4a8fdec19f52aba9ff251757bc1543266fba2b02704183ff3bc84';

const ROLES = ['TOP', 'JGL', 'MID', 'ADC', 'SUP'];
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const roundHalfUp = value => Math.floor(value + 0.5);
const mean = values => values.reduce((total, value) => total + value, 0) / values.length;
const dot = (values, weights) => values.reduce((total, value, index) => total + value * weights[index], 0);
const sortedIds = entries => [...entries].sort((a, b) => b.bonus - a.bonus || String(a.id).localeCompare(String(b.id)));
const capped = (entries, cap, sign) => {
  let used = 0;
  const applied = [];
  for (const entry of sortedIds(entries)) {
    if (entry.bonus <= 0) continue;
    const room = cap - used;
    if (room <= 0) break;
    const contribution = Math.min(entry.bonus, room);
    used += contribution;
    applied.push({ ...entry, contribution, consumed: contribution > 0 });
  }
  return { total: sign * used, applied };
};
const invalid = (code, message) => ({ failure: { ok: false, code, message } });
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const plainKeys = value => isObject(value) && !Array.isArray(value)
  && Object.keys(value).every(key => key !== '__proto__' && key !== 'prototype' && key !== 'constructor');
const boundedString = (value, max = 64) => typeof value === 'string' && value.length > 0 && value.length <= max;
const boundedInt = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;
const prepObject = value => value === undefined || plainKeys(value) ? (value ?? {}) : null;
const hexItemKey = item => item.instanceId ?? `${item.owner ?? ''}:${item.id}`;
const PLAYING_FROM_BEHIND = 'PLAYING_FROM_BEHIND';

/** Resolve a nightmare owner to a legal current starter, or to the whole team. */
function nightmareOwnerQualifies(owner, side, catalog, game) {
  if (owner === side) return true;
  if (typeof owner !== 'string' || !owner.startsWith(`${side}/`)) return false;
  const playerName = owner.slice(side.length + 1);
  if (!boundedString(playerName, 32)) return false;
  return ROLES.some(role => {
    const player = catalog.teams[side]?.players?.[role];
    return player?.name === playerName && boundedString(game.picks?.[side]?.[role], 32);
  });
}

/** Validate the versioned rule catalog carried by an immutable Action config. */
export function validateGodsRule(gods) {
  if (!plainKeys(gods)) return invalid('invalid_arguments', 'gods 规则不是合法对象');
  const allowed = ['mode', 'ruleVersion', 'contractHash', 'supplementHash', 'catalogHash', 'catalog'];
  if (!Object.keys(gods).every(key => allowed.includes(key))) return invalid('invalid_arguments', 'gods 规则含未知字段');
  if (gods.mode !== 'gods_v08') return invalid('unsupported_engine', '仅支持 gods_v08 结算引擎');
  if (gods.ruleVersion !== '0.8') return invalid('unsupported_rule_version', '仅支持累计 V0.8 规则');
  if (gods.contractHash !== GODS_CONTRACT_HASH || gods.supplementHash !== GODS_SUPPLEMENT_HASH)
    return invalid('contract_hash_mismatch', '规则契约哈希与锁定基线不一致');
  if (typeof gods.catalogHash !== 'string' || !/^[0-9a-f]{64}$/.test(gods.catalogHash))
    return invalid('invalid_arguments', 'catalogHash 无效');
  const catalog = gods.catalog;
  if (!plainKeys(catalog)) return invalid('invalid_arguments', '规则目录不是合法对象');
  if (JSON.stringify(catalog).length > 60000) return invalid('invalid_arguments', '规则目录超出 60000 字节预算');
  if (sha256(catalog) !== gods.catalogHash) return invalid('catalog_hash_mismatch', '规则目录摘要不一致');
  const sections = ['teams', 'tactics', 'tags', 'meta', 'signatures', 'counters', 'hexes', 'nightmares', 'bonds', 'rivals'];
  if (!sections.every(section => plainKeys(catalog[section]))) return invalid('invalid_arguments', '规则目录缺少合法分节');
  const teamIds = Object.keys(catalog.teams);
  if (teamIds.length < 2 || teamIds.length > 32) return invalid('invalid_arguments', '队伍目录必须有 2–32 支队');
  for (const teamId of teamIds) {
    const team = catalog.teams[teamId];
    if (!plainKeys(team) || !boundedInt(team.difficulty, 1, 6) || !boundedInt(team.synergy, 0, 100)
      || !plainKeys(team.players) || Object.keys(team.players).length !== 5)
      return invalid('invalid_arguments', `队伍 ${teamId} 目录不完整`);
    for (const role of ROLES) {
      const player = team.players[role];
      if (!plainKeys(player) || !boundedString(player.name, 32) || !Array.isArray(player.attrs)
        || player.attrs.length !== 5 || !player.attrs.every(value => boundedInt(value, 0, 100)))
        return invalid('invalid_arguments', `队伍 ${teamId}/${role} 属性无效`);
    }
  }
  if (Object.keys(catalog.tactics).length < 1 || Object.keys(catalog.tactics).length > 32)
    return invalid('invalid_arguments', '战术目录超出 1–32 项');
  for (const [id, tactic] of Object.entries(catalog.tactics)) {
    if (!plainKeys(tactic) || !Array.isArray(tactic.weights) || tactic.weights.length !== 5
      || !tactic.weights.every(value => typeof value === 'number' && value >= 0 && value <= 1)
      || Math.abs(tactic.weights.reduce((a, b) => a + b, 0) - 1) > 0.001
      || !boundedString(tactic.fitTag, 32) || !Array.isArray(tactic.roles)
      || !tactic.roles.every(role => ROLES.includes(role)))
      return invalid('invalid_arguments', `战术 ${id} 定义无效`);
    if (tactic.fitTag === 'flex' || tactic.fitTag === 'changed plan')
      return invalid('unsupported_mechanic', `战术 ${id} 的 flex/changed plan 布尔适配尚未实现`);
  }
  for (const section of ['tags', 'meta', 'signatures']) {
    for (const value of Object.values(catalog[section])) {
      if (!Array.isArray(value) && !plainKeys(value)) return invalid('invalid_arguments', `${section} 分节无效`);
    }
  }
  for (const value of Object.values(catalog.counters)) {
    if (!boundedString(value, 32)) return invalid('invalid_arguments', 'counters 分节无效');
  }
  for (const [id, value] of Object.entries(catalog.hexes)) {
    if (!plainKeys(value) || !['T', 'C', 'P'].includes(value.check) || !boundedString(value.trigger, 32))
      return invalid('invalid_arguments', `hex ${id} 定义无效`);
    if (id !== 'G16' && !boundedInt(value.bonus, 1, 12))
      return invalid('invalid_arguments', `hex ${id} bonus 无效`);
    if (id === 'G16' && value.bonus !== 0)
      return invalid('invalid_arguments', 'G16 基础 bonus 必须为 0');
  }
  for (const [id, value] of Object.entries(catalog.nightmares)) {
    const triggers = ['opponentRegion', 'opponentTeam', 'stage', 'opponentStarter'];
    if (!plainKeys(value) || !['T', 'C'].includes(value.check) || !boundedInt(value.penalty, 1, 10)
      || !boundedString(value.owner, 64) || !plainKeys(value.trigger)
      || !triggers.includes(value.trigger.type) || !boundedString(value.trigger.value, 32))
      return invalid('invalid_arguments', `nightmare ${id} 定义无效`);
  }
  for (const [id, value] of Object.entries({ ...catalog.bonds, ...catalog.rivals })) {
    if (!plainKeys(value) || !['T', 'C'].includes(value.check) || !boundedInt(value.bonus, 1, 6)
      || !Array.isArray(value.tags) || !value.tags.every(tag => boundedString(tag, 32)))
      return invalid('invalid_arguments', `relationship ${id} 定义无效`);
  }
  return { valid: true };
}

function triggerMatches(trigger, catalog, game, side, opponent) {
  if (!trigger) return true;
  if (!plainKeys(trigger)) return false;
  if (trigger.type === 'opponentRegion') return game.regionByTeam?.[opponent] === trigger.value;
  if (trigger.type === 'opponentTeam') return opponent === trigger.value;
  if (trigger.type === 'stage') return game.stage === trigger.value;
  if (trigger.type === 'opponentStarter') {
    return ROLES.some(role => catalog.teams[opponent]?.players?.[role]?.name === trigger.value
      && boundedString(game.picks?.[opponent]?.[role], 32));
  }
  return false;
}

function teamCheck(hex, side) {
  return hex.owner === side || String(hex.owner ?? '').startsWith(`${side}/`);
}

function hexContribution(check, side, catalog, game, flags) {
  const candidates = [];
  const seen = new Map();
  const offer = (item, bonus, id, ability, family) => {
    if (!boundedInt(bonus, 1, 12)) return;
    const key = hexItemKey(item);
    const previous = seen.get(family);
    const better = !previous || bonus > previous.bonus
      || (bonus === previous.bonus && String(key).localeCompare(String(previous.key)) < 0);
    if (better) seen.set(family, { id, ability, key, bonus, family });
  };
  for (const item of game.equipment ?? []) {
    if (!plainKeys(item) || !teamCheck(item, side)) continue;
    const definition = catalog.hexes[item.id];
    if (!definition) continue;
    const family = definition.family ?? item.id;
    if (!item.consumed && definition.check === check && flags.includes(definition.trigger))
      offer(item, definition.bonus, item.id, 'standard', family);
    // G16 carries two independent abilities: inherited G12 T+8 and a C rewrite.
    if (item.id === 'G16' && check === 'T' && item.inheritanceConsumed !== true
      && flags.includes('TEAM_COORDINATION')) {
      offer(item, 8, 'G16', 'inherit', family);
    }
  }
  for (const value of seen.values()) candidates.push(value);
  return capped(candidates, 12, 1);
}

function nightmareContribution(check, side, catalog, game, opponent) {
  const entries = [];
  for (const item of game.nightmareState ?? []) {
    if (!plainKeys(item) || item.consumed || item.suppressed || item.ownerTeam !== side) continue;
    const definition = catalog.nightmares[item.id];
    if (!definition || definition.check !== check || item.owner !== definition.owner
      || !nightmareOwnerQualifies(definition.owner, side, catalog, game)) continue;
    if (!triggerMatches(definition.trigger, catalog, game, side, opponent)) continue;
    const redeemed = (game.equipment ?? []).some(hex => hex.id === definition.redeem && teamCheck(hex, side));
    if (redeemed) continue;
    entries.push({ id: item.id, key: item.instanceId ?? `${side}:${item.owner}:${item.id}`, bonus: definition.penalty });
  }
  const result = capped(entries, 10, -1);
  result.applied = result.applied.map(entry => ({ ...entry, bonus: -entry.bonus }));
  return result;
}

function relationshipContribution(check, side, catalog, game, flags, opponent) {
  const entries = [];
  const state = game.relationships?.[side] ?? {};
  const starters = ROLES.map(role => catalog.teams[side]?.players?.[role]?.name).filter(Boolean);
  const opponents = ROLES.map(role => catalog.teams[opponent]?.players?.[role]?.name).filter(Boolean);
  for (const [id, value] of Object.entries(state)) {
    if (!plainKeys(value) || value.consumed) continue;
    const bond = catalog.bonds[id];
    const rival = catalog.rivals[id];
    const definition = bond ?? rival;
    if (!definition || definition.check !== check) continue;
    if (Array.isArray(definition.tags) && !definition.tags.some(tag => flags.includes(tag))) continue;
    if (bond) {
      const members = Array.isArray(definition.members) ? definition.members : [];
      if (!members.length || !members.every(name => starters.includes(name))) continue;
      if (!boundedInt(value.level, 1, 3) || !boundedInt(value.initialLevel, 1, 3)) continue;
    } else {
      const endpoints = Array.isArray(definition.endpoints) ? definition.endpoints : [];
      if (endpoints.length !== 2) continue;
      const local = endpoints.filter(name => starters.includes(name));
      const foreign = endpoints.filter(name => opponents.includes(name));
      if (local.length !== 1 || foreign.length !== 1) continue;
    }
    const bonus = bond ? Math.min(6, definition.bonus + (value.level - value.initialLevel)) : definition.bonus;
    if (bonus <= 0) continue;
    entries.push({ id, key: `${side}:${id}`, bonus });
  }
  return capped(entries, 6, 1);
}

export function teamMetrics(catalog, game, teamId, tacticId, opponentId) {
  const team = catalog.teams[teamId];
  const tactic = catalog.tactics[tacticId];
  const picks = game.picks?.[teamId] ?? {};
  const attrs = ROLES.map(role => team.players[role].attrs);
  const means = [0, 1, 2, 3, 4].map(index => mean(attrs.map(values => values[index])));
  const power = 0.25 * means[0] + 0.20 * means[1] + 0.30 * means[2] + 0.20 * means[3] + 0.05 * means[4];
  const qteam = 0.8 * power + 0.2 * team.synergy;
  const tacticalSkill = 0.7 * mean(attrs.map(values => dot(values, tactic.weights))) + 0.3 * team.synergy;

  const prep = game.prep?.[teamId] ?? {};
  const training = prepObject(prep.training);
  const research = prepObject(prep.research);
  const scouting = prepObject(prep.scouting);
  if (!training || !research || !scouting)
    return invalid('invalid_arguments', `${teamId} 备战字段必须是按 player/champion/role 与对手分作用域的对象`);
  const registeredOffMeta = game.registeredOffMeta?.[teamId] ?? [];
  if (!Array.isArray(registeredOffMeta) || !registeredOffMeta.every(value => boundedString(value, 32)))
    return invalid('invalid_arguments', `${teamId} off-meta 登记无效`);

  const mastery = [];
  const version = [];
  for (const role of ROLES) {
    const champion = picks[role];
    if (!boundedString(champion, 32)) return invalid('invalid_arguments', `${teamId}/${role} 缺少合法英雄`);
    const positionPool = catalog.meta?.[role] ?? {};
    const tier = ['S', 'A', 'B', 'C'].find(level => Array.isArray(positionPool[level]) && positionPool[level].includes(champion));
    if (!tier && !registeredOffMeta.includes(champion))
      return invalid('unsupported_mechanic', `${teamId}/${role} 英雄 ${champion} 未在版本池或 off-meta 登记`);
    const pol = team.players[role].attrs[4];
    const isSignature = Array.isArray(catalog.signatures?.[teamId]?.[role])
      && catalog.signatures[teamId][role].includes(champion);
    let level = isSignature ? clamp(pol + 2, 86, 99) : clamp(pol - 12, 55, 83);
    if (!tier) level = Math.min(level, 65);
    const trainingKey = `${role}:${champion}`;
    const trainingGain = training[trainingKey] ?? 0;
    if (!boundedInt(trainingGain, 0, 6))
      return invalid('invalid_arguments', `${teamId}/${trainingKey} 训练增益无效`);
    level = Math.min(99, level + trainingGain);
    const masteryBonus = level >= 95 ? 4 : level >= 90 ? 3 : level >= 85 ? 1 : level >= 75 ? 0 : -4;
    mastery.push(masteryBonus);
    const researchGain = research[champion] ?? 0;
    if (!boundedInt(researchGain, 0, 2))
      return invalid('invalid_arguments', `${teamId}/${champion} 研究增益无效`);
    const tierBonus = { S: 4, A: 2, B: 0, C: -2 }[tier] ?? -2;
    version.push(clamp(tierBonus + researchGain, -2, 6));
  }
  const m = mean(mastery);
  const v = clamp(mean(version), -2, 6);

  const picksArray = ROLES.map(role => picks[role]);
  const tagsFor = champion => ROLES.map(role => (catalog.tags?.[role] ?? []).includes(champion));
  const hasTag = tag => picksArray.some(champion => (catalog.tags?.[tag] ?? []).includes(champion));
  const front = hasTag('FRONT');
  const engage = hasTag('ENGAGE');
  const poke = hasTag('POKE');
  const dps = hasTag('DPS');
  const coreOffense = ROLES.slice(0, 4).some(role => (catalog.tags?.AD ?? []).includes(picks[role]))
    && ROLES.slice(0, 4).some(role => (catalog.tags?.AP ?? []).includes(picks[role]));
  let qdraft = (front ? 2 : -2) + (engage && dps ? 2 : 0) + (coreOffense ? 2 : 0)
    + (!engage && !poke ? -2 : 0);
  qdraft = clamp(qdraft, -4, 6);
  const draft = m + v + qdraft;

  const fitTag = tactic.fitTag;
  const fitted = picksArray.filter(champion => (catalog.tags?.[fitTag] ?? []).includes(champion)).length;
  const planFit = fitted >= 2 ? 2 : fitted === 1 ? 1 : -2;
  const resources = game.resources?.[teamId] ?? {};
  let resourceFit = 0;
  for (const role of tactic.roles) {
    const champion = picks[role];
    if (boundedInt(resources[role], 25, 40) && (catalog.tags?.[fitTag] ?? []).includes(champion)) {
      resourceFit = 2;
      break;
    }
  }
  if (tacticId === 'WEAK_SIDE') {
    for (const role of ['TOP', 'ADC']) {
      const own = resources[role];
      const foe = game.resources?.[opponentId]?.[role];
      if (boundedInt(own, 10, 15) && boundedInt(foe, 16, 40) && (catalog.tags?.FRONT ?? []).includes(picks[role])) {
        resourceFit = 2;
        break;
      }
    }
  }
  let scoutBonus = 0;
  const scoutEntry = opponentId ? scouting[opponentId] : undefined;
  if (scoutEntry !== undefined) {
    if (scoutEntry === null || typeof scoutEntry !== 'object' || Array.isArray(scoutEntry))
      return invalid('invalid_arguments', `${teamId} 侦察记录必须按指定对手登记`);
    if (scoutEntry.consumed !== true) {
      if (!boundedInt(scoutEntry.bonus, 2, 3))
        return invalid('invalid_arguments', `${teamId} 对 ${opponentId} 的侦察收益无效`);
      scoutBonus = scoutEntry.bonus;
    }
  }
  const confidenceValues = Array.isArray(game.dynamic?.[teamId]?.confidence) ? game.dynamic[teamId].confidence : [80];
  const fatigueValues = Array.isArray(game.dynamic?.[teamId]?.fatigue) ? game.dynamic[teamId].fatigue : [0];
  const confidenceBonus = clamp(Math.trunc((mean(confidenceValues) - 80) / 5), -4, 3);
  const fatiguePenalty = Math.floor(mean(fatigueValues) / 2);
  return { qteam, tacticalSkill, m, v, qdraft, draft, planFit, resourceFit, scoutBonus, confidenceBonus, fatiguePenalty, tagsFor };
}

function rollAt(seed, cursor, target) {
  const roll = deterministicRoll({
    skill: 50 + (target - 50) / 10 + 1e-10, difficulty: 50, seed, cursor
  });
  if (Math.floor(roll.threshold) !== target || !boundedInt(roll.value, 1, 100)) return null;
  return roll;
}

export function tacticalEffect(natural, target) {
  if (natural <= 5) return { level: 'GREAT_SUCCESS', effect: 12 };
  if (natural <= target) return { level: 'SUCCESS', effect: 7 };
  if (natural <= 95) return { level: 'FAILURE', effect: -7 };
  return { level: 'GREAT_FAILURE', effect: -12 };
}

/** Fail closed on locked mechanisms this Action cannot evaluate. */
function validateLockedMechanisms(catalog, game, teams) {
  if (game.equipment !== undefined && !Array.isArray(game.equipment))
    return invalid('invalid_arguments', '装备锁定输入无效');
  for (const item of game.equipment ?? []) {
    if (!plainKeys(item) || !teams.some(team => teamCheck(item, team)))
      return invalid('invalid_arguments', '装备 owner 不属于对局任一方');
    const definition = catalog.hexes[item.id];
    if (!definition) return invalid('unsupported_mechanic', `装备 ${item.id} 未在规则目录登记`);
    if (definition.check === 'P') return invalid('unsupported_mechanic', `备战型装备 ${item.id} 不在单局 Action 内结算`);
  }
  if (game.nightmareState !== undefined && !Array.isArray(game.nightmareState))
    return invalid('invalid_arguments', '梦魇锁定输入无效');
  for (const item of game.nightmareState ?? []) {
    if (!plainKeys(item) || !boundedString(item.owner, 64) || !teams.includes(item.ownerTeam))
      return invalid('invalid_arguments', '梦魇 owner 无效');
    const definition = catalog.nightmares[item.id];
    if (!definition) return invalid('unsupported_mechanic', `梦魇 ${item.id} 未在规则目录登记`);
    if (definition.owner !== item.owner)
      return invalid('invalid_arguments', `梦魇 ${item.id} 的 owner 与权威目录不一致`);
    if (!nightmareOwnerQualifies(definition.owner, item.ownerTeam, catalog, game))
      return invalid('invalid_arguments', `梦魇 ${item.id} 的 owner 不是当前合法首发`);
  }
  if (game.relationships !== undefined && !plainKeys(game.relationships))
    return invalid('invalid_arguments', '关系锁定输入无效');
  for (const side of teams) {
    const state = game.relationships?.[side];
    if (state === undefined) continue;
    if (!plainKeys(state)) return invalid('invalid_arguments', `${side} 关系锁定输入无效`);
    for (const id of Object.keys(state)) {
      if (!catalog.bonds[id] && !catalog.rivals[id])
        return invalid('unsupported_mechanic', `关系 ${id} 未在规则目录登记`);
    }
  }
  return null;
}

/**
 * Prepare a complete GODS single game. Returns a settlement description that
 * the storage executor commits in one V3 batch. No I/O, no RNG state mutation.
 */
export function prepareGodsSettlement({ config, state, actorId, matchId, idempotencyKey }) {
  const gods = config.rule?.gods;
  const checked = validateGodsRule(gods);
  if (checked.failure) return checked;
  const catalog = gods.catalog;
  const game = state.extension?.v4?.gods?.games?.[matchId];
  if (!plainKeys(game) || game.gameId !== matchId || game.locked !== true)
    return invalid('game_not_locked', '目标单局输入不存在或未锁定');
  if (game.ruleVersion !== gods.ruleVersion || game.contractHash !== gods.contractHash
    || game.supplementHash !== gods.supplementHash)
    return invalid('rule_version_mismatch', '单局输入与 Action 规则版本不一致');
  const digestSource = { ...game, digest: undefined };
  if (game.digest !== sha256(digestSource)) return invalid('game_digest_mismatch', '锁定输入摘要不一致');
  const role = game.roles?.[actorId];
  if (!plainKeys(role) || !ROLES.includes(role.role) || !Object.keys(catalog.teams).includes(role.team))
    return invalid('actor_not_qualified', '业务角色不具备目标单局执行资格');
  if (role.name !== catalog.teams[role.team]?.players?.[role.role]?.name)
    return invalid('actor_not_qualified', '业务角色不在权威首发名单');
  const teams = [game.blue, game.red];
  if (new Set(teams).size !== 2 || !teams.every(team => Object.keys(catalog.teams).includes(team)))
    return invalid('invalid_arguments', '对局双方队伍无效');
  if (role.team !== game.focalTeam || !teams.includes(game.focalTeam))
    return invalid('scope_mismatch', 'focalTeam 与业务角色阵营不一致');
  const focal = game.focalTeam;
  const opponent = focal === game.blue ? game.red : game.blue;
  const bestOf = game.bestOf;
  if (![1, 3, 5].includes(bestOf)) return invalid('unsupported_mechanic', '仅支持 BO1/BO3/BO5');
  const requiredWins = bestOf === 1 ? 1 : bestOf === 3 ? 2 : 3;
  const seriesScore = game.series?.[focal];
  const foeScore = game.series?.[opponent];
  if (!boundedInt(seriesScore, 0, requiredWins - 1) || !boundedInt(foeScore, 0, requiredWins - 1))
    return invalid('series_finished', '系列赛已结束或比分无效');
  if (game.pendingDecision) return invalid('decision_pending', '存在待玩家决策，禁止自动结算');

  const focalTactic = game.tactic?.[focal];
  const opponentTactic = game.tactic?.[opponent];
  if (!catalog.tactics[focalTactic] || !catalog.tactics[opponentTactic])
    return invalid('unsupported_mechanic', '战术未在锁定目录中登记');
  for (const team of teams) {
    const picks = game.picks?.[team];
    const bans = game.bans?.[team];
    if (!plainKeys(picks) || Object.keys(picks).length !== 5 || !ROLES.every(role => boundedString(picks[role], 32)))
      return invalid('invalid_arguments', `${team} 必须提交五个位置的首发`);
    if (!Array.isArray(bans) || bans.length !== 5 || !bans.every(champion => boundedString(champion, 32)))
      return invalid('invalid_arguments', `${team} 必须提交五个禁用英雄`);
    const resources = game.resources?.[team];
    if (!plainKeys(resources) || !ROLES.every(role => boundedInt(resources[role], 10, 40))
      || ROLES.reduce((total, role) => total + resources[role], 0) !== 100)
      return invalid('invalid_arguments', `${team} 资源分配必须为 10–40 且合计 100`);
    const allPicks = ROLES.map(role => picks[role]);
    if (new Set(allPicks).size !== 5 || allPicks.some(champion => bans.includes(champion)))
      return invalid('invalid_arguments', `${team} 选用与禁用英雄冲突或重复`);
  }
  const allPicks = teams.flatMap(team => ROLES.map(role => game.picks[team][role]));
  const allBans = teams.flatMap(team => game.bans[team]);
  if (new Set(allPicks).size !== 10 || new Set(allBans).size !== 10)
    return invalid('invalid_arguments', 'BP 要求 10 个唯一选用和 10 个唯一禁用');
  if (allPicks.some(champion => allBans.includes(champion)))
    return invalid('invalid_arguments', '选用英雄不得出现在任一方禁用列表');
  const mechanismFailure = validateLockedMechanisms(catalog, game, teams);
  if (mechanismFailure) return mechanismFailure;

  const focalMetrics = teamMetrics(catalog, game, focal, focalTactic, opponent);
  const opponentMetrics = teamMetrics(catalog, game, opponent, opponentTactic, focal);
  if (focalMetrics.failure) return focalMetrics;
  if (opponentMetrics.failure) return opponentMetrics;

  const flags = Array.isArray(game.preflags) ? game.preflags : [];
  if (!flags.every(flag => typeof flag === 'string' && flag.length <= 32))
    return invalid('invalid_arguments', 'preflags 无效');
  const counter = catalog.counters ?? {};
  const counterDiff = counter[focalTactic] === opponentTactic ? 3
    : counter[opponentTactic] === focalTactic ? -3 : 0;
  const sideBonus = game.side === 'BLUE' ? 1 : game.side === 'RED' ? -1
    : invalid('invalid_arguments', 'side 必须为 BLUE 或 RED').failure;
  if (!Number.isSafeInteger(sideBonus)) return sideBonus;
  const scoutBonus = focalMetrics.scoutBonus;

  const hexT = hexContribution('T', focal, catalog, game, flags);
  const hexOppT = hexContribution('T', opponent, catalog, game, flags);
  const relationshipT = relationshipContribution('T', focal, catalog, game, flags, opponent);
  const relationshipOppT = relationshipContribution('T', opponent, catalog, game, flags, focal);
  const nightmareT = nightmareContribution('T', focal, catalog, game, opponent);
  const nightmareOppT = nightmareContribution('T', opponent, catalog, game, focal);

  const tacticalRaw = 50
    + 0.9 * (focalMetrics.tacticalSkill - opponentMetrics.tacticalSkill)
    + 0.7 * (focalMetrics.draft - opponentMetrics.draft)
    + ((focalMetrics.planFit + focalMetrics.resourceFit) - (opponentMetrics.planFit + opponentMetrics.resourceFit))
    + counterDiff + sideBonus + scoutBonus
    + hexT.total - hexOppT.total
    + relationshipT.total - relationshipOppT.total
    + nightmareT.total - nightmareOppT.total;
  const tacticalTarget = clamp(roundHalfUp(tacticalRaw), 5, 95);

  const seed = state.rng?.seed;
  const cursor = state.rng?.cursor;
  if (!boundedInt(seed, 0, 4294967295) || !boundedInt(cursor, 0, 1000000))
    return invalid('rng_unavailable', '权威 RNG 状态无效');
  const tacticalRoll = rollAt(seed, cursor, tacticalTarget);
  if (!tacticalRoll) return invalid('rng_unavailable', '战术检定无法在权威 RNG 上取得');
  const tactical = tacticalEffect(tacticalRoll.value, tacticalTarget);
  const tacticalSuccess = tactical.effect > 0;

  const focalFlagsC = tactical.effect < 0 ? [...flags, PLAYING_FROM_BEHIND] : flags;
  const opponentFlagsC = tactical.effect > 0 ? [...flags, PLAYING_FROM_BEHIND] : flags;
  const hexC = hexContribution('C', focal, catalog, game, focalFlagsC);
  const hexOppC = hexContribution('C', opponent, catalog, game, opponentFlagsC);
  const relationshipC = relationshipContribution('C', focal, catalog, game, focalFlagsC, opponent);
  const relationshipOppC = relationshipContribution('C', opponent, catalog, game, opponentFlagsC, focal);
  const nightmareC = nightmareContribution('C', focal, catalog, game, opponent);
  const nightmareOppC = nightmareContribution('C', opponent, catalog, game, focal);
  const competitiveRaw = 50
    + 1.4 * (focalMetrics.qteam - opponentMetrics.qteam)
    + 1.5 * (focalMetrics.m - opponentMetrics.m)
    + tactical.effect
    + (focalMetrics.confidenceBonus - opponentMetrics.confidenceBonus)
    - (focalMetrics.fatiguePenalty - opponentMetrics.fatiguePenalty)
    + hexC.total - hexOppC.total
    + relationshipC.total - relationshipOppC.total
    + nightmareC.total - nightmareOppC.total;
  const competitiveTarget = clamp(roundHalfUp(competitiveRaw), 5, 95);
  const competitiveRoll = rollAt(seed, cursor + 1, competitiveTarget);
  if (!competitiveRoll) return invalid('rng_unavailable', '竞技检定无法在权威 RNG 上取得');

  let outcome = competitiveRoll.value <= competitiveTarget ? 'WIN' : 'LOSS';
  let override = null;
  const g16 = (game.equipment ?? []).find(item => item.id === 'G16' && teamCheck(item, focal) && item.resolveConsumed !== true);
  if (g16 && tacticalSuccess && competitiveRaw >= 100 && competitiveRoll.value >= 96 && competitiveRoll.value <= 99) {
    override = { id: 'G16', reason: 'PERFECT_RESOLVE', from: 'GREAT_FAILURE', to: 'NORMAL_WIN', natural: competitiveRoll.value };
    outcome = 'WIN';
  }

  const scoreByTeam = { ...game.series };
  if (outcome === 'WIN') scoreByTeam[focal] += 1;
  else scoreByTeam[opponent] += 1;
  const seriesComplete = scoreByTeam[focal] >= requiredWins || scoreByTeam[opponent] >= requiredWins;

  const hexContributions = [
    ...hexT.applied, ...hexOppT.applied, ...hexC.applied, ...hexOppC.applied
  ].filter(entry => entry.consumed);
  const consumedHexes = [...new Set([
    ...hexContributions.map(entry => entry.id), ...(override ? ['G16'] : [])
  ])];
  const consumedHexKeys = new Set([
    ...hexContributions.map(entry => entry.key), ...(override && g16 ? [hexItemKey(g16)] : [])
  ]);
  const nightmareContributions = [
    ...nightmareT.applied, ...nightmareOppT.applied, ...nightmareC.applied, ...nightmareOppC.applied
  ].filter(entry => entry.consumed);
  const consumedNightmares = [...new Set(nightmareContributions.map(entry => entry.id))];
  const consumedNightmareKeys = new Set(nightmareContributions.map(entry => entry.key));
  const consumedRelationships = [...new Set([
    ...relationshipT.applied, ...relationshipOppT.applied, ...relationshipC.applied, ...relationshipOppC.applied
  ].filter(entry => entry.consumed).map(entry => entry.id))];

  const nextState = structuredClone(state);
  const nextGame = structuredClone(nextState.extension.v4.gods.games[matchId]);
  nextGame.series = scoreByTeam;
  nextGame.history = [...(Array.isArray(nextGame.history) ? nextGame.history : []), {
    gameId: matchId, key: idempotencyKey, at: new Date().toISOString(), focal, opponent,
    tactical: { target: tacticalTarget, raw: tacticalRaw, natural: tacticalRoll.value, ...tactical },
    competitive: { target: competitiveTarget, raw: competitiveRaw, natural: competitiveRoll.value, outcome, override },
    scoreByTeam: { ...scoreByTeam }, configVersion: config.version
  }].slice(-20);
  nextGame.consumed = {
    hexes: [...(nextGame.consumed?.hexes ?? []), ...consumedHexes],
    nightmares: [...(nextGame.consumed?.nightmares ?? []), ...consumedNightmares],
    relationships: [...(nextGame.consumed?.relationships ?? []), ...consumedRelationships]
  };
  nextGame.equipment = (nextGame.equipment ?? []).map(item => {
    const key = hexItemKey(item);
    if (!consumedHexKeys.has(key)) return item;
    const next = { ...item };
    if (item.id !== 'G16') next.consumed = true;
    else {
      if (hexT.applied.some(entry => entry.id === 'G16' && entry.ability === 'inherit' && entry.consumed && entry.key === key))
        next.inheritanceConsumed = true;
      if (override && g16 && key === hexItemKey(g16)) next.resolveConsumed = true;
    }
    return next;
  });
  nextGame.nightmareState = (nextGame.nightmareState ?? []).map(item => {
    const key = item.instanceId ?? `${item.ownerTeam}:${item.owner}:${item.id}`;
    return consumedNightmareKeys.has(key) ? { ...item, consumed: true } : item;
  });
  for (const side of [focal, opponent]) {
    for (const id of consumedRelationships) {
      if (nextGame.relationships?.[side]?.[id]) nextGame.relationships[side][id] = { ...nextGame.relationships[side][id], consumed: true };
    }
  }
  nextGame.dynamic = structuredClone(game.dynamic ?? {});
  for (const team of teams) {
    const starters = nextGame.picks[team];
    const primary = ROLES.reduce((best, role) => nextGame.resources[team][role] > nextGame.resources[team][best] ? role : best, ROLES[0]);
    const currentFatigue = Array.isArray(nextGame.dynamic[team]?.fatigue) ? nextGame.dynamic[team].fatigue : [0, 0, 0, 0, 0];
    const nextFatigue = ROLES.map((role, index) => clamp((currentFatigue[index] ?? 0) + 1 + (role === primary ? 1 : 0), 0, 8));
    const currentConfidence = Array.isArray(nextGame.dynamic[team]?.confidence) ? nextGame.dynamic[team].confidence : [80, 80, 80, 80, 80];
    const delta = outcome === 'WIN' ? (team === focal ? 2 : -2) : (team === focal ? -2 : 2);
    nextGame.dynamic[team] = {
      fatigue: nextFatigue,
      confidence: ROLES.map((_, index) => clamp((currentConfidence[index] ?? 80) + delta, 60, 95))
    };
    void starters;
  }
  nextGame.pendingDecision = seriesComplete ? null : {
    type: 'side_selection', fixtureId: game.fixtureId, nextGame: nextGame.history.length + 1,
    bestOf, scoreByTeam: { ...scoreByTeam }, reason: 'series_not_complete'
  };
  // The locked-input digest follows the authoritative game document: after a
  // committed game the stored document is the new locked baseline for the
  // next decision, so subsequent calls can validate integrity, then fail on
  // series completion rather than a stale digest.
  nextGame.digest = sha256({ ...nextGame, digest: undefined });
  nextState.extension.v4.gods.games[matchId] = nextGame;
  nextState.rng.cursor = cursor + 2;
  nextState.revision = state.revision + 1;
  nextState.updatedAt = new Date().toISOString();

  const scoreDelta = { [focal]: outcome === 'WIN' ? 1 : 0, [opponent]: outcome === 'WIN' ? 0 : 1 };
  const receiptExtras = {
    engine: 'gods_v08', contractHash: gods.contractHash, supplementHash: gods.supplementHash,
    catalogHash: gods.catalogHash, ruleVersion: gods.ruleVersion, fixtureId: game.fixtureId,
    focal, opponent, side: game.side, bestOf, actorTeam: role.team, actorRole: role.role,
    tactical: { target: tacticalTarget, raw: tacticalRaw, natural: tacticalRoll.value, level: tactical.level, effect: tactical.effect },
    competitive: { target: competitiveTarget, raw: competitiveRaw, natural: competitiveRoll.value, outcome, override },
    tacticalFlags: { focal: focalFlagsC, opponent: opponentFlagsC, scoutBonus },
    scoreByTeam: { ...scoreByTeam }, seriesComplete,
    hexConsumed: consumedHexes, nightmareConsumed: consumedNightmares, relationshipConsumed: consumedRelationships,
    rng: { before: cursor, after: cursor + 2 }
  };
  const projectionExtras = {
    engine: 'gods_v08',
    gods: {
      teams: { blue: game.blue, red: game.red, focal, opponent },
      scoreByTeam: { ...scoreByTeam }, game: nextGame.history.length,
      tactical: { target: tacticalTarget, raw: tacticalRaw, natural: tacticalRoll.value, level: tactical.level, effect: tactical.effect },
      competitive: { target: competitiveTarget, raw: competitiveRaw, natural: competitiveRoll.value, outcome, override },
      playingFromBehind: { focal: focalFlagsC.includes(PLAYING_FROM_BEHIND), opponent: opponentFlagsC.includes(PLAYING_FROM_BEHIND) },
      hexConsumed: consumedHexes, nightmareConsumed: consumedNightmares,
      seriesComplete, nextDecision: nextGame.pendingDecision
    }
  };
  const matchProjection = {
    matchId, ...projectionExtras.gods, score: scoreDelta, turn: nextGame.history.length,
    checks: { tactical: { natural: tacticalRoll.value, target: tacticalTarget }, competitive: { natural: competitiveRoll.value, target: competitiveTarget } }
  };
  projectionExtras.match = matchProjection;
  const eventExtras = {
    type: 'v4.gods.game.settled', engine: 'gods_v08', ruleVersion: gods.ruleVersion,
    contractHash: gods.contractHash, catalogHash: gods.catalogHash, tactical: receiptExtras.tactical,
    competitive: receiptExtras.competitive, scoreByTeam: receiptExtras.scoreByTeam,
    seriesComplete, hexConsumed: consumedHexes, nightmareConsumed: consumedNightmares
  };
  const resultExtras = { gods: receiptExtras, scoreDelta, seriesComplete };
  return {
    previousMatch: structuredClone(game), nextMatch: nextGame, nextState, outcome, scoreDelta,
    roll: tacticalRoll, receiptExtras, projectionExtras, eventExtras, resultExtras,
    deltaKey: `extension.v4.gods.games.${matchId}`
  };
}
