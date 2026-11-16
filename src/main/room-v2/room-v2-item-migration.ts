import type { RoomV2Database } from './room-v2-database'

/** Called inside the Room schema transaction; legacy tables remain the old reader's authority. */
export function migrateRoomItemConversations(db: RoomV2Database): void {
  db.exec(`
    CREATE VIEW IF NOT EXISTS room_legacy_conversation_scopes AS
      SELECT room_id, agent_id, 'legacy' AS conversation_scope, 'binding' AS record_kind
      FROM room_conversation_bindings
      UNION ALL SELECT room_id, agent_id, 'legacy', 'claim'
      FROM room_conversation_creation_claims;
    CREATE TABLE IF NOT EXISTS room_context_policies (
      room_id TEXT PRIMARY KEY REFERENCES rooms(room_id), policy_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS room_item_conversation_bindings (
      room_id TEXT NOT NULL REFERENCES rooms(room_id), agent_id TEXT NOT NULL,
      conversation_scope TEXT NOT NULL, provider TEXT NOT NULL, status TEXT NOT NULL,
      binding_json TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY(room_id, agent_id, conversation_scope)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_room_item_session
      ON room_item_conversation_bindings(provider, json_extract(binding_json, '$.sessionRef'));
    CREATE TABLE IF NOT EXISTS room_item_conversation_creation_claims (
      room_id TEXT NOT NULL REFERENCES rooms(room_id), agent_id TEXT NOT NULL,
      conversation_scope TEXT NOT NULL, claim_id TEXT NOT NULL UNIQUE, claim_json TEXT NOT NULL,
      PRIMARY KEY(room_id, agent_id, conversation_scope)
    );
  `)
  for (const [target, other] of [
    ['room_conversation_bindings', 'room_item_conversation_bindings'],
    ['room_item_conversation_bindings', 'room_conversation_bindings']
  ]) {
    for (const operation of ['INSERT', 'UPDATE']) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS ${target}_${operation.toLowerCase()}_session_owner
        BEFORE ${operation} ON ${target}
        WHEN EXISTS (SELECT 1 FROM ${other} WHERE provider = NEW.provider
          AND json_extract(binding_json, '$.sessionRef') = json_extract(NEW.binding_json, '$.sessionRef'))
        BEGIN SELECT RAISE(ABORT, 'room_binding_session_already_owned'); END;`)
    }
  }
}
