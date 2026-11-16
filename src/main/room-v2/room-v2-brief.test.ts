import { roomBriefResponsibleReader } from './room-v2-brief-responsibility'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { RoomV2BriefAutomation } from './room-v2-brief-automation'
import { describe, expect, it, vi } from 'vitest'
import { RoomV2Repository } from './room-v2-repository'
import { RoomV2BriefService } from './room-v2-brief-service'

const at = '2026-11-08T05:00:00.000Z'
const actor = { kind: 'operator' as const, id: 'owner' }
function fixture(
  confidentiality: 'non_confidential' | 'confidential' | 'unclassified' = 'non_confidential'
) {
  const repository = new RoomV2Repository(':memory:')
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Room',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: actor,
    createdAt: at,
    updatedAt: at
  })
  repository.contextPolicy.configure('room', actor, {
    confidentiality,
    itemSessions: true,
    updatedAt: at
  })
  const generate = vi.fn(async () => ({
    summary: 'Decision: retain the legacy session. Pending: ticket-1.',
    model: 'claude-haiku-4-5-20251001',
    inputTokens: 100,
    outputTokens: 20
  }))
  return { repository, generate, service: new RoomV2BriefService(repository, generate) }
}

describe('Room brief ownership', () => {
  it.each(['confidential', 'unclassified'] as const)(
    'never sends %s Room content to the model',
    async (classification) => {
      const { repository, service, generate } = fixture(classification)
      try {
        await expect(service.draft('room', actor)).rejects.toThrow('room_item_sessions_disabled')
        expect(generate).not.toHaveBeenCalled()
      } finally {
        repository.close()
      }
    }
  )

  it('keeps human revisions effective after a newer machine draft and rejects stale edits', async () => {
    const { repository, service } = fixture()
    try {
      const first = await service.draft('room', actor)
      const manual = repository.briefs.publish(
        'room',
        actor,
        'Confirmed decision. Owner: manager.',
        first.id
      )
      await service.draft('room', actor)
      expect(repository.briefs.read('room', actor)?.id).toBe(manual.id)
      expect(() => repository.briefs.publish('room', actor, 'stale', first.id)).toThrow(
        'room_brief_revision_conflict'
      )
      expect(() => repository.briefs.read('room', { kind: 'agent', id: 'outsider' })).toThrow(
        'room_brief_forbidden'
      )
    } finally {
      repository.close()
    }
  })

  it('rejects a model mismatch and rechecks confidentiality after generation', async () => {
    const { repository, service, generate } = fixture()
    try {
      generate.mockResolvedValueOnce({
        summary: 'wrong',
        model: 'claude-sonnet',
        inputTokens: 100,
        outputTokens: 10
      })
      await expect(service.draft('room', actor)).rejects.toThrow('room_brief_model_unverified')
      generate.mockImplementationOnce(async () => {
        repository.contextPolicy.configure('room', actor, {
          confidentiality: 'confidential',
          itemSessions: false,
          updatedAt: at
        })
        return {
          summary: 'do not store',
          model: 'claude-haiku-4-5-20251001',
          inputTokens: 100,
          outputTokens: 10
        }
      })
      await expect(service.draft('room', actor)).rejects.toThrow('room_item_sessions_disabled')
    } finally {
      repository.close()
    }
  })
})

