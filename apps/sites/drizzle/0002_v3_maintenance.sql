CREATE TABLE IF NOT EXISTS noa_v3_head (owner_id TEXT PRIMARY KEY, generation TEXT NOT NULL, version INTEGER NOT NULL, migration TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_doc (owner_id TEXT NOT NULL, family TEXT NOT NULL, slot TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(owner_id,family,slot)) WITHOUT ROWID;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_revision (owner_id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL, revision INTEGER NOT NULL, memory_revision INTEGER NOT NULL, rng_cursor INTEGER, state_hash TEXT NOT NULL, PRIMARY KEY(owner_id,campaign_id,worldline_id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_tx (owner_id TEXT NOT NULL, event_id TEXT NOT NULL, idempotency_key TEXT NOT NULL, receipt_id TEXT NOT NULL, worldline_id TEXT NOT NULL, seq INTEGER NOT NULL, fingerprint TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(owner_id,idempotency_key));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS noa_v3_tx_event ON noa_v3_tx(owner_id,event_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS noa_v3_tx_receipt ON noa_v3_tx(owner_id,receipt_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS noa_v3_tx_seq ON noa_v3_tx(owner_id,seq DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS noa_v3_doc_family ON noa_v3_doc(owner_id,family);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS noa_v3_revision_revision ON noa_v3_revision(owner_id,revision);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_event (owner_id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL, event_id TEXT NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(owner_id,campaign_id,worldline_id,event_id));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS noa_v3_event_seq ON noa_v3_event(owner_id,campaign_id,worldline_id,seq);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_checkpoint_meta (owner_id TEXT NOT NULL, id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL, label TEXT, created_at TEXT NOT NULL, source TEXT, source_version TEXT, format TEXT, revision INTEGER, parent_id TEXT, PRIMARY KEY(owner_id,id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_adjacency (owner_id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL, relation_id TEXT NOT NULL, direction TEXT NOT NULL, PRIMARY KEY(owner_id,campaign_id,worldline_id,from_id,relation_id,direction));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS noa_v3_adjacency_from ON noa_v3_adjacency(owner_id,campaign_id,worldline_id,from_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_memory_order (owner_id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL, kind TEXT NOT NULL, memory_id TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY(owner_id,campaign_id,worldline_id,kind,memory_id));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS noa_v3_memory_order_seq ON noa_v3_memory_order(owner_id,campaign_id,worldline_id,kind,seq);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_rng (owner_id TEXT NOT NULL, receipt_id TEXT NOT NULL, event_id TEXT, consumed INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL, PRIMARY KEY(owner_id,receipt_id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_index (owner_id TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(owner_id,kind,key));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS noa_v3_index_kind ON noa_v3_index(owner_id,kind,value);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_checkpoint (owner_id TEXT NOT NULL, id TEXT NOT NULL, parent_id TEXT, state_hash TEXT NOT NULL, memory_hash TEXT NOT NULL, rng_cursor INTEGER, delta TEXT NOT NULL, digest TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(owner_id,id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_todo (owner_id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL, todo_id TEXT NOT NULL, status TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(owner_id,campaign_id,worldline_id,todo_id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_doc_chunk (owner_id TEXT NOT NULL, family TEXT NOT NULL, slot TEXT NOT NULL, ordinal INTEGER NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(owner_id,family,slot,ordinal));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_archive (owner_id TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL, chunk_bytes INTEGER NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(owner_id,id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_archive_integrity (owner_id TEXT NOT NULL, archive_id TEXT NOT NULL, manifest TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(owner_id,archive_id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_archive_chunk (owner_id TEXT NOT NULL, archive_id TEXT NOT NULL, ordinal INTEGER NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(owner_id,archive_id,ordinal));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_activation (owner_id TEXT NOT NULL, id TEXT NOT NULL, source_version TEXT, generation TEXT, summary TEXT NOT NULL, digest TEXT NOT NULL, created_at TEXT NOT NULL, consumed_at TEXT, PRIMARY KEY(owner_id,id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_authority_smoke (owner_id TEXT NOT NULL, started_at TEXT NOT NULL, PRIMARY KEY(owner_id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_authority_pointer (owner_id TEXT NOT NULL, target TEXT NOT NULL, v3_generation TEXT, frozen INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY(owner_id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_migration_progress (owner_id TEXT NOT NULL, stage TEXT NOT NULL, cursor TEXT, batches INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY(owner_id,stage));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_checkpoint_chunk (owner_id TEXT NOT NULL, checkpoint_id TEXT NOT NULL, ordinal INTEGER NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(owner_id,checkpoint_id,ordinal));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_recovery_session (owner_id TEXT NOT NULL, session_id TEXT NOT NULL, manifest_sha256 TEXT NOT NULL, manifest TEXT NOT NULL, state TEXT NOT NULL, expected_batches INTEGER NOT NULL, applied_batches INTEGER NOT NULL DEFAULT 0, expected_rows INTEGER NOT NULL, applied_rows INTEGER NOT NULL DEFAULT 0, started_at TEXT NOT NULL, finalized_at TEXT, PRIMARY KEY(owner_id,session_id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_recovery_batch (owner_id TEXT NOT NULL, session_id TEXT NOT NULL, batch_id TEXT NOT NULL, ordinal INTEGER NOT NULL, sha256 TEXT NOT NULL, rows INTEGER NOT NULL, bytes INTEGER NOT NULL, state TEXT NOT NULL, applied_at TEXT, PRIMARY KEY(owner_id,session_id,batch_id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_cas_guard (success INTEGER CHECK(success=1));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_production_session (
    owner_id TEXT PRIMARY KEY, id TEXT NOT NULL, phase TEXT NOT NULL,
    epoch TEXT NOT NULL, version INTEGER NOT NULL, generation TEXT, verification_id TEXT
  );
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_production_lease (
    owner_id TEXT PRIMARY KEY, token TEXT NOT NULL, expires INTEGER NOT NULL
  );
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_production_receipt (
    owner_id TEXT NOT NULL, id TEXT NOT NULL, operation TEXT NOT NULL,
    fingerprint TEXT NOT NULL, actor TEXT NOT NULL, response TEXT NOT NULL,
    at TEXT NOT NULL, PRIMARY KEY (owner_id,id)
  );
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS noa_vault_production_insert
        BEFORE INSERT ON noa_vault
        WHEN EXISTS(SELECT 1 FROM noa_production_session WHERE owner_id IN (NEW.owner_id) AND phase<>'rolled_back')
        BEGIN SELECT RAISE(ABORT,'noa_production_paused'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS noa_vault_production_update
        BEFORE UPDATE ON noa_vault
        WHEN EXISTS(SELECT 1 FROM noa_production_session WHERE owner_id IN (OLD.owner_id, NEW.owner_id) AND phase<>'rolled_back')
        BEGIN SELECT RAISE(ABORT,'noa_production_paused'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS noa_vault_production_delete
        BEFORE DELETE ON noa_vault
        WHEN EXISTS(SELECT 1 FROM noa_production_session WHERE owner_id IN (OLD.owner_id) AND phase<>'rolled_back')
        BEGIN SELECT RAISE(ABORT,'noa_production_paused'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS noa_head_production_insert
        BEFORE INSERT ON noa_head
        WHEN EXISTS(SELECT 1 FROM noa_production_session WHERE owner_id IN (NEW.owner_id) AND phase<>'rolled_back')
        BEGIN SELECT RAISE(ABORT,'noa_production_paused'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS noa_head_production_update
        BEFORE UPDATE ON noa_head
        WHEN EXISTS(SELECT 1 FROM noa_production_session WHERE owner_id IN (OLD.owner_id, NEW.owner_id) AND phase<>'rolled_back')
        BEGIN SELECT RAISE(ABORT,'noa_production_paused'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS noa_head_production_delete
        BEFORE DELETE ON noa_head
        WHEN EXISTS(SELECT 1 FROM noa_production_session WHERE owner_id IN (OLD.owner_id) AND phase<>'rolled_back')
        BEGIN SELECT RAISE(ABORT,'noa_production_paused'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS noa_shard_production_insert
        BEFORE INSERT ON noa_shard
        WHEN EXISTS(SELECT 1 FROM noa_production_session WHERE owner_id IN (NEW.owner_id) AND phase<>'rolled_back')
        BEGIN SELECT RAISE(ABORT,'noa_production_paused'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS noa_shard_production_update
        BEFORE UPDATE ON noa_shard
        WHEN EXISTS(SELECT 1 FROM noa_production_session WHERE owner_id IN (OLD.owner_id, NEW.owner_id) AND phase<>'rolled_back')
        BEGIN SELECT RAISE(ABORT,'noa_production_paused'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS noa_shard_production_delete
        BEFORE DELETE ON noa_shard
        WHEN EXISTS(SELECT 1 FROM noa_production_session WHERE owner_id IN (OLD.owner_id) AND phase<>'rolled_back')
        BEGIN SELECT RAISE(ABORT,'noa_production_paused'); END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_schema (
    owner_id TEXT NOT NULL, component_type TEXT NOT NULL, version INTEGER NOT NULL,
    schema_json TEXT NOT NULL, digest TEXT NOT NULL, registered_at TEXT NOT NULL,
    PRIMARY KEY(owner_id,component_type,version)) WITHOUT ROWID;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_entity (
    owner_id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL,
    entity_id TEXT NOT NULL, entity_type TEXT NOT NULL, meta TEXT NOT NULL, digest TEXT NOT NULL,
    revision INTEGER NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(owner_id,campaign_id,worldline_id,entity_id)) WITHOUT ROWID;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_component (
    owner_id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL,
    entity_id TEXT NOT NULL, component_type TEXT NOT NULL, component_key TEXT NOT NULL,
    body TEXT NOT NULL, digest TEXT NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(owner_id,campaign_id,worldline_id,entity_id,component_type,component_key)) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS noa_v3_component_type ON noa_v3_component(owner_id,campaign_id,worldline_id,component_type);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS noa_v3_component_digest ON noa_v3_component(owner_id,digest);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_collection_item (
    owner_id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL,
    collection_id TEXT NOT NULL, item_key TEXT NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL,
    revision INTEGER NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(owner_id,campaign_id,worldline_id,collection_id,item_key)) WITHOUT ROWID;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS noa_v3_collection_id ON noa_v3_collection_item(owner_id,campaign_id,worldline_id,collection_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_component_index (
    owner_id TEXT NOT NULL, campaign_id TEXT NOT NULL, worldline_id TEXT NOT NULL,
    index_name TEXT NOT NULL, index_key TEXT NOT NULL, entity_id TEXT NOT NULL,
    component_type TEXT NOT NULL, component_key TEXT NOT NULL,
    PRIMARY KEY(owner_id,campaign_id,worldline_id,index_name,index_key)) WITHOUT ROWID;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS noa_v3_component_checkpoint (
    owner_id TEXT NOT NULL, id TEXT NOT NULL, parent_id TEXT, delta TEXT NOT NULL,
    digest TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY(owner_id,id)) WITHOUT ROWID;
