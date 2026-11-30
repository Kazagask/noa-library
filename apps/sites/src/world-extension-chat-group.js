// RPG-03B World Extension adapter for Chat Group business objects.
//
// Scope boundary: this module derives FIRST-CLASS WORLD EXTENSION BUSINESS
// OBJECTS only. It never writes a Core Entity, never rewrites historical
// relations/episodes, and never widens cognition scope. Every derived node
// carries a sourceRef and is explicitly marked `derived: true`; the
// authoritative entity id stays MISSING when the source has none.

import { createHash } from 'node:crypto';

export const CHAT_GROUP_FAMILY = 'extension';
export const CHAT_GROUP_SECTION = 'chat_group';
export const CHAT_GROUP_OBJECT_TYPE = 'chat_group';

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

const sha12 = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);
export const stableBusinessId = (prefix, key) => `${prefix}-${sha12(key)}`;

/**
 * Authorized viewer -> narrative identity resolution.
 *
 * `policy.viewerIdentityMap` must be supplied explicitly by an authorized
 * caller. It is NEVER inferred from `knownBy`, never defaults to a narrative
 * character, and never accepts '*'. An unmapped viewer keeps exactly the old
 * viewer value, so existing fail-closed behaviour is preserved.
 */
export function cognitionViewersFor(viewer, policy = {}) {
  const map = policy?.viewerIdentityMap;
  const base = String(viewer ?? 'person.player');
  if (!map || typeof map !== 'object' || Array.isArray(map)) return [base];
  const mapped = map[base];
  if (!Array.isArray(mapped)) return [base];
  const allowed = mapped.filter(value =>
    typeof value === 'string' && value.length > 0 && value !== '*' && value !== base);
  return allowed.length ? [base, ...new Set(allowed)] : [base];
}

/**
 * Derive the minimal Chat Group business model from the authoritative source
 * document. Pure function: no DB, no writes, no mutation of inputs.
 *
 * Input identity comes from `state.extension.sourceState.chat_group.name` and
 * the group relation, NOT from a display name alone. Stable IDs are hashes of
 * authoritative keys, so rename/history references remain resolvable.
 */
