import { expect, it, vi } from 'vitest'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { wakeRequest } from './room-v2-native-delivery-records'
import { roomToolFixture } from './room-v2-agent-tool.fixture'
import { RoomV2ProductService } from './room-v2-product-service'
import { studioApprovalsFor } from '../studio-messaging/studio-approval-runtime'
import {
  decideMentionGrantRequest,
  mentionRouterFor,
  mentionPermissionAttentionId,
  mentionGrantAttentionId
} from './room-v2-mention-grant-requests'

it('freezes Room permissions in the original active delivery and refreshes them only for the next turn', async () => {
  const organization: StudioOrganizationSnapshot = {
    schemaVersion: 1,
    directoryRevision: 1,
    organizationUnits: [
      {
        id: 'dev',
        name: 'Dev',
        kind: 'department',
        parentId: null,
        projectId: 'p',
        roomId: 'room-a'
      }
    ],
    roles: [
      {
        id: 'post',
        name: 'Post',
        responsibilities: '',
        permissionSchemaVersion: 1,
        permissions: { room_get_context: 'allow' }
      },
      {
        id: 'other',
        name: 'Other project',
        responsibilities: '',
        permissionSchemaVersion: 1,
        permissions: { room_get_context: 'deny' }
      }
    ],
    agents: ['a', 'b'].map((id) => ({
      agentId: id,
      displayName: id,
      system: 'codex',
      workspaceId: 'w',
      assignments: [
        { projectId: 'p', roleIds: ['post'] },
        { projectId: 'p2', roleIds: ['other'] }
      ]
    }))
  }
  const f = await roomToolFixture(undefined, undefined, undefined, () => organization)
  const originalSession = f.session('a')
  organization.roles[0].permissions = { room_get_context: 'approval' }
  organization.directoryRevision += 1
  expect((await f.peer.call(originalSession, 'room_get_context', {})).success).toBe(true)
  f.peer.complete(originalSession)
  const initial = f.runtime.repository.getEventById('room-a', 'initial')
  if (!initial) {
    throw new Error('initial event fixture missing')
  }
  const first = wakeRequest(initial)
  await vi.waitFor(() => expect(f.kernel.getWakeReceipt(first.wakeId)?.state).toBe('completed'))
  await f.runtime.deliver(f.operatorEvent('next'))
  expect(f.session('a')).toBe(originalSession)
  const pending = f.peer.call(originalSession, 'room_get_context', {})
  const approvals = studioApprovalsFor(f.runtime.repository)
  await vi.waitFor(() => expect(approvals.list()).toHaveLength(1))
  const entry = approvals.list()[0]
  if (!entry) {
    throw new Error('approval fixture missing')
  }
  approvals.decide({ roomId: 'room-a', attentionId: entry.attentionId, decision: 'approve' })
  expect((await pending).success).toBe(true)
  f.peer.complete(originalSession)
})

it('applies the original permission policy even when a Room has no ticket subsystem', async () => {
  const organization = mentionOrganization('approval')
  organization.roles[0].permissions = { room_get_context: 'approval' }
  organization.approvalPolicy = {
    schemaVersion: 1,
    global: { permission: { mode: 'forbidden' } },
    byRole: {}
  }
  const f = await roomToolFixture(undefined, undefined, undefined, () => organization)
  const result = await f.peer.call(f.session('a'), 'room_get_context', {})
  expect(result.success).toBe(false)
  const item = f.runtime.repository
    .listAttentionItems('room-a')
    .find((entry) => entry.id.startsWith('studio-approval-'))
  if (!item) {
    throw new Error('approval fixture missing')
  }
  expect(studioApprovalsFor(f.runtime.repository).decision('room-a', item.id)).toBe('decline')
  f.peer.complete(f.session('a'))
})

