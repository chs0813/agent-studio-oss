import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { openRoomV2Database } from '../room-v2/room-v2-database'

it('records ordered owner transitions and preserves delivery when event insertion fails', () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-runtime-owner-'))
  const path = join(directory, 'rooms.sqlite')
  const repository = new RoomV2Repository(path)
  const db = openRoomV2Database(path)
  const now = '2026-10-31T00:00:00Z'
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    repository.createRoom({
      schemaVersion: 2,
      id: 'r',
      idempotencyKey: 'r',
      kind: 'group',
      title: 'Test',
      status: 'active',
      defaultPolicy: 'mention_only',
      createdBy: { kind: 'operator', id: 'operator' },
      createdAt: now,
      updatedAt: now
    })
    repository.appendEvent({
      schemaVersion: 2,
      id: 'e',
      idempotencyKey: 'e',
      roomId: 'r',
      type: 'message',
      actor: { kind: 'operator', id: 'operator' },
      correlationId: 'c',
      body: 'PRIVATE MESSAGE',
      createdAt: now
    })
    const base = {
      schemaVersion: 2,
      id: 'd',
      eventId: 'e',
      roomId: 'r',
      agentId: 'a',
      attemptId: 'attempt',
      updatedAt: now
    }
    for (const status of ['pending', 'working', 'held', 'completed']) {
      repository.putDelivery({ ...base, status })
    }
    expect(repository.runtimeEvents.list({ kind: 'delivery' }).map((event) => event.state)).toEqual(
      ['completed', 'held', 'working', 'pending']
    )
    repository.putAttentionItem({
      schemaVersion: 2,
      id: 'attention',
      roomId: 'r',
      source: { kind: 'delivery', id: 'd' },
      category: 'approval_required',
      status: 'open',
      createdAt: now,
      updatedAt: now
    })
    expect(repository.runtimeEvents.latest('approval', 'attention')?.state).toBe('open')
    db.exec(
      "CREATE TRIGGER event_write_failure BEFORE INSERT ON studio_runtime_events BEGIN SELECT RAISE(ABORT, 'test'); END"
    )
    expect(repository.putDelivery({ ...base, status: 'failed' }).status).toBe('failed')
    expect(repository.getDeliveryById('d')?.status).toBe('failed')
    expect(JSON.stringify(repository.runtimeEvents.list())).not.toContain('PRIVATE MESSAGE')
  } finally {
    error.mockRestore()
    db.close()
    repository.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
