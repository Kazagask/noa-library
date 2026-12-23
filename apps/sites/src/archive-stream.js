/**
 * 有界内存归档流：按 D1 物理记录逐段序列化，分片写入 noa_v3_archive_chunk，
 * 同时增量计算完整归档 SHA-256。不构造完整 document，也不把大型数据集一次性
 * 读入内存。全量归档与单 Campaign 归档共用本写入器。
 */
const CHUNK = 48000;
const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
const rotr = (x, n) => (x >>> n) | (x << (32 - n));
export class Sha256Stream {
  constructor(state = null) {
    if (state) { this.h = state.h.slice(); this.buf = new Uint8Array(state.buf); this.total = state.total; }
    else { this.h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]; this.buf = new Uint8Array(0); this.total = 0; }
  }
  state() { return { h: this.h.slice(), buf: Array.from(this.buf), total: this.total }; }
  update(bytes) { this.total += bytes.length; const j = new Uint8Array(this.buf.length + bytes.length); j.set(this.buf); j.set(bytes, this.buf.length); let o = 0; while (j.length - o >= 64) { this.block(j.subarray(o, o + 64)); o += 64; } this.buf = j.subarray(o); }
  block(blk) { const w = new Uint32Array(64); for (let i = 0; i < 16; i++) w[i] = (blk[i*4]<<24)|(blk[i*4+1]<<16)|(blk[i*4+2]<<8)|blk[i*4+3]; for (let i=16;i<64;i++){const s0=rotr(w[i-15],7)^rotr(w[i-15],18)^(w[i-15]>>>3);const s1=rotr(w[i-2],17)^rotr(w[i-2],19)^(w[i-2]>>>10);w[i]=(w[i-16]+s0+w[i-7]+s1)|0;} let [a,b,c,d,e,f,g,h]=this.h; for(let i=0;i<64;i++){const S1=rotr(e,6)^rotr(e,11)^rotr(e,25);const ch=(e&f)^(~e&g);const t1=(h+S1+ch+K[i]+w[i])|0;const S0=rotr(a,2)^rotr(a,13)^rotr(a,22);const maj=(a&b)^(a&c)^(b&c);const t2=(S0+maj)|0;h=g;g=f;f=e;e=(d+t1)|0;d=c;c=b;b=a;a=(t1+t2)|0;} this.h=[(this.h[0]+a)|0,(this.h[1]+b)|0,(this.h[2]+c)|0,(this.h[3]+d)|0,(this.h[4]+e)|0,(this.h[5]+f)|0,(this.h[6]+g)|0,(this.h[7]+h)|0]; }
  digest(){const bit=BigInt(this.total)*8n;const pad=new Uint8Array((this.buf.length<56?56:120)-this.buf.length);pad[0]=0x80;const m=new Uint8Array(this.buf.length+pad.length+8);m.set(this.buf);m.set(pad,this.buf.length);for(let i=0;i<8;i++)m[m.length-1-i]=Number((bit>>BigInt(i*8))&0xffn);let o=0;while(o<m.length){this.block(m.subarray(o,o+64));o+=64;}return this.h.map(x=>(x>>>0).toString(16).padStart(8,'0')).join('');}
}
export const sha256StreamHex = text => { const s = new Sha256Stream(); s.update(new TextEncoder().encode(text)); return s.digest(); };

export function makeArchiveWriter(db, q, hashText, owner, archiveId) {
  const writer = { ordinal: 0, bytes: 0, buf: new Uint8Array(0), hash: new Sha256Stream(), pending: [], stats: { counts: {}, ids: {} }, mark(category, id) { this.stats.counts[category] = (this.stats.counts[category] ?? 0) + 1; (this.stats.ids[category] ??= []).push(String(id)); }, async emit(part) { const b64 = btoa(String.fromCharCode(...part)); writer.pending.push(q(db, 'INSERT OR REPLACE INTO noa_v3_archive_chunk VALUES (?,?,?,?,?)', owner, archiveId, writer.ordinal++, b64, hashText(b64))); if (writer.pending.length >= 16) await db.batch(writer.pending.splice(0)); }, async push(text) { const bytes = new TextEncoder().encode(text); writer.hash.update(bytes); writer.bytes += bytes.length; const joined = new Uint8Array(writer.buf.length + bytes.length); joined.set(writer.buf); joined.set(bytes, writer.buf.length); writer.buf = joined; while (writer.buf.length >= CHUNK) { const part = writer.buf.subarray(0, CHUNK); writer.buf = writer.buf.subarray(CHUNK); await writer.emit(part); } }, async close() { if (writer.buf.length) await writer.emit(writer.buf); if (writer.pending.length) await db.batch(writer.pending.splice(0)); writer.buf = new Uint8Array(0); return { sha256: writer.hash.digest(), bytes: writer.bytes, chunks: writer.ordinal, stats: writer.stats }; } };
  return writer;
}

