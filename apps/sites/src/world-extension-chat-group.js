// RPG-03B World Extension adapter for Chat Group business objects.
//
// Scope boundary: this module derives FIRST-CLASS WORLD EXTENSION BUSINESS
// OBJECTS only. It never writes a Core Entity, never rewrites historical
// relations/episodes, and never widens cognition scope. Every derived node
// carries a sourceRef and is explicitly marked `derived: true`; the
// authoritative entity id stays MISSING when the source has none.
//
// RPG-03B remediation (R-03/R-05):
// - a group identity is derived from an authoritative business key
//   (group_id > source_event_id > anchor relation id), never from a display
//   name and never from a per-worldline constant;
// - multiple groups per worldline are supported via business.chat_groups;
// - members are group-scoped so two groups cannot share member objects;
// - only confirmed members produce epistemic:'fact' relations; projected
//   members that are not confirmed produce an explicitly pending projection.

import { createHash } from 'node:crypto';

export const CHAT_GROUP_FAMILY = 'extension';
export const CHAT_GROUP_SECTION = 'chat_group';
export const CHAT_GROUP_OBJECT_TYPE = 'chat_group';
export const MEMBER_OBJECT_TYPE = 'person_reference';
export const AMBIGUOUS_OBJECT_TYPE = 'chat_group_identity_ambiguity';

const sha12 = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);
export const stableBusinessId = (prefix, key) => `${prefix}-${sha12(key)}`;

/** The pre-remediation identity, kept only so old references stay resolvable. */
export const legacyChatGroupId = (campaignId, worldlineId) =>
  stableBusinessId('biz-chat-group', [campaignId, worldlineId, CHAT_GROUP_SECTION].join('|'));

const asArray = value => (Array.isArray(value) ? value : []);
const norm = value => (typeof value === 'string' && value.trim() ? value.trim() : null);
const unique = values => [...new Set(values.filter(Boolean))];

/**
 * Query-side keyword mapping for natural-language questions (RC-3).
 * These are NOT canonical aliases and are never written into memory.alias;
 * they only select candidate object types. Every candidate still passes the
 * unchanged cognition guard, so this cannot widen visibility.
 */
const QUERY_TERMS = new Map([
  ['群聊', CHAT_GROUP_OBJECT_TYPE],
  ['聊天群', CHAT_GROUP_OBJECT_TYPE],
  ['群成员', CHAT_GROUP_OBJECT_TYPE],
  ['群员', CHAT_GROUP_OBJECT_TYPE],
  ['身份', CHAT_GROUP_OBJECT_TYPE],
  ['有哪些成员', CHAT_GROUP_OBJECT_TYPE]
]);

export function queryObjectTypes(queryText) {
  const text = String(queryText ?? '');
  const types = new Set();
  for (const [term, objectType] of QUERY_TERMS) if (text.includes(term)) types.add(objectType);
  return [...types];
}

/**
 * Normalize authoritative business/source state into group definitions.
 * `business.chat_groups` (array) is the multi-group form; legacy
 * `business.chat_group` (object) is the single-group compatibility form.
 */
