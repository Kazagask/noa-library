export const PRODUCTION_SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS noa_production_session (
    owner_id TEXT PRIMARY KEY, id TEXT NOT NULL, phase TEXT NOT NULL,
    epoch TEXT NOT NULL, version INTEGER NOT NULL, generation TEXT, verification_id TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS noa_production_lease (
    owner_id TEXT PRIMARY KEY, token TEXT NOT NULL, expires INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS noa_production_receipt (
    owner_id TEXT NOT NULL, id TEXT NOT NULL, operation TEXT NOT NULL,
    fingerprint TEXT NOT NULL, actor TEXT NOT NULL, response TEXT NOT NULL,
    at TEXT NOT NULL, PRIMARY KEY (owner_id,id)
  )`,
  // Fence native V1/V2 stores at the SQL write, including old or in-flight callers.
  ...['noa_vault', 'noa_head', 'noa_shard'].flatMap(table =>
    ['INSERT', 'UPDATE', 'DELETE'].map(operation => {
      const owners = operation === 'UPDATE' ? 'OLD.owner_id, NEW.owner_id' : operation === 'INSERT' ? 'NEW.owner_id' : 'OLD.owner_id';
      return `CREATE TRIGGER IF NOT EXISTS ${table}_production_${operation.toLowerCase()}
        BEFORE ${operation} ON ${table}
        WHEN EXISTS(SELECT 1 FROM noa_production_session WHERE owner_id IN (${owners}) AND phase<>'rolled_back')
        BEGIN SELECT RAISE(ABORT,'noa_production_paused'); END`;
    }))
];