export async function writeJson(writer, value) {
  if (Array.isArray(value)) { await writer.push('['); for (let i = 0; i < value.length; i++) { if (i) await writer.push(','); await writeJson(writer, value[i]); } await writer.push(']'); return; }
  if (value && typeof value === 'object') { await writer.push('{'); const keys = Object.keys(value).sort(); for (let i = 0; i < keys.length; i++) { if (i) await writer.push(','); await writer.push(JSON.stringify(keys[i]) + ':'); await writeJson(writer, value[keys[i]]); } await writer.push('}'); return; }
  await writer.push(JSON.stringify(value));
}

/** 有界游标扫描：每次最多取 batchSize+1 行，逐行交给 onRow，避免 Worker 超时。 */
async function scanRows(db, q, { sql, bind, order, cursorSql, cursorOf, batchSize }, onRow) {
  let cursor = null;
  for (;;) {
    const rows = (await q(db, `${sql} ${cursor === null ? '' : cursorSql} ORDER BY ${order} LIMIT ?`, ...bind, ...(cursor ?? []), batchSize + 1).all()).results;
    const page = rows.slice(0, batchSize);
    for (const row of page) await onRow(row);
    if (rows.length <= batchSize) return;
    cursor = cursorOf(page[page.length - 1]);
  }
}

/** 逐项写入 bounded index 命名空间，同时记录完整性清单所需 ID。 */
async function writeIndexItems(writer, deps, { kinds, category, campaignId, transform = null }) {
  const { db, q, owner, decode, V4_INDEX, v4IndexRange } = deps;
  const convert = transform ?? (row => decode(row.value));
  const [from, to] = campaignId ? v4IndexRange(campaignId) : ['', '\uffff'];
  const marks = kinds.map(() => '?').join(',');
  const sql = `SELECT kind,key,value FROM noa_v3_index WHERE owner_id=? AND kind IN (${marks})
    AND (key=? OR (key>=? AND key<?))`;  let first = true;
  await writer.push('[');
  await scanRows(db, q, {
    sql, order: 'kind,key', bind: [owner, ...kinds, campaignId ? `${campaignId}:` : '', from, to],
    cursorSql: 'AND (kind>? OR (kind=? AND key>?))', cursorOf: row => [row.kind, row.kind, row.key], batchSize: 128
  }, async row => {
    const item = await convert(row);
    if (item === null) return;
    if (!first) await writer.push(',');
    first = false;
    await writeJson(writer, { kind: row.kind, key: row.key, value: item });
    writer.mark(category, `${row.kind}:${row.key}`);
  });
  await writer.push(']');
}