export function listAuthoritativeGroups(extension = {}) {
  const business = extension?.business ?? {};
  const source = extension?.sourceState ?? {};
  const businessList = Array.isArray(business.chat_groups)
    ? business.chat_groups.filter(item => item && typeof item === 'object')
    : business.chat_group && typeof business.chat_group === 'object' ? [business.chat_group] : [];
  const sourceList = Array.isArray(source.chat_groups)
    ? source.chat_groups.filter(item => item && typeof item === 'object')
    : source.chat_group && typeof source.chat_group === 'object' ? [source.chat_group] : [];
  const legacyMode = !Array.isArray(business.chat_groups) && !Array.isArray(source.chat_groups);
  const nameOf = item => norm(item?.name);
  const idOf = item => norm(item?.group_id);
  // In the legacy single-group form the business and source entries describe
  // the same group even after a rename, so match by position as a last resort.
  const findSource = (group, index) => sourceList.find(item =>
    (idOf(group) && idOf(item) === idOf(group)) ||
    (nameOf(group) && nameOf(item) === nameOf(group)))
    ?? (legacyMode ? sourceList[index] ?? null : null);

  const out = [];
  for (const [index, group] of businessList.entries()) {
    const src = findSource(group, index);
    const confirmedBase = unique([
      ...asArray(src?.restored_members).map(norm),
      ...asArray(group.confirmed_members).map(norm)
    ]);
    const rejected = asArray(group.rejected_members).map(norm).filter(Boolean);
    out.push({
      raw: group,
      sourceRaw: src,
      name: nameOf(group) ?? nameOf(src),
      alias: norm(group.group_alias) ?? norm(src?.group_alias),
      projected: asArray(group.restored_members).map(norm).filter(Boolean),
      confirmedBase: confirmedBase.filter(name => !rejected.includes(name)),
      rejected,
      complete: group.member_list_complete === true,
      confirmedComplete: src?.member_list_complete === true,
      declaredKey: norm(group.group_id) ?? norm(group.source_event_id) ?? norm(group.sourceEventId),
      declaredRelationId: norm(group.relation_id),
      legacy: legacyMode
    });
  }
  for (const src of sourceList) {
    if (legacyMode && businessList.length) continue;
    const already = businessList.some(group =>
      (idOf(group) && idOf(group) === idOf(src)) ||
      (nameOf(group) && nameOf(group) === nameOf(src)));
    if (already) continue;
    const members = asArray(src.restored_members).map(norm).filter(Boolean);
    out.push({
      raw: null,
      sourceRaw: src,
      name: nameOf(src),
      alias: norm(src.group_alias),
      projected: members,
      confirmedBase: members,
      rejected: [],
      complete: src.member_list_complete === true,
      confirmedComplete: src.member_list_complete === true,
      declaredKey: norm(src.group_id) ?? norm(src.source_event_id) ?? norm(src.sourceEventId),
      declaredRelationId: norm(src.relation_id),
      legacy: legacyMode
    });
  }
  return out;
}

function findAnchorRelation(group, relations) {
  if (group.declaredRelationId) {
    const byId = relations.find(relation => relation?.id === group.declaredRelationId);
    if (byId) return byId;
  }
  if (group.declaredKey) {
    const byKey = relations.find(relation =>
      norm(relation?.group_id) === group.declaredKey ||
      norm(relation?.groupKey) === group.declaredKey);
    if (byKey) return byKey;
  }
  const names = unique([group.name, group.alias]);
  return relations.find(relation =>
    names.includes(norm(relation?.object)) || names.includes(norm(relation?.subject))) ?? null;
}

function pendingEventsFor(pendingMembers, working) {
  if (!pendingMembers.length) return [];
  return asArray(working?.pendingEvents).filter(event => {
    const plannedMembers = asArray(event?.plan?.group?.restored_members).map(norm).filter(Boolean);
    const plannedMember = norm(event?.plan?.member);
    return pendingMembers.some(member => plannedMembers.includes(member) || plannedMember === member);
  }).map(event => ({
    id: event.id ?? null,
    status: event.status ?? null,
    action: event.action ?? null,
    sourceEventId: event.sourceEventId ?? null,
    member: event?.plan?.member ?? null,
    restoredMembers: asArray(event?.plan?.group?.restored_members).map(norm).filter(Boolean)
  }));
}

function normalizeLegacyInput(document, scope) {
  const line = document?.campaigns?.[scope.campaignId]?.lines?.[scope.worldlineId];
  const entities = asArray(line?.entities);
  return {
    extension: line?.state?.extension ?? {},
    working: line?.working ?? {},
    relations: asArray(line?.relations),
    campaignPersonas: document?.campaignPersonas?.[scope.campaignId] ?? null,
    campaignId: scope.campaignId,
    worldlineId: scope.worldlineId,
    previous: {},
    entityExists: name => entities.some(entity => entity?.id === name)
  };
}

/**
 * Derive the Chat Group business model from authoritative state.
 *
 * Accepts either the remediation input object or the legacy
 * `(document, {campaignId, worldlineId})` form used by older evidence tools.
 *
 * Pure function: no DB, no writes, no mutation of inputs.
 */