it('freezes the first-delivery brief and refuses a removed member', () => {
  const { repository } = fixture()
  try {
    repository.putMember({
      schemaVersion: 2,
      roomId: 'room',
      agentId: 'member',
      role: 'member',
      status: 'active',
      joinedAt: at
    })
    repository.claimConversationCreation({
      roomId: 'room',
      agentId: 'member',
      claimId: 'create',
      context: { provider: 'claude', cwd: null, agentInstanceId: null, model: null },
      createdAt: at
    })
    repository.completeConversationCreation('create', {
      schemaVersion: 2,
      roomId: 'room',
      agentId: 'member',
      provider: 'claude',
      sessionRef: 'session',
      status: 'active',
      capabilityEpoch: 1,
      lastDeliveredSequence: 0,
      updatedAt: at
    })
    repository.briefs.items.begin('room', actor, {
      kind: 'chat',
      title: 'Unfinished release',
      idempotencyKey: 'release'
    })
    const first = repository.briefs.publish('room', actor, 'Initial confirmed decision', null)
    const prefix = repository.briefs.deliveryPrefix('room', 'member', 'event-1', {
      agent: 'claude',
      sessionId: 'session'
    })
    repository.briefs.publish('room', actor, 'New decision', first.id)
    repository.briefs.items.begin('room', actor, {
      kind: 'chat',
      title: 'Later work',
      idempotencyKey: 'later'
    })
    expect(repository.briefs.deliveryPrefix('room', 'member', 'event-1')).toBe(prefix)
    expect(prefix).toContain('Initial confirmed decision')
    expect(prefix).toContain('Unfinished release')
    expect(prefix).toContain('room_get_context')
    expect(prefix).not.toContain('Later work')
    expect(
      repository.briefs.deliveryPrefix('room', 'member', 'event-2', {
        agent: 'claude',
        sessionId: 'session'
      })
    ).toBe('')
    repository.putMember({
      schemaVersion: 2,
      roomId: 'room',
      agentId: 'member',
      role: 'member',
      status: 'left',
      joinedAt: at,
      leftAt: at
    })
    expect(() => repository.briefs.deliveryPrefix('room', 'member', 'event-1')).toThrow(
      'room_brief_forbidden'
    )
  } finally {
    repository.close()
  }
})

it('runs only new completed-ticket triggers and retains an uncertain generation receipt across restart', async () => {
  const { repository } = fixture()
  const generate = vi.fn(async () => {
    throw new Error('provider unavailable')
  })
  const completed = () => [{ roomId: 'room', key: 'ticket:one:accepted', completedAt: at }]
  try {
    const first = new RoomV2BriefAutomation({ repository, generate, completed })
    await first.inspect()
    await first.close()
    const restarted = new RoomV2BriefAutomation({ repository, generate, completed })
    await restarted.inspect()
    expect(generate).toHaveBeenCalledOnce()
    await restarted.close()
  } finally {
    repository.close()
  }
})

it('projects current responsible authority without granting a nonmember access', () => {
  const { repository } = fixture()
  try {
    repository.putMember({
      schemaVersion: 2,
      roomId: 'room',
      agentId: 'lead',
      role: 'member',
      status: 'active',
      joinedAt: at
    })
    let currentLead = 'lead'
    repository.briefs.setResponsibleReader((_room, agent) => agent === currentLead)
    const lead = { kind: 'agent' as const, id: 'lead' }
    const manual = repository.briefs.publish('room', lead, 'Lead decision', null)
    currentLead = 'outsider'
    expect(() => repository.briefs.publish('room', lead, 'stale authority', manual.id)).toThrow(
      'room_brief_forbidden'
    )
    expect(() =>
      repository.briefs.publish(
        'room',
        { kind: 'agent', id: 'outsider' },
        'not a member',
        manual.id
      )
    ).toThrow('room_brief_forbidden')
  } finally {
    repository.close()
  }
})

it('reads the current primary lead from the original organization snapshot', () => {
  const snapshot: StudioOrganizationSnapshot = {
    schemaVersion: 1,
    directoryRevision: 1,
    organizationUnits: [
      {
        id: 'dept',
        name: 'Engineering',
        kind: 'department',
        parentId: null,
        roomId: 'room',
        leadRoleId: 'lead'
      }
    ],
    roles: [{ id: 'lead', name: 'Manager', responsibilities: 'Manage', primaryAgentId: 'one' }],
    agents: ['one', 'two'].map((id) => ({
      agentId: id,
      displayName: id,
      system: 'claude',
      workspaceId: 'workspace',
      assignments: [{ projectId: null, roleIds: ['lead'] }]
    }))
  }
  const allowed = roomBriefResponsibleReader(() => snapshot)
  expect(allowed('room', 'one')).toBe(true)
  snapshot.roles[0].primaryAgentId = 'two'
  expect(allowed('room', 'one')).toBe(false)
  expect(allowed('room', 'two')).toBe(true)
  expect(allowed('another-room', 'two')).toBe(false)
})