function mentionOrganization(mode: 'deny' | 'approval'): StudioOrganizationSnapshot {
  return {
    schemaVersion: 1,
    directoryRevision: 1,
    organizationUnits: [],
    roles: [
      {
        id: 'post',
        name: 'Post',
        responsibilities: '',
        permissionSchemaVersion: 1,
        permissions: { 'room.mention_all': mode }
      }
    ],
    agents: ['a', 'b'].map((id) => ({
      agentId: id,
      displayName: id,
      system: 'codex',
      workspaceId: 'w',
      assignments: [{ projectId: null, roleIds: ['post'] }]
    }))
  }
}
const turnStarts = (f: Awaited<ReturnType<typeof roomToolFixture>>) =>
  f.peer.writes.filter((frame) => frame.method === 'turn/start')

it('enforces the frozen deny receipt on plain text @everyone without waking another member', async () => {
  const organization = mentionOrganization('deny')
  const f = await roomToolFixture(undefined, undefined, undefined, () => organization)
  new RoomV2ProductService(f.runtime.repository, { listAgents: () => [] }).updateRoom({
    roomId: 'room-a',
    allowAgentMentionAll: true,
    idempotencyKey: 'allow-all'
  })
  organization.roles[0].permissions = { 'room.mention_all': 'allow' }
  f.peer.complete(f.session('a'), '@所有人 please answer')
  await vi.waitFor(() =>
    expect(f.runtime.repository.listAttentionItems('room-a')).toEqual(
      expect.arrayContaining([expect.objectContaining({ category: 'human_required' })])
    )
  )
  const reply = f.runtime.repository
    .listEvents('room-a')
    .events.find((event) => event.body === '@所有人 please answer')
  expect(reply?.permissionReceipt?.mentionAll).toBe('deny')
  expect(turnStarts(f)).toHaveLength(1)
})

it.each([false, true])(
  'approves only the stored @everyone message and preserves live grant revocation=%s',
  async (revoke) => {
    const organization = mentionOrganization('approval')
    const f = await roomToolFixture(undefined, undefined, undefined, () => organization)
    new RoomV2ProductService(f.runtime.repository, { listAgents: () => [] }).updateRoom({
      roomId: 'room-a',
      allowAgentMentionAll: true,
      idempotencyKey: 'allow-all'
    })
    f.peer.complete(f.session('a'), '@所有人 please answer')
    await vi.waitFor(() =>
      expect(f.runtime.repository.listAttentionItems('room-a')).toHaveLength(1)
    )
    const reply = f.runtime.repository
      .listEvents('room-a')
      .events.find((event) => event.body === '@所有人 please answer')
    if (!reply) {
      throw new Error('reply fixture missing')
    }
    const attentionId = mentionPermissionAttentionId(reply.id)
    expect(f.runtime.repository.listAttentionItems('room-a')[0].id).toBe(attentionId)
    expect(turnStarts(f)).toHaveLength(1)
    if (revoke) {
      const grant = f.kernel.getGrant('grant-a')
      if (!grant) {
        throw new Error('grant fixture missing')
      }
      f.kernel.putGrant({ ...grant, status: 'revoked' })
    }
    const route = mentionRouterFor(f.runtime.repository)
    if (!route) {
      throw new Error('route fixture missing')
    }
    const issueGrant = vi.fn((input) => f.runtime.issueOperatorGrant(input))
    const deps = { repository: f.runtime.repository, issueGrant, route, now: () => new Date() }
    const input = { roomId: 'room-a', attentionId, decision: 'approve' }
    expect(decideMentionGrantRequest(deps, input)).toBe('applied')
    expect(issueGrant).not.toHaveBeenCalled()
    if (revoke) {
      expect(f.runtime.repository.listAttentionItems('room-a')).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: mentionGrantAttentionId(reply.id), status: 'open' })
        ])
      )
      expect(turnStarts(f)).toHaveLength(1)
    } else {
      await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(2))
    }
    expect(decideMentionGrantRequest(deps, input)).toBe('already_handled')
    expect(turnStarts(f)).toHaveLength(revoke ? 1 : 2)
  }
)
