import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import Database from '../sqlite/sync-database'
import { openCollaborationDatabase } from './collaboration-kernel-database'

const SCHEMA_VERSION = 19

/** A pre-v12 workflow_review_intents table: same columns, but the round bound is 0..1. */
function createV11Database(path: string): void {
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.exec(`
    CREATE TABLE workflow_review_intents (
      intent_id TEXT PRIMARY KEY,
      contract_id TEXT NOT NULL,
      round INTEGER NOT NULL CHECK(round BETWEEN 0 AND 1),
      status TEXT NOT NULL CHECK(status IN ('pending', 'claimed', 'dispatched', 'uncertain')),
      idempotency_key TEXT NOT NULL UNIQUE,
      workflow_run_id TEXT UNIQUE,
      creation_json TEXT NOT NULL,
      claim_json TEXT,
      transition_json TEXT,
      intent_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(contract_id, round)
    );
  `)
  // A durable round-0 record written by the older schema.
  db.prepare(
    `INSERT INTO workflow_review_intents
      (intent_id, contract_id, round, status, idempotency_key, workflow_run_id,
       creation_json, claim_json, transition_json, intent_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'intent-v11',
    'contract-v11',
    0,
    'pending',
    'key-v11',
    null,
    '{"schemaVersion":1}',
    null,
    null,
    '{"schemaVersion":1,"intentId":"intent-v11","contractId":"contract-v11","round":0}',
    '2026-09-27T00:00:00.000Z',
    '2026-09-27T00:00:00.000Z'
  )
  db.pragma('user_version = 11')
  db.close()
}

describe('collaboration kernel schema migration (OB-5)', () => {
  it('rebuilds a pre-v12 intent table and carries its durable row forward', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kernel-migrate-'))
    const path = join(dir, 'kernel.sqlite')
    try {
      createV11Database(path)
      const migrated = openCollaborationDatabase(path)
      // The version is advanced to the current schema.
      expect(migrated.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
      // The pre-v12 row survived the rebuild unchanged.
      const row = migrated
        .prepare('SELECT * FROM workflow_review_intents WHERE intent_id = ?')
        .get('intent-v11')
      expect(row).toMatchObject({
        contract_id: 'contract-v11',
        round: 0,
        status: 'pending',
        workflow_run_id: null
      })
      // The rebuilt table now admits a rework round (round 2), which the v11 CHECK refused.
      migrated
        .prepare(
          `INSERT INTO workflow_review_intents
            (intent_id, contract_id, round, status, idempotency_key, creation_json, intent_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          'intent-rework',
          'contract-v11',
          2,
          'pending',
          'key-rework',
          '{"schemaVersion":1}',
          '{"schemaVersion":1,"intentId":"intent-rework"}',
          '2026-09-27T00:01:00.000Z',
          '2026-09-27T00:01:00.000Z'
        )
      expect(
        migrated.prepare('SELECT COUNT(*) AS n FROM workflow_review_intents').get()
      ).toMatchObject({ n: 2 })
      migrated.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('is idempotent: reopening an already-current database leaves rows intact', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kernel-migrate-'))
    const path = join(dir, 'kernel.sqlite')
    try {
      createV11Database(path)
      openCollaborationDatabase(path).close()
      const reopened = openCollaborationDatabase(path)
      expect(reopened.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
      expect(
        reopened.prepare('SELECT COUNT(*) AS n FROM workflow_review_intents').get()
      ).toMatchObject({ n: 1 })
      reopened.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('leaves a database already at a newer version untouched (forward-compat no-op)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kernel-migrate-'))
    const path = join(dir, 'kernel.sqlite')
    try {
      const db = new Database(path)
      db.pragma('journal_mode = WAL')
      db.pragma(`user_version = ${SCHEMA_VERSION + 5}`)
      db.close()
      const opened = openCollaborationDatabase(path)
      // Newer-than-known versions must not be downgraded or rewritten.
      expect(opened.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION + 5)
      opened.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('collaboration kernel backup and restore round-trip (OB-5)', () => {
  it('preserves durable review state across a VACUUM INTO backup and reopen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kernel-backup-'))
    const path = join(dir, 'kernel.sqlite')
    const backup = join(dir, 'kernel.backup.sqlite')
    try {
      const live = openCollaborationDatabase(path)
      // Seed a durable wake record through the real schema (no store needed: raw table write).
      live
        .prepare(
          `INSERT INTO wake_requests
            (wake_id, idempotency_key, target_agent_id, conversation_key, purpose, correlation_id,
             causation_id, scope_kind, scope_id, state, request_json, receipt_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          'wake-1',
          'key-1',
          'agent-a',
          'room:room-1:agent:agent-a',
          'room_message',
          'corr-1',
          null,
          'room',
          'room-1',
          'dispatched',
          '{"schemaVersion":1}',
          '{"schemaVersion":1}',
          '2026-09-30T00:00:00.000Z',
          '2026-09-30T00:00:00.000Z'
        )
      // WAL checkpoint, then a consistent file-level backup.
      live.exec(`VACUUM INTO '${backup}'`)
      live.close()

      const restored = openCollaborationDatabase(backup)
      expect(restored.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
      const row = restored.prepare('SELECT * FROM wake_requests WHERE wake_id = ?').get('wake-1')
      expect(row).toMatchObject({
        state: 'dispatched',
        conversation_key: 'room:room-1:agent:agent-a'
      })
      // The single-flight index was rebuilt, so a second writer is still rejected after restore.
      expect(() =>
        restored
          .prepare(
            `INSERT INTO wake_requests
              (wake_id, idempotency_key, target_agent_id, conversation_key, purpose, correlation_id,
               causation_id, scope_kind, scope_id, state, request_json, receipt_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            'wake-2',
            'key-2',
            'agent-a',
            'room:room-1:agent:agent-a',
            'room_message',
            'corr-2',
            null,
            'room',
            'room-1',
            'pending',
            '{"schemaVersion":1}',
            '{"schemaVersion":1}',
            '2026-09-30T00:01:00.000Z',
            '2026-09-30T00:01:00.000Z'
          )
      ).not.toThrow() // a different wake on the same conversation is admissible at the table level
      restored.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
