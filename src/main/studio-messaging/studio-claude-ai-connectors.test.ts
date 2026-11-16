import { afterEach, expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import {
  departmentDirectory,
  organizationOf,
  room,
  member
} from '../studio-tickets/studio-ticket.fixture'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import {
  activeClaudeAiConnectorGrant,
  releaseClaudeAiConnectors
} from './studio-claude-ai-connectors'
const repositories: RoomV2Repository[] = []
afterEach(() => repositories.splice(0).forEach((repository) => repository.close()))
function fixture() {
  const repository = new RoomV2Repository(':memory:')
  repositories.push(repository)
  repository.createRoom(room('dev-room'))
  for (const id of ['eng', 'lead', 'ceo']) {
    repository.putMember(member('dev-room', id))
  }
  const base = organizationOf(departmentDirectory('dev-room'))
  const organization = {
    ...base,
    organizationUnits: base.organizationUnits.map((unit) =>
      unit.id === 'root' ? { ...unit, leadRoleId: 'chief' } : unit
    ),
    roles: [
      ...base.roles,
      { id: 'chief', name: 'CEO', responsibilities: '', organizationUnitId: 'root' }
    ],
    agents: [
      ...base.agents,
      {
        agentId: 'ceo',
        displayName: 'CEO',
        system: 'claude' as const,
        workspaceId: 'folder',
        assignments: [{ projectId: null, roleIds: ['chief'] }]
      }
    ]
  }
  const at = new Date('2026-11-08T00:00:00Z')
  const policy = new StudioApprovalPolicyOwner({
    repository,
    organization: () => organization,
    now: () => at,
    forwardToPrivate: vi.fn(async () => undefined)
  })
  const approvals = new StudioApprovalQueue({
    repository,
    policy,
    now: () => at,
    describeAgent: (id) => id,
    deliver: vi.fn(async () => undefined),
    claudeAiConnectorTicket: () => ({ status: 'open', returns: 0 }),
    claudeAiConnectorAgent: () => true
  })
  return { repository, approvals, at }
}
it('requires the original superior, persists an approved grant and releases it at the same timestamp', () => {
  const { repository, approvals, at } = fixture()
  const entry = approvals.request('eng', 'dev-room', {
    category: 'claude_ai_connectors',
    title: 'Temporary connector',
    detail: 'Read a required document',
    claudeAiConnectors: {}
  })
  expect(
    activeClaudeAiConnectorGrant(repository, { get: () => null }, 'eng', at.getTime())
  ).toBeNull()
  expect(() =>
    approvals.decide(
      { roomId: 'dev-room', attentionId: entry.attentionId, decision: 'approve' },
      'eng'
    )
  ).toThrow()
  approvals.decide(
    { roomId: 'dev-room', attentionId: entry.attentionId, decision: 'approve' },
    'lead'
  )
  expect(
    activeClaudeAiConnectorGrant(repository, { get: () => null }, 'eng', at.getTime())
  ).toMatchObject({ agentId: 'eng', grantedBy: 'lead', reason: 'Read a required document' })
  expect(releaseClaudeAiConnectors(repository, 'eng', at)).toEqual({ released: true })
  expect(
    activeClaudeAiConnectorGrant(repository, { get: () => null }, 'eng', at.getTime())
  ).toBeNull()
})
it('routes a manager to CEO, while the user can decide any original request', () => {
  const { repository, approvals, at } = fixture()
  const entry = approvals.request('lead', 'dev-room', {
    category: 'claude_ai_connectors',
    title: 'Needed',
    detail: 'reason',
    claudeAiConnectors: {}
  })
  expect(() =>
    approvals.decide(
      { roomId: 'dev-room', attentionId: entry.attentionId, decision: 'approve' },
      'eng'
    )
  ).toThrow()
  approvals.decide(
    { roomId: 'dev-room', attentionId: entry.attentionId, decision: 'approve' },
    'ceo'
  )
  expect(
    activeClaudeAiConnectorGrant(repository, { get: () => null }, 'lead', at.getTime())?.grantedBy
  ).toBe('ceo')
  const next = approvals.request('eng', 'dev-room', {
    category: 'claude_ai_connectors',
    title: 'User decision',
    detail: 'reason',
    claudeAiConnectors: {}
  })
  approvals.decide({ roomId: 'dev-room', attentionId: next.attentionId, decision: 'approve' })
  expect(
    activeClaudeAiConnectorGrant(repository, { get: () => null }, 'eng', at.getTime())
  ).not.toBeNull()
})

it('does not revive a delivered ticket grant after the delivery is returned', () => {
  const { repository, approvals, at } = fixture()
  const entry = approvals.request('eng', 'dev-room', {
    category: 'claude_ai_connectors',
    title: 'Needed',
    detail: 'reason',
    claudeAiConnectors: { ticketId: 'ticket' }
  })
  approvals.decide(
    { roomId: 'dev-room', attentionId: entry.attentionId, decision: 'approve' },
    'lead'
  )
  expect(
    activeClaudeAiConnectorGrant(
      repository,
      { get: () => ({ status: 'open', returns: 0 }) },
      'eng',
      at.getTime()
    )
  ).not.toBeNull()
  expect(
    activeClaudeAiConnectorGrant(
      repository,
      { get: () => ({ status: 'delivered', returns: 0 }) },
      'eng',
      at.getTime()
    )
  ).toBeNull()
  expect(
    activeClaudeAiConnectorGrant(
      repository,
      { get: () => ({ status: 'open', returns: 1 }) },
      'eng',
      at.getTime()
    )
  ).toBeNull()
})
it('does not accept user preference or forged grant fields from an Agent tool', () => {
  const { repository, approvals, at } = fixture()
  for (const forged of [
    { claudeAiConnectorsEnabled: true },
    { claudeAiConnectorsGrant: { agentId: 'eng', grantedBy: 'lead' } },
    { claudeAiConnectors: { enabled: true } }
  ]) {
    expect(() =>
      approvals.execute(
        'studio_request_approval',
        {
          category: 'claude_ai_connectors',
          title: 'request',
          detail: 'reason',
          claudeAiConnectors: {},
          ...forged
        },
        { agentId: 'eng', roomId: 'dev-room' }
      )
    ).toThrow()
  }
  expect(
    activeClaudeAiConnectorGrant(repository, { get: () => null }, 'eng', at.getTime())
  ).toBeNull()
})
it('releases only the caller own grant through the existing request tool', () => {
  const { repository, approvals, at } = fixture()
  const entry = approvals.request('eng', 'dev-room', {
    category: 'claude_ai_connectors',
    title: 'Needed',
    detail: 'reason',
    claudeAiConnectors: {}
  })
  approvals.decide(
    { roomId: 'dev-room', attentionId: entry.attentionId, decision: 'approve' },
    'lead'
  )
  approvals.execute(
    'studio_request_approval',
    {
      category: 'claude_ai_connectors',
      title: 'Release',
      detail: 'Finished',
      claudeAiConnectors: { action: 'release' }
    },
    { agentId: 'lead', roomId: 'dev-room' }
  )
  expect(
    activeClaudeAiConnectorGrant(repository, { get: () => null }, 'eng', at.getTime())
  ).not.toBeNull()
  approvals.execute(
    'studio_request_approval',
    {
      category: 'claude_ai_connectors',
      title: 'Release',
      detail: 'Finished',
      claudeAiConnectors: { action: 'release' }
    },
    { agentId: 'eng', roomId: 'dev-room' }
  )
  expect(
    activeClaudeAiConnectorGrant(repository, { get: () => null }, 'eng', at.getTime())
  ).toBeNull()
})
it('keeps the original request payload frozen across idempotent retries', () => {
  const { approvals } = fixture()
  const input = {
    category: 'claude_ai_connectors',
    title: 'Needed',
    detail: 'reason',
    claudeAiConnectors: { ticketId: 'one' }
  }
  approvals.request('eng', 'dev-room', input, 'same-key')
  expect(() =>
    approvals.request(
      'eng',
      'dev-room',
      { ...input, claudeAiConnectors: { ticketId: 'two' } },
      'same-key'
    )
  ).toThrow('studio_permission_action_conflict')
})