export function deriveChatGroupExtension(input, scope = null) {
  const ctx = scope ? normalizeLegacyInput(input, scope) : (input ?? {});
  const { extension = {}, working = {}, relations = [], campaignPersonas = null } = ctx;
  const { campaignId, worldlineId } = ctx;
  const entityExists = typeof ctx.entityExists === 'function' ? ctx.entityExists : () => false;
  const previous = ctx.previous ?? {};
  const scopeInfo = { campaignId, worldlineId };

  const objects = [];
  const derivedRelations = [];
  const aliases = [];
  const stats = { groups: 0, members: 0, memberRelations: 0, confirmedRelations: 0, pendingRelations: 0, ambiguous: 0 };
  const definitions = listAuthoritativeGroups(extension);
  if (!definitions.length) return { objects, relations: derivedRelations, aliases, scope: scopeInfo, stats };

  const roleProfile = campaignPersonas?.parts?.importedProfile ?? null;
  const groupRole = typeof roleProfile?.group_role === 'string' && roleProfile.group_role.trim()
    ? {
        value: roleProfile.group_role.trim(),
        holder: roleProfile.name ?? roleProfile.id ?? null,
        sourceRef: { tool: 'campaign_persona_binding', campaignId, path: `campaignPersonas.${campaignId}.parts.importedProfile.group_role` }
      }
    : null;

  definitions.forEach((group, index) => {
    const anchor = findAnchorRelation(group, relations);
    const groupKey = group.declaredKey ?? norm(anchor?.id) ?? null;
    const keySource = norm(group.raw?.group_id) ? 'group_id'
      : (norm(group.raw?.source_event_id) || norm(group.raw?.sourceEventId)) ? 'source_event_id'
        : anchor ? 'relation_id' : 'unresolved';

    if (!groupKey) {
      stats.ambiguous++;
      const id = stableBusinessId('biz-chat-group-ambiguous', [campaignId, worldlineId, group.name ?? `index-${index}`].join('|'));
      objects.push({
        id,
        name: group.name ?? null,
        aliases: [],
        historicalNames: [],
        legacyIds: [],
        objectType: AMBIGUOUS_OBJECT_TYPE,
        kind: CHAT_GROUP_FAMILY,
        derived: true,
        identityStatus: 'AMBIGUOUS',
        identitySource: 'unresolved',
        requiresGmDecision: true,
        groupKey: null,
        authoritativeEntityId: 'MISSING',
        knownBy: [],
        status: 'ambiguous',
        campaignId,
        worldlineId,
        sourceRef: {
          tool: 'world_extension/chat_group',
          campaignId,
          worldlineId,
          identityStatus: 'AMBIGUOUS',
          sourcePaths: ['state.extension.business.chat_group', 'state.extension.business.chat_groups']
        },
        summary: `业务对象 ${group.name ?? '(未命名群)'} 缺少可唯一确定身份的 group_id / source_event_id / 群关系锚点；必须由 GM 裁决后再建立成员关系。`
      });
      return;
    }

    stats.groups++;
    const groupId = stableBusinessId('biz-chat-group', [campaignId, worldlineId, groupKey].join('|'));
    const previousGroup = previous[groupId] ?? null;
    const knownBy = Array.isArray(anchor?.knownBy)
      ? anchor.knownBy.filter(value => typeof value === 'string' && value && value !== '*')
      : [];
    const sourceEventId = norm(anchor?.sourceEventId) ?? norm(group.raw?.source_event_id) ?? null;

    const confirmed = unique(group.confirmedBase);
    const projected = unique(group.projected);
    const pending = projected.filter(member => !confirmed.includes(member));

    // Historical names come from prior explicit history and the prior display
    // name only; aliases include the legacy id and must not feed back into
    // history, otherwise every refresh would change the digest.
    const previousNames = unique([
      ...asArray(previousGroup?.historicalNames),
      previousGroup?.name
    ]);
    const historicalNames = previousNames.filter(name => name !== group.name);
    const legacyIds = group.legacy ? unique([legacyChatGroupId(campaignId, worldlineId)]) : [];

    const groupSourceRef = {
      tool: 'world_extension/chat_group',
      campaignId,
      worldlineId,
      groupId,
      groupKey,
      groupKeySource: keySource,
      relationId: norm(anchor?.id) ?? null,
      sourceEventId,
      legacyIds,
      sourcePaths: unique([
        Array.isArray(extension?.business?.chat_groups) ? 'state.extension.business.chat_groups' : 'state.extension.business.chat_group',
        Array.isArray(extension?.sourceState?.chat_groups) ? 'state.extension.sourceState.chat_groups' : 'state.extension.sourceState.chat_group'
      ])
    };

    objects.push({
      id: groupId,
      groupId,
      name: group.name,
      aliases: unique([group.alias, ...historicalNames, ...legacyIds]).filter(name => name !== group.name),
      historicalNames,
      legacyIds,
      objectType: CHAT_GROUP_OBJECT_TYPE,
      kind: CHAT_GROUP_FAMILY,
      derived: true,
      identityStatus: 'CONFIRMED',
      identitySource: keySource,
      groupKey,
      requiresGmDecision: false,
      authoritativeEntityId: 'MISSING',
      knownBy,
      status: 'active',
      campaignId,
      worldlineId,
      sourceEventId,
      sourceRef: groupSourceRef,
      summary: [
        `业务对象 ${group.name}`,
        `已确认成员(${confirmed.length}): ${confirmed.join('、')}`,
        `投影成员(${projected.length}): ${projected.join('、')}`,
        pending.length ? `待确认(${pending.length}): ${pending.join('、')}` : '待确认(0)',
        `member_list_complete=${group.complete}`,
        pending.length ? `待处理事件: ${pendingEventsFor(pending, working).map(event => event.id).filter(Boolean).join('、')}` : ''
      ].filter(Boolean).join('；'),
      members: {
        confirmed: [...confirmed],
        confirmedComplete: group.confirmedComplete,
        projected: [...projected],
        pending: [...pending],
        complete: group.complete,
        pendingEvents: pendingEventsFor(pending, working)
      },
      capabilities: asArray(group.raw?.capabilities),
      prohibited: asArray(group.raw?.prohibited),
      groupRole
    });

    aliases.push({ name: group.name, objectId: groupId, path: 'state.extension.business.chat_group.name' });
    if (group.alias) aliases.push({ name: group.alias, objectId: groupId, path: 'state.extension.business.chat_group.group_alias' });
    for (const name of historicalNames) {
      aliases.push({ name, objectId: groupId, path: 'state.extension.business.chat_group.historical_name', aliasType: 'historical_name' });
    }
    for (const id of legacyIds) {
      aliases.push({ name: id, objectId: groupId, path: 'legacy.biz-chat-group', aliasType: 'legacy_id' });
    }

    const addMember = (memberName, membership) => {
      const memberId = stableBusinessId('biz-member', [groupId, memberName].join('|'));
      objects.push({
        id: memberId,
        name: memberName,
        aliases: [],
        objectType: MEMBER_OBJECT_TYPE,
        kind: CHAT_GROUP_FAMILY,
        derived: true,
        groupId,
        personKey: memberName,
        membership,
        authoritativeEntityId: entityExists(memberName) ? memberName : 'MISSING',
        knownBy: [...knownBy],
        status: membership === 'confirmed' ? 'active' : 'pending',
        campaignId,
        worldlineId,
        sourceRef: {
          tool: 'world_extension/chat_group',
          campaignId,
          worldlineId,
          groupId,
          groupKey,
          membership,
          sourcePath: membership === 'confirmed'
            ? 'state.extension.sourceState.chat_group.restored_members'
            : 'state.extension.business.chat_group.restored_members',
          sourceEventId,
          historicalSourceScope: extension?.provenance?.sourceScope ?? null
        },
        summary: `${memberName}：群「${group.name}」${membership === 'confirmed' ? '已确认' : '待确认'}成员引用；角色为 restored_member。`
      });
      aliases.push({
        name: memberName,
        objectId: memberId,
        path: membership === 'confirmed'
          ? 'state.extension.sourceState.chat_group.restored_members'
          : 'state.extension.business.chat_group.restored_members'
      });

      const relationId = stableBusinessId('extrel-chat-group-member', [groupId, memberId, membership].join('|'));
      derivedRelations.push({
        id: relationId,
        subject: groupId,
        object: memberId,
        predicate: 'restored_member',
        memberRole: 'restored_member',
        membership,
        status: membership === 'confirmed' ? 'active' : 'pending',
        epistemic: membership === 'confirmed' ? 'fact' : 'pending',
        knownBy: [...knownBy],
        campaignId,
        worldlineId,
        sourceEventId,
        derived: true,
        sourceRef: {
          tool: 'world_extension/chat_group',
          campaignId,
          worldlineId,
          groupId,
          groupKey,
          membership,
          sourcePath: membership === 'confirmed'
            ? 'state.extension.sourceState.chat_group.restored_members'
            : 'state.extension.business.chat_group.restored_members',
          sourceEventId,
          historicalSourceScope: extension?.provenance?.sourceScope ?? null
        }
      });
      stats.members++;
      stats.memberRelations++;
      if (membership === 'confirmed') stats.confirmedRelations++;
      else stats.pendingRelations++;
    };

    for (const memberName of confirmed) addMember(memberName, 'confirmed');
    for (const memberName of pending) addMember(memberName, 'pending');
  });

  return { objects, relations: derivedRelations, aliases, scope: scopeInfo, stats };
}