export async function writeArchiveDocument(writer, deps) {
  const { db, q, owner, readDoc, decode, hashText, readCheckpointDelta, stateFromComponents, wfamily,
    bucket = null, campaignId = null, V4_INDEX, v4IndexRange, A2UI_FORMAT } = deps;
  const actionKinds = [V4_INDEX.actionProgram, V4_INDEX.actionProgramActive, V4_INDEX.actionConfig, V4_INDEX.actionActive, V4_INDEX.campaignPresentation].sort();
  const scopeWhere = campaignId ? ' AND campaign_id=?' : '';
  const scopeBind = campaignId ? [campaignId] : [];
  const active = await readDoc(db, owner, 'active');
  const campaigns = new Map();
  const revSql = `SELECT campaign_id,worldline_id FROM noa_v3_revision WHERE owner_id=?${scopeWhere}`;  await scanRows(db, q, {
    sql: revSql, order: 'campaign_id,worldline_id', bind: [owner, ...scopeBind],
    cursorSql: 'AND (campaign_id>? OR (campaign_id=? AND worldline_id>?))',
    cursorOf: row => [row.campaign_id, row.campaign_id, row.worldline_id], batchSize: 64
  }, async row => {
    if (!campaigns.has(row.campaign_id)) { campaigns.set(row.campaign_id, []); writer.mark('campaigns', row.campaign_id); }
    campaigns.get(row.campaign_id).push(row.worldline_id);
    writer.mark('worldlines', `${row.campaign_id}/${row.worldline_id}`);
  });
  const persona = await readDoc(db, owner, 'persona');
  if (persona) writer.mark('persona', 'persona');
  const campaignPersonas = {};
  const personaSql = `SELECT family FROM noa_v3_doc WHERE owner_id=? AND family LIKE 'persona:%' AND slot=''`;  await scanRows(db, q, {
    sql: personaSql, order: 'family', bind: [owner], cursorSql: 'AND family>?', cursorOf: row => [row.family], batchSize: 64
  }, async row => {
    if (campaignId && row.family.slice(8) !== campaignId) return;
    campaignPersonas[row.family.slice(8)] = await readDoc(db, owner, row.family);
    writer.mark('persona', row.family);
  });
  const checkpoints = {};
  const cpSql = `SELECT c.id,c.delta,c.digest,m.campaign_id,m.worldline_id,m.label,m.created_at,m.source,m.source_version,m.format,m.revision,m.parent_id
    FROM noa_v3_checkpoint c LEFT JOIN noa_v3_checkpoint_meta m ON m.owner_id=c.owner_id AND m.id=c.id
    WHERE c.owner_id=?${campaignId ? ' AND m.campaign_id=?' : ''}`;  await scanRows(db, q, {
    sql: cpSql, order: 'c.id', bind: [owner, ...scopeBind], cursorSql: 'AND c.id>?', cursorOf: row => [row.id], batchSize: 128
  }, async row => {
    if (row.delta && hashText(row.delta) !== row.digest) throw new Error('checkpoint_checksum');
    const delta = await readCheckpointDelta(db, owner, row);
    const cid = row.campaign_id ?? active?.campaignId;
    checkpoints[`${cid}:${row.id}`] = { id: row.id, campaignId: cid, worldlineId: row.worldline_id ?? null, label: row.label ?? null, createdAt: row.created_at ?? null, source: row.source ?? null, version: row.source_version ?? null, format: row.format ?? null, revision: row.revision ?? null, parentId: row.parent_id ?? null, snapshot: delta };
    writer.mark('checkpoints', `${cid}:${row.id}`);
  });
  const keys = ['active','actions','a2ui','campaignPersonas','campaigns','checkpoints','events','format','operations','persona','receipts','rng'].sort();
  await writer.push('{');
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]; if (i) await writer.push(','); await writer.push(JSON.stringify(key) + ':');
    if (key === 'active') await writeJson(writer, active);
    else if (key === 'persona') await writeJson(writer, persona);
    else if (key === 'campaignPersonas') await writeJson(writer, campaignPersonas);
    else if (key === 'checkpoints') await writeJson(writer, checkpoints);
    else if (key === 'format') await writer.push('"noa-sites-v1"');
    else if (key === 'operations') await writer.push('{}');
    else if (key === 'actions') await writeIndexItems(writer, deps, { kinds: actionKinds, category: 'actions', campaignId });
    else if (key === 'a2ui') {
      await writer.push('{');
      await writer.push('"active":');
      await writeIndexItems(writer, deps, {
        kinds: [V4_INDEX.uiActive], category: 'a2ui', campaignId,
        transform: row => decode(row.value).format === A2UI_FORMAT ? decode(row.value) : null
      });
      await writer.push(',"assets":');
      await writeIndexItems(writer, deps, {
        kinds: [V4_INDEX.uiAsset], category: 'a2ui', campaignId,
        transform: async row => {
          const asset = decode(row.value);
          if (asset.format !== A2UI_FORMAT) return null;
          if (!bucket) throw new Error('archive_r2_missing');
          const obj = await bucket.get(asset.objectKey);
          if (!obj) throw new Error('archive_r2_missing');
          const text = await obj.text();
          if (hashText(text) !== asset.digest) throw new Error('archive_r2_checksum');
          writer.mark('r2Assets', asset.objectKey);
          return { ...asset, template: JSON.parse(text) };
        }
      });
      await writer.push('}');
    }
    else if (key === 'events') {
      const eventSql = `SELECT campaign_id,worldline_id,seq,body FROM noa_v3_event WHERE owner_id=?${scopeWhere}`;      await writer.push('[');
      let first = true;
      await scanRows(db, q, {
        sql: eventSql, order: 'campaign_id,worldline_id,seq', bind: [owner, ...scopeBind],
        cursorSql: 'AND (campaign_id>? OR (campaign_id=? AND (worldline_id>? OR (worldline_id=? AND seq>?))))',
        cursorOf: row => [row.campaign_id, row.campaign_id, row.worldline_id, row.worldline_id, row.seq], batchSize: 256
      }, async row => {
        const event = decode(row.body);
        if (!first) await writer.push(',');
        first = false;
        writer.mark('events', `${row.campaign_id}/${row.worldline_id}/${event.id ?? event.eventId}`);
        await writeJson(writer, event);
      });
      await writer.push(']');
    }
    else if (key === 'receipts') {
      const txSql = `SELECT rowid,body FROM noa_v3_tx WHERE owner_id=?`;      const receiptOrder = `json_extract(body,'$.receipt.campaignId'),json_extract(body,'$.receipt.worldlineId'),json_extract(body,'$.receipt.idempotencyKey')`;
      const receiptCursor = `AND (json_extract(body,'$.receipt.campaignId')>? OR (json_extract(body,'$.receipt.campaignId')=? AND (json_extract(body,'$.receipt.worldlineId')>? OR (json_extract(body,'$.receipt.worldlineId')=? AND json_extract(body,'$.receipt.idempotencyKey')>?))))`;
      await writer.push('{');
      let first = true;
      await scanRows(db, q, {
        sql: txSql, order: receiptOrder, bind: [owner], cursorSql: receiptCursor,
        cursorOf: row => {
          const r = decode(row.body)?.receipt ?? {};
          return [r.campaignId, r.campaignId, r.worldlineId, r.worldlineId, r.idempotencyKey];
        }, batchSize: 256
      }, async row => {
        const stored = decode(row.body);
        if (!stored.receipt) return;
        const r = stored.receipt;
        if (campaignId && r.campaignId !== campaignId) return;
        const rid = `${r.campaignId}:${r.worldlineId}:${r.idempotencyKey}`;
        if (!first) await writer.push(',');
        first = false;
        writer.mark('receipts', rid);
        await writer.push(JSON.stringify(rid) + ':');
        await writeJson(writer, stored);
      });
      await writer.push('}');
    }
    else if (key === 'rng') {
      const rngSql = `SELECT receipt_id,event_id,consumed,body FROM noa_v3_rng WHERE owner_id=?`;      await writer.push('[');
      let first = true;
      await scanRows(db, q, {
        sql: rngSql, order: 'receipt_id', bind: [owner], cursorSql: 'AND receipt_id>?', cursorOf: row => [row.receipt_id], batchSize: 256
      }, async row => {
        const stored = decode(row.body);
        if (campaignId && stored?.receipt?.campaignId !== campaignId) return;
        if (!first) await writer.push(',');
        first = false;
        writer.mark('rng', row.receipt_id);
        await writeJson(writer, { receiptId: row.receipt_id, eventId: row.event_id, consumed: row.consumed, ...stored });
      });
      await writer.push(']');
    }
    else if (key === 'campaigns') {
      await writer.push('{'); const ckeys = [...campaigns.keys()].sort();
      for (let ci = 0; ci < ckeys.length; ci++) {
        if (ci) await writer.push(','); const cid = ckeys[ci]; const worldlines = campaigns.get(cid).sort();
        await writer.push(JSON.stringify(cid) + ':{"lines":{');
        for (let wi = 0; wi < worldlines.length; wi++) {
          if (wi) await writer.push(','); const wid = worldlines[wi]; await writer.push(JSON.stringify(wid) + ':{');
          const state = await stateFromComponents(db, owner, { campaignId: cid, worldlineId: wid });
          const working = await readDoc(db, owner, wfamily('working', cid, wid));
          const manifest = await readDoc(db, owner, wfamily('manifest', cid, wid));
          if (!working || !manifest || !state || !Number.isSafeInteger(state.revision)) throw new Error('archive_snapshot_missing');
          const rowsOf = async kind => {
            const family = wfamily(kind, cid, wid);
            const memSql = `SELECT d.slot,d.body,d.digest,COALESCE(o.seq,-1) AS order_seq FROM noa_v3_doc d LEFT JOIN noa_v3_memory_order o
              ON o.owner_id=d.owner_id AND o.campaign_id=? AND o.worldline_id=? AND o.kind=? AND o.memory_id=d.slot
              WHERE d.owner_id=? AND d.family=?`;            const values = [];
            await scanRows(db, q, {
              sql: memSql, order: 'order_seq,d.slot', bind: [cid, wid, kind, owner, family],
              cursorSql: 'AND (COALESCE(o.seq,-1)>? OR (COALESCE(o.seq,-1)=? AND d.slot>?))',
              cursorOf: row => [row.order_seq, row.order_seq, row.slot], batchSize: 128
            }, async r => {
              if (r.body && hashText(r.body) !== r.digest) throw new Error('v3_shard_checksum');
              const value = r.body ? decode(r.body) : await readDoc(db, owner, family, r.slot);
              if (!value || value.id !== r.slot) throw new Error('memory_record_missing');
              values.push(value);
              writer.mark(kind === 'entity' ? 'entities' : kind === 'relation' ? 'relations' : 'episodes', `${cid}/${wid}/${value.id}`);
            });
            return values;
          };
          await writer.push('"entities":'); await writeJson(writer, await rowsOf('entity'));
          await writer.push(',"episodes":'); await writeJson(writer, await rowsOf('episode'));
          await writer.push(',"manifest":'); await writeJson(writer, manifest);
          await writer.push(',"relations":'); await writeJson(writer, await rowsOf('relation'));
          await writer.push(',"state":'); await writeJson(writer, state);
          await writer.push(',"working":'); await writeJson(writer, working);
          await writer.push('}');
        }
        await writer.push('},"manifest":'); await writeJson(writer, await readDoc(db, owner, wfamily('manifest', cid, worldlines[0] ?? 'wl-main')));
        await writer.push('}');
      }
      await writer.push('}');
    }
  }
  await writer.push('}');
}