export function deriveChatGroupExtension(document, { campaignId, worldlineId }) {
  const objects = [];
  const relations = [];
  const aliases = [];
  const scope = { campaignId, worldlineId };
  const line = document?.campaigns?.[campaignId]?.lines?.[worldlineId];
  if (!line) return { objects, relations, aliases, scope, stats: { group: 0, members: 0, memberRelations: 0 } };

  const extension = line.state?.extension ?? {};
  const source = extension.sourceState?.[CHAT_GROUP_SECTION] ?? null;
  const business = extension.business?.[CHAT_GROUP_SECTION] ?? null;
  if (!source && !business) return { objects, relations, aliases, scope, stats: { group: 0, members: 0, memberRelations: 0 } };

  const entityIds = new Set((line.entities ?? []).map(entity => entity.id));
  const groupName = source?.name ?? business?.name ?? null;
  if (!groupName || typeof groupName !== 'string') {
    return { objects, relations, aliases, scope, stats: { group: 0, members: 0, memberRelations: 0 } };
  }

  const sourceRelations = line.relations ?? [];
  const sectionToken = CHAT_GROUP_SECTION.split('_').pop().toUpperCase();
  // Prefer an exact name match; otherwise fall back to the authoritative
  // section token so a display-name rename cannot detach the relation anchor.
  const groupRelation = sourceRelations.find(relation =>
    relation?.object === groupName || relation?.subject === groupName)
    ?? sourceRelations.find(relation =>
      String(relation?.id ?? '').toUpperCase().includes(sectionToken) && !entityIds.has(relation?.object))
    ?? null;
  const sourceEventId = groupRelation?.sourceEventId ?? null;
  // Stable identity is anchored to the business section under this scope,
  // never to a display name, so renames cannot break historical references.
  const groupId = stableBusinessId('biz-chat-group', [campaignId, worldlineId, CHAT_GROUP_SECTION].join('|'));
  const knownBy = Array.isArray(groupRelation?.knownBy)
    ? groupRelation.knownBy.filter(value => typeof value === 'string' && value && value !== '*')
    : [];

  const groupSourceRef = {
    tool: 'world_extension/chat_group', campaignId, worldlineId,
    relationId: groupRelation?.id ?? null,
    sourceEventId,
    sourcePaths: [
      'state.extension.sourceState.chat_group',
      'state.extension.business.chat_group'
    ],
    historicalSourceScope: extension.provenance?.sourceScope ?? null
  };

  // Only sourced names become aliases. Generic words such as 群聊/群员 are
  // never invented here, so no query-only alias can drift from authority.
  const aliasSources = [];
  const addAlias = (name, path) => {
    if (typeof name !== 'string' || !name.trim() || name.trim() === groupName) return;
    aliasSources.push({ name: name.trim(), path });
  };
  addAlias(business?.group_alias, 'state.extension.business.chat_group.group_alias');
  addAlias(business?.name !== groupName ? business?.name : null, 'state.extension.business.chat_group.name');
  addAlias(groupRelation?.object !== groupName ? groupRelation?.object : null, `relations[${groupRelation?.id ?? ''}].object (historical reference)`);

  const restoredMembers = Array.isArray(business?.restored_members) ? business.restored_members : [];
  const sourceMembers = Array.isArray(source?.restored_members) ? source.restored_members : [];
  const pendingEvents = (line.working?.pendingEvents ?? []).filter(event => {
    const planned = Array.isArray(event?.plan?.group?.restored_members) ? event.plan.group.restored_members : [];
    return planned.some(member => restoredMembers.includes(member) && !sourceMembers.includes(member));
  }).map(event => ({
    id: event.id ?? null,
    status: event.status ?? null,
    sourceEventId: event.sourceEventId ?? null,
    member: event.plan?.member ?? null,
    restoredMembers: event.plan?.group?.restored_members ?? null
  }));

  const roleProfile = document?.campaignPersonas?.[campaignId]?.parts?.importedProfile ?? null;
  const groupRole = typeof roleProfile?.group_role === 'string' && roleProfile.group_role.trim()
    ? {
        value: roleProfile.group_role.trim(),
        holder: roleProfile.name ?? roleProfile.id ?? null,
        sourceRef: { tool: 'campaign_persona_binding', campaignId, path: `campaignPersonas.${campaignId}.parts.importedProfile.group_role` }
      }
    : null;

  objects.push({
    id: groupId,
    name: groupName,
    aliases: aliasSources.map(item => item.name),
    historicalNames: aliasSources.filter(item => item.path.endsWith('.name') || item.path.includes('historical')).map(item => item.name),
    objectType: CHAT_GROUP_OBJECT_TYPE,
    kind: CHAT_GROUP_FAMILY,
    derived: true,
    authoritativeEntityId: entityIds.has(groupName) ? groupName : 'MISSING',
    knownBy,
    status: 'active',
    campaignId,
    worldlineId,
    sourceEventId,
    sourceRef: groupSourceRef,
    summary: [
      `业务对象 ${groupName}`,
      `已知恢复成员(${restoredMembers.length}): ${restoredMembers.join('、')}`,
      `member_list_complete=${business?.member_list_complete ?? false}`,
      `sourceState成员(${sourceMembers.length}): ${sourceMembers.join('、')}`,
      pendingEvents.length ? `待处理事件: ${pendingEvents.map(event => event.id).join('、')}` : ''
    ].filter(Boolean).join('；'),
    members: {
      restored: [...restoredMembers],
      complete: business?.member_list_complete ?? false,
      sourceState: [...sourceMembers],
      sourceStateComplete: source?.member_list_complete ?? false,
      pendingEvents
    },
    capabilities: Array.isArray(business?.capabilities) ? [...business.capabilities] : [],
    prohibited: Array.isArray(business?.prohibited) ? [...business.prohibited] : [],
    groupRole
  });
  aliases.push({ name: groupName, objectId: groupId, path: 'state.extension.sourceState.chat_group.name' });
  for (const item of aliasSources) aliases.push({ name: item.name, objectId: groupId, path: item.path });

  const memberIds = new Map();
  for (const memberName of [...new Set([...restoredMembers, ...sourceMembers])]) {
    if (typeof memberName !== 'string' || !memberName.trim()) continue;
    const memberId = stableBusinessId('biz-person', [campaignId, worldlineId, memberName].join('|'));
    memberIds.set(memberName, memberId);
    objects.push({
      id: memberId,
      name: memberName,
      aliases: [],
      objectType: 'person_reference',
      kind: CHAT_GROUP_FAMILY,
      derived: true,
      authoritativeEntityId: entityIds.has(memberName) ? memberName : 'MISSING',
      knownBy: [...knownBy],
      status: 'active',
      campaignId,
      worldlineId,
      sourceRef: {
        tool: 'world_extension/chat_group', campaignId, worldlineId,
        relationId: groupRelation?.id ?? null, sourceEventId,
        sourcePath: 'state.extension.business.chat_group.restored_members'
      },
      summary: `${memberName}：群 ${groupName} 的已知恢复成员引用；成员角色为 restored_member。`
    });
    aliases.push({ name: memberName, objectId: memberId, path: 'state.extension.business.chat_group.restored_members' });
  }

  for (const memberName of restoredMembers) {
    const memberId = memberIds.get(memberName);
    if (!memberId) continue;
    const relationId = stableBusinessId('extrel-chat-group-member', [groupId, memberId].join('|'));
    relations.push({
      id: relationId,
      subject: groupId,
      object: memberId,
      predicate: 'restored_member',
      memberRole: 'restored_member',
      status: 'active',
      epistemic: 'fact',
      knownBy: [...knownBy],
      campaignId,
      worldlineId,
      sourceEventId,
      derived: true,
      sourceRef: {
        tool: 'world_extension/chat_group', campaignId, worldlineId,
        sourcePath: 'state.extension.business.chat_group.restored_members',
        sourceEventId,
        historicalSourceScope: extension.provenance?.sourceScope ?? null
      }
    });
  }

  return {
    objects, relations, aliases, scope,
    stats: { group: 1, members: memberIds.size, memberRelations: relations.length }
  };
}
