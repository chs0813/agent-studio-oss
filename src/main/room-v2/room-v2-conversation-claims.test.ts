import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'

import { RoomV2Repository } from './room-v2-repository'

const NOW = '2026-08-30T08:00:00.000Z'
const context = {
  provider: 'hermes',
  cwd: '/tmp/room-work',
  agentInstanceId: 'research',
  model: null
}
const repositories: RoomV2Repository[] = []
const directories: string[] = []
afterEach(() => {
  for (const repository of repositories.splice(0)) {
    repository.close()
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function open(path = ':memory:') {
  const repository = new RoomV2Repository(path)
  repositories.push(repository)
  return repository
}

function seed(repository: RoomV2Repository, roomId = 'room-a') {
  repository.createRoom({
    schemaVersion: 2,
    id: roomId,
    idempotencyKey: roomId,
    kind: 'group',
    title: roomId,
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: NOW,
    updatedAt: NOW
  })
  repository.putMember({
    schemaVersion: 2,
    roomId,
    agentId: 'agent-a',
    role: 'member',
    status: 'active',
    joinedAt: NOW
  })
}

function claim(roomId = 'room-a', claimId = 'claim-a') {
  return { roomId, agentId: 'agent-a', claimId, context, createdAt: NOW }
}

function binding(roomId = 'room-a', sessionRef = 'hermes-stored-a') {
  return {
    schemaVersion: 2,
    roomId,
    agentId: 'agent-a',
    provider: 'hermes',
    sessionRef,
    status: 'active',
    capabilityEpoch: 1,
    lastDeliveredSequence: 0,
    updatedAt: NOW
  }
}

describe('Room conversation creation ownership', () => {
  it('does not silently replace a binding missing from an already bound claim', () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-missing-binding-'))
    directories.push(directory)
    const path = join(directory, 'room.sqlite')
    const repository = open(path)
    seed(repository)
    repository.claimConversationCreation(claim())
    repository.completeConversationCreation('claim-a', binding())
    const external = new DatabaseSync(path)
    try {
      external.exec('DELETE FROM room_conversation_bindings')
    } finally {
      external.close()
    }
    expect(() => repository.completeConversationCreation('claim-a', binding())).toThrow(
      'room_creation_bound_session_missing'
    )
    expect(() => repository.putConversationBinding(binding('room-a', 'replacement'))).toThrow(
      'room_creation_bound_session_missing'
    )
    expect(repository.getConversationBinding('room-a', 'agent-a')).toBeNull()
  })

  it('preserves a newer matching closed binding during explicit reconciliation', () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-reconcile-'))
    directories.push(directory)
    const path = join(directory, 'room.sqlite')
    const repository = open(path)
    seed(repository)
    repository.claimConversationCreation(claim())
    repository.holdConversationCreation('claim-a', NOW)
    const newer = {
      ...binding(),
      status: 'closed',
      lastDeliveredSequence: 9,
      capabilityEpoch: 10,
      updatedAt: '2026-08-30T09:00:00.000Z'
    }
    // Simulate an older application/manual recovery writer; normal callers are gated.
    const external = new DatabaseSync(path)
    try {
      external
        .prepare('INSERT INTO room_conversation_bindings VALUES (?, ?, ?, ?, ?, ?)')
        .run('room-a', 'agent-a', 'hermes', 'closed', JSON.stringify(newer), newer.updatedAt)
    } finally {
      external.close()
    }
    expect(repository.completeConversationCreation('claim-a', binding())).toEqual(newer)
    expect(repository.getConversationCreation('room-a', 'agent-a')).toMatchObject({
      state: 'bound',
      updatedAt: newer.updatedAt
    })
  })

  it.each(['creating', 'needs_attention'])(
    'rejects direct publication while claim is %s',
    (state) => {
      const repository = open()
      seed(repository)
      repository.claimConversationCreation(claim())
      if (state === 'needs_attention') {
        repository.holdConversationCreation('claim-a', NOW)
      }
      expect(() => repository.putConversationBinding({ ...binding(), provider: 'codex' })).toThrow(
        'room_binding_creation_claim_required'
      )
      expect(() =>
        repository.putConversationBinding({ ...binding(), status: 'closed', capabilityEpoch: 10 })
      ).toThrow('room_binding_creation_claim_required')
      expect(repository.getConversationBinding('room-a', 'agent-a')).toBeNull()
      repository.completeConversationCreation('claim-a', binding())
      expect(repository.getConversationCreation('room-a', 'agent-a')?.state).toBe('bound')
    }
  )

  it('claims a Room member once and preserves the original context on replay', () => {
    const repository = open()
    seed(repository)
    expect(repository.claimConversationCreation(claim())).toMatchObject({
      claimed: true,
      claim: { state: 'creating' }
    })
    expect(repository.claimConversationCreation(claim('room-a', 'second-attempt'))).toMatchObject({
      claimed: false,
      claim: { claimId: 'claim-a', context, state: 'creating' }
    })
    expect(repository.getConversationBinding('room-a', 'agent-a')).toBeNull()
  })

  it('uses one SQLite claim across separate repository instances and cold reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-claims-'))
    directories.push(directory)
    const path = join(directory, 'room.sqlite')
    const first = open(path)
    seed(first)
    expect(first.claimConversationCreation(claim()).claimed).toBe(true)
    const second = open(path)
    expect(second.claimConversationCreation(claim('room-a', 'other-process')).claimed).toBe(false)
    first.close()
    repositories.splice(repositories.indexOf(first), 1)
    const reopened = open(path)
    expect(reopened.claimConversationCreation(claim('room-a', 'after-restart'))).toMatchObject({
      claimed: false
    })
  })

  it('allows the same Agent in two Rooms but rejects sharing their provider conversation', () => {
    const repository = open()
    seed(repository)
    seed(repository, 'room-b')
    repository.claimConversationCreation(claim())
    repository.claimConversationCreation(claim('room-b', 'claim-b'))
    repository.completeConversationCreation('claim-a', binding())
    expect(() => repository.completeConversationCreation('claim-b', binding('room-b'))).toThrow(
      'room_binding_session_already_owned'
    )
    expect(repository.getConversationCreation('room-b', 'agent-a')?.state).toBe('creating')
    expect(repository.getConversationBinding('room-b', 'agent-a')).toBeNull()
    repository.completeConversationCreation('claim-b', binding('room-b', 'hermes-stored-b'))
    expect(repository.getConversationCreation('room-b', 'agent-a')?.state).toBe('bound')
  })

  it('completes atomically, permits exact replay, and never replaces an existing session', () => {
    const repository = open()
    seed(repository)
    repository.claimConversationCreation(claim())
    repository.completeConversationCreation('claim-a', binding())
    repository.completeConversationCreation('claim-a', binding())
    expect(() =>
      repository.completeConversationCreation('claim-a', binding('room-a', 'replacement'))
    ).toThrow('room_binding_identity_conflict')
    expect(() => repository.putConversationBinding(binding('room-a', 'replacement'))).toThrow(
      'room_binding_identity_conflict'
    )
    expect(repository.getConversationBinding('room-a', 'agent-a')?.sessionRef).toBe(
      'hermes-stored-a'
    )
  })

  it('does not let delayed creation overwrite delivery progress', () => {
    const repository = open()
    seed(repository)
    repository.claimConversationCreation(claim())
    repository.completeConversationCreation('claim-a', binding())
    repository.putConversationBinding({ ...binding(), lastDeliveredSequence: 10 })
    repository.completeConversationCreation('claim-a', binding())
    expect(repository.getConversationBinding('room-a', 'agent-a')?.lastDeliveredSequence).toBe(10)
    expect(() => repository.putConversationBinding(binding())).toThrow(
      'room_binding_sequence_regression'
    )
  })

  it('holds ambiguous creates across retries instead of issuing another creation permit', () => {
    const repository = open()
    seed(repository)
    repository.claimConversationCreation(claim())
    repository.holdConversationCreation('claim-a', NOW)
    expect(repository.claimConversationCreation(claim('room-a', 'retry'))).toMatchObject({
      claimed: false,
      claim: { state: 'needs_attention' }
    })
    // Reconciliation may complete only the original claim once the durable id is known.
    repository.completeConversationCreation('claim-a', binding())
    expect(repository.getConversationCreation('room-a', 'agent-a')?.state).toBe('bound')
    repository.holdConversationCreation('claim-a', NOW)
    expect(repository.getConversationCreation('room-a', 'agent-a')?.state).toBe('bound')
  })

  it.each(['cwd', 'agentInstanceId', 'model', 'provider'])(
    'rejects changed %s on an existing claim',
    (key) => {
      const repository = open()
      seed(repository)
      repository.claimConversationCreation(claim())
      const changed = key === 'provider' ? 'codex' : key === 'cwd' ? '/tmp/elsewhere' : 'changed'
      expect(() =>
        repository.claimConversationCreation({
          ...claim(),
          context: { ...context, [key]: changed }
        })
      ).toThrow('room_creation_context_conflict')
    }
  )

  it('rejects unknown/mismatched claim identities and leaves no partial binding', () => {
    const repository = open()
    seed(repository)
    seed(repository, 'room-b')
    repository.claimConversationCreation(claim())
    expect(() => repository.completeConversationCreation('missing', binding())).toThrow(
      'room_creation_claim_not_found'
    )
    expect(() => repository.completeConversationCreation('claim-a', binding('room-b'))).toThrow(
      'room_creation_claim_mismatch'
    )
    expect(() =>
      repository.completeConversationCreation('claim-a', { ...binding(), provider: 'codex' })
    ).toThrow('room_creation_claim_mismatch')
    expect(repository.getStats().bindings).toBe(0)
  })

  it('requires active membership both before creation and before binding publication', () => {
    const repository = open()
    seed(repository)
    expect(() => repository.claimConversationCreation({ ...claim(), agentId: 'unknown' })).toThrow(
      'room_creation_member_inactive'
    )
    repository.claimConversationCreation(claim())
    repository.putMember({
      schemaVersion: 2,
      roomId: 'room-a',
      agentId: 'agent-a',
      role: 'member',
      status: 'left',
      joinedAt: NOW,
      leftAt: NOW
    })
    expect(() => repository.completeConversationCreation('claim-a', binding())).toThrow(
      'room_creation_member_inactive'
    )
    expect(repository.getConversationBinding('room-a', 'agent-a')).toBeNull()
  })

  it('does not infer ownership from legacy bindings or accept credential/transcript fields', () => {
    const repository = open()
    seed(repository)
    expect(() =>
      repository.claimConversationCreation({
        ...claim(),
        context: { ...context, env: { TOKEN: 'fixture' } }
      })
    ).toThrow()
    expect(() =>
      repository.claimConversationCreation({
        ...claim(),
        context: { ...context, transcriptPath: '/private/chat' }
      })
    ).toThrow()
    repository.putConversationBinding(binding())
    expect(() => repository.claimConversationCreation(claim())).toThrow(
      'room_creation_existing_binding_requires_review'
    )
  })
})
