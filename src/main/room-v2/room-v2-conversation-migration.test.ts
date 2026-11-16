import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import { RoomV2Repository } from './room-v2-repository'

const NOW = '2026-08-30T08:00:00.000Z'
const OWNER = `native-owner:v1:${'a'.repeat(64)}`
const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function versionOneFixture(duplicateSession = false) {
  const directory = mkdtempSync(join(tmpdir(), 'room-migration-'))
  directories.push(directory)
  const path = join(directory, 'room.sqlite')
  const repository = new RoomV2Repository(path)
  for (const id of ['a', 'b']) {
    repository.createRoom({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      kind: 'group',
      title: id,
      status: 'active',
      defaultPolicy: 'mention_only',
      createdBy: { kind: 'operator', id: 'owner' },
      createdAt: NOW,
      updatedAt: NOW
    })
  }
  repository.close()
  const db = new DatabaseSync(path)
  db.exec(
    'DROP TABLE room_conversation_creation_claims; DROP INDEX idx_room_binding_provider_session; PRAGMA user_version = 1'
  )
  for (const id of ['a', 'b']) {
    const value = {
      schemaVersion: 2,
      roomId: id,
      agentId: 'agent-a',
      provider: 'hermes',
      sessionRef: duplicateSession ? 'same-session' : `stored-${id}`,
      status: 'active',
      capabilityEpoch: 1,
      lastDeliveredSequence: 3,
      updatedAt: NOW
    }
    db.prepare('INSERT INTO room_conversation_bindings VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      'agent-a',
      'hermes',
      'active',
      JSON.stringify(value),
      NOW
    )
  }
  db.close()
  return path
}

describe('Room creation schema migration', () => {
  it('rechecks the schema after another opener migrated before this connection acquired its lock', () => {
    const path = versionOneFixture()
    const exec = SyncDatabase.prototype.exec
    let interleaved = false
    const spy = vi
      .spyOn(SyncDatabase.prototype, 'exec')
      .mockImplementation(function (this: SyncDatabase, sql) {
        if (!interleaved && sql.startsWith('BEGIN')) {
          interleaved = true
          const other = new RoomV2Repository(path)
          other.close()
        }
        exec.call(this, sql)
      })
    try {
      const repository = new RoomV2Repository(path)
      expect(interleaved).toBe(true)
      expect(repository.getStats().bindings).toBe(2)
      repository.close()
    } finally {
      spy.mockRestore()
    }
  })

  it('upgrades v1 in place without changing existing provider refs or inferring creation claims', () => {
    const path = versionOneFixture()
    const repository = new RoomV2Repository(path)
    try {
      expect(repository.getConversationBinding('a', 'agent-a')).toMatchObject({
        sessionRef: 'stored-a',
        lastDeliveredSequence: 3
      })
      expect(repository.getConversationBinding('b', 'agent-a')).toMatchObject({
        sessionRef: 'stored-b',
        lastDeliveredSequence: 3
      })
      expect(repository.getConversationCreation('a', 'agent-a')).toBeNull()
    } finally {
      repository.close()
    }
    const db = new DatabaseSync(path)
    try {
      expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(13)
    } finally {
      db.close()
    }
  })

  it('rolls back a conflicting v1 upgrade without deleting either Room or history', () => {
    const path = versionOneFixture(true)
    expect(() => new RoomV2Repository(path)).toThrow()
    const db = new DatabaseSync(path)
    try {
      expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(1)
      expect(
        db.prepare('SELECT COUNT(*) AS count FROM room_conversation_bindings').get()?.count
      ).toBe(2)
      expect(
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE name = 'room_conversation_creation_claims'"
          )
          .get()
      ).toBeUndefined()
      expect(
        db
          .prepare(
            "SELECT DISTINCT json_extract(binding_json, '$.sessionRef') AS ref FROM room_conversation_bindings"
          )
          .all()
      ).toMatchObject([{ ref: 'same-session' }])
    } finally {
      db.close()
    }
  })

  it('enforces session uniqueness even for a writer bypassing the repository', () => {
    const path = versionOneFixture()
    const repository = new RoomV2Repository(path)
    repository.close()
    const db = new DatabaseSync(path)
    try {
      expect(() =>
        db.exec(
          "UPDATE room_conversation_bindings SET binding_json = json_set(binding_json, '$.sessionRef', 'stored-a') WHERE room_id = 'b'"
        )
      ).toThrow()
      expect(
        db
          .prepare(
            "SELECT json_extract(binding_json, '$.sessionRef') AS ref FROM room_conversation_bindings WHERE room_id = 'b'"
          )
          .get()?.ref
      ).toBe('stored-b')
    } finally {
      db.close()
    }
  })

  it('clears the Studio-pinned model from bound Room threads without touching their identity', () => {
    const path = versionOneFixture()
    new RoomV2Repository(path).close()
    const pinned = {
      roomId: 'a',
      agentId: 'agent-grok',
      claimId: 'claim-grok',
      context: {
        provider: 'grok',
        cwd: null,
        agentInstanceId: null,
        model: 'agent-gateway-auto',
        ownerRef: OWNER
      },
      createdAt: NOW,
      membershipEpoch: 0,
      state: 'bound',
      updatedAt: NOW
    }
    const db = new DatabaseSync(path)
    try {
      db.prepare('INSERT INTO room_conversation_creation_claims VALUES (?, ?, ?, ?)').run(
        'a',
        'agent-grok',
        'claim-grok',
        JSON.stringify(pinned)
      )
      db.exec('PRAGMA user_version = 2')
    } finally {
      db.close()
    }
    const repository = new RoomV2Repository(path)
    try {
      expect(repository.getConversationCreation('a', 'agent-grok')).toMatchObject({
        claimId: 'claim-grok',
        state: 'bound',
        context: { provider: 'grok', model: null, ownerRef: OWNER }
      })
    } finally {
      repository.close()
    }
  })
})
