import { migrateRoomItemConversations } from './room-v2-item-migration'
import { z } from 'zod'
import { migrateStudioRuntimeEvents } from '../studio-ops/studio-runtime-event-store'
import Database from '../sqlite/sync-database'

const SCHEMA_VERSION = 13

export type RoomV2Database = Database.Database

export function openRoomV2Database(path: string): RoomV2Database {
  const db = new Database(path)
  try {
    db.pragma('busy_timeout = 5000')
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL')
    db.pragma('foreign_keys = ON')
    migrate(db)
  } catch (error) {
    // Failed migrations must not leave a live connection/lock behind.
    db.close()
    throw error
  }
  return db
}

function migrate(db: RoomV2Database): void {
  let current = db.pragma('user_version', { simple: true }) as number
  if (current >= SCHEMA_VERSION) {
    return
  }

  db.exec('BEGIN IMMEDIATE')
  try {
    // A second opener may have migrated while this connection waited for the lock.
    current = db.pragma('user_version', { simple: true }) as number
    if (current < 1) {
      db.exec(`
      CREATE TABLE rooms (
        room_id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        room_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_rooms_status_updated ON rooms(status, updated_at DESC, room_id);

      CREATE TABLE room_members (
        room_id TEXT NOT NULL REFERENCES rooms(room_id),
        agent_id TEXT NOT NULL,
        status TEXT NOT NULL,
        member_json TEXT NOT NULL,
        PRIMARY KEY(room_id, agent_id)
      );
      CREATE INDEX idx_room_members_agent ON room_members(agent_id, status, room_id);

      CREATE TABLE room_events (
        event_id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(room_id),
        sequence INTEGER NOT NULL,
        idempotency_key TEXT NOT NULL,
        event_type TEXT NOT NULL,
        event_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(room_id, sequence),
        UNIQUE(room_id, idempotency_key)
      );
      CREATE INDEX idx_room_events_cursor ON room_events(room_id, sequence);
      CREATE INDEX idx_room_events_correlation ON room_events(room_id, created_at, event_id);

      CREATE TABLE room_deliveries (
        delivery_id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL REFERENCES room_events(event_id),
        room_id TEXT NOT NULL REFERENCES rooms(room_id),
        agent_id TEXT NOT NULL,
        attempt_id TEXT NOT NULL,
        status TEXT NOT NULL,
        wake_id TEXT,
        delivery_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(event_id, agent_id, attempt_id)
      );
      CREATE INDEX idx_room_deliveries_room_status ON room_deliveries(room_id, status, updated_at);
      CREATE INDEX idx_room_deliveries_wake ON room_deliveries(wake_id) WHERE wake_id IS NOT NULL;

      CREATE TABLE room_conversation_bindings (
        room_id TEXT NOT NULL REFERENCES rooms(room_id),
        agent_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        status TEXT NOT NULL,
        binding_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(room_id, agent_id)
      );

      CREATE TABLE room_discussion_grants (
        grant_id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(room_id),
        status TEXT NOT NULL,
        grant_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_room_grants_status ON room_discussion_grants(room_id, status, updated_at);

      CREATE TABLE room_read_markers (
        room_id TEXT NOT NULL REFERENCES rooms(room_id),
        reader_kind TEXT NOT NULL,
        reader_id TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        marker_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(room_id, reader_kind, reader_id)
      );

      CREATE TABLE room_context_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(room_id),
        covered_sequence INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_room_snapshots_latest ON room_context_snapshots(room_id, covered_sequence DESC);

      CREATE TABLE room_attention_items (
        attention_id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(room_id),
        status TEXT NOT NULL,
        attention_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_room_attention_status ON room_attention_items(room_id, status, updated_at);

      CREATE TABLE room_legacy_imports (
        source_hash TEXT PRIMARY KEY,
        receipt_json TEXT NOT NULL,
        imported_at TEXT NOT NULL
      );
    `)
    }
    if (current < 2) {
      db.exec(`
      CREATE UNIQUE INDEX idx_room_binding_provider_session
        ON room_conversation_bindings(provider, json_extract(binding_json, '$.sessionRef'));
      CREATE TABLE room_conversation_creation_claims (
        room_id TEXT NOT NULL REFERENCES rooms(room_id),
        agent_id TEXT NOT NULL,
        claim_id TEXT NOT NULL UNIQUE,
        claim_json TEXT NOT NULL,
        PRIMARY KEY(room_id, agent_id)
      );
    `)
    }
    if (current < 3) {
      // Room threads used to pin Studio's own launch model (only ever Grok's). The native
      // session owns its model now, so clear the pin; bound threads keep their identity.
      db.exec(`
      UPDATE room_conversation_creation_claims
        SET claim_json = json_set(claim_json, '$.context.model', json('null'))
        WHERE json_extract(claim_json, '$.context.model') IS NOT NULL;
    `)
    }
    if (current < 4) {
      db.exec(`CREATE INDEX IF NOT EXISTS idx_room_events_ticket_activity
        ON room_events(room_id, json_extract(event_json, '$.correlationId'), sequence DESC)`)
    }
    if (current < 5) {
      migrateStudioRuntimeEvents(db)
    }
    if (current < 6) {
      db.exec(`CREATE INDEX IF NOT EXISTS idx_room_delivery_usage ON room_deliveries(updated_at DESC)
        WHERE json_type(delivery_json, '$.nativeSessionRef') = 'text'`)
    }
    if (current < 7) {
      db.exec('CREATE INDEX IF NOT EXISTS idx_room_events_time ON room_events(created_at)')
    }
    if (current < 8) {
      migrateRoomItemConversations(db)
    }
    if (current < 12) {
      db.exec(`CREATE TABLE IF NOT EXISTS room_brief_revisions (
        revision INTEGER PRIMARY KEY AUTOINCREMENT, snapshot_id TEXT NOT NULL UNIQUE REFERENCES room_context_snapshots(snapshot_id),
        room_id TEXT NOT NULL REFERENCES rooms(room_id), human_revision INTEGER NOT NULL, metadata_json TEXT NOT NULL
      ); CREATE INDEX IF NOT EXISTS idx_room_brief_latest ON room_brief_revisions(room_id, human_revision DESC, revision DESC)`)
    }
    if (current < 12) {
      db.exec(`CREATE TABLE IF NOT EXISTS room_brief_injections (
        room_id TEXT NOT NULL REFERENCES rooms(room_id), agent_id TEXT NOT NULL, event_id TEXT NOT NULL,
        provider TEXT NOT NULL, session_ref TEXT NOT NULL, snapshot_id TEXT NOT NULL REFERENCES room_context_snapshots(snapshot_id),
        PRIMARY KEY(room_id, agent_id, event_id), UNIQUE(provider, session_ref)
      ); CREATE TABLE IF NOT EXISTS room_brief_generation_receipts (
        room_id TEXT NOT NULL REFERENCES rooms(room_id), trigger_key TEXT NOT NULL, state TEXT NOT NULL,
        PRIMARY KEY(room_id, trigger_key)
      )`)
    }
    if (current < 12) {
      db.exec(
        `CREATE TABLE IF NOT EXISTS room_brief_items(item_id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(room_id), item_json TEXT NOT NULL)`
      )
      const columns = db.prepare('PRAGMA table_info(room_brief_injections)').all()
      if (!columns.some((column) => column.name === 'references_json')) {
        db.exec(
          "ALTER TABLE room_brief_injections ADD COLUMN references_json TEXT NOT NULL DEFAULT '[]'"
        )
      }
    }
    if (current < 12) {
      migrateRoomItemConversations(db)
      db.exec(`CREATE INDEX IF NOT EXISTS idx_room_events_claude_ai_connector_grant
        ON room_events(json_extract(event_json, '$.claudeAiConnectorsGrant.agentId'), created_at DESC)
        WHERE json_extract(event_json, '$.claudeAiConnectorsGrant.agentId') IS NOT NULL`)
    }
    if (current < 13) {
      db.exec(`CREATE TABLE IF NOT EXISTS room_event_conversation_scopes (
        room_id TEXT NOT NULL REFERENCES rooms(room_id), event_id TEXT NOT NULL REFERENCES room_events(event_id),
        conversation_scope TEXT NOT NULL, PRIMARY KEY(room_id, event_id)
      )`)
    }
    if (current < SCHEMA_VERSION) {
      db.pragma(`user_version = ${SCHEMA_VERSION}`)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function roomV2DatabaseStats(db: RoomV2Database): Record<string, number> {
  const tables = {
    rooms: 'rooms',
    members: 'room_members',
    events: 'room_events',
    deliveries: 'room_deliveries',
    bindings: 'room_conversation_bindings',
    grants: 'room_discussion_grants',
    snapshots: 'room_context_snapshots',
    attention: 'room_attention_items',
    imports: 'room_legacy_imports'
  } as const
  return Object.fromEntries(
    Object.entries(tables).map(([key, table]) => {
      const row = z
        .object({ count: z.number() })
        .parse(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get())
      return [key, row.count]
    })
  )
}
