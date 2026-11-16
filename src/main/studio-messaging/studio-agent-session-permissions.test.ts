import { afterEach, expect, it, vi } from 'vitest'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioAgentSessionTools } from './studio-agent-session-tools'
import { StudioAgentMessaging } from './studio-agent-messaging'
import { StudioApprovalQueue } from './studio-approval-queue'
import { refreshNativeToolSet } from '../native-session/studio-session-tool-binding'

const repositories: RoomV2Repository[] = []
afterEach(() => repositories.splice(0).forEach((repository) => repository.close()))
const binding: NativeSessionBinding = {
  agent: 'codex',
  managedAgentId: 'a',
  sessionId: 'private',
  cwd: '/repo'
}
function fixture() {
  const repository = new RoomV2Repository(':memory:')
  repositories.push(repository)
  const snapshot: StudioOrganizationSnapshot = {
    schemaVersion: 1,
    directoryRevision: 8,
    organizationUnits: [
      {
        id: 'dev',
        kind: 'department',
        name: 'Dev',
        parentId: null,
        roomId: 'target',
        projectId: 'p1'
      }
    ],
    roles: [
      {
        id: 'post',
        name: 'Post',
        responsibilities: '',
        permissionSchemaVersion: 1,
        permissions: { studio_send_message: 'allow' }
      }
    ],
    agents: [
      {
        agentId: 'a',
        displayName: 'A',
        system: 'codex',
        workspaceId: 'w',
        assignments: [{ projectId: 'p1', roleIds: ['post'] }]
      }
    ]
  }
  const organization = vi.fn(() => snapshot)
  const messaging = new StudioAgentMessaging({
    repository,
    organization,
    route: vi.fn(),
    rooms: () => {
      throw new Error('room write was not authorized')
    },
    grants: { issueGrant: vi.fn(), listGrants: () => [] }
  })
  const execute = vi
    .spyOn(messaging, 'execute')
    .mockRejectedValue(new Error('original_owner_denied'))
  const approvals = new StudioApprovalQueue({
    repository,
    describeAgent: (id) => id,
    deliver: async () => {}
  })
  const owner = new StudioAgentSessionTools({
    repository,
    organization,
    tickets: () => null,
    messaging,
    approvals,
    projectForBinding: () => 'p1'
  })
  return { owner, snapshot, execute, organization }
}
const request = {
  binding,
  turnId: 'turn',
  callId: 'call',
  tool: 'studio_send_message',
  arguments: { roomId: 'target', text: 'hello' },
  isCurrent: () => true
}

it('enforces hidden permissions in main, preserves an admitted turn and never bypasses the original owner', async () => {
  const f = fixture()
  const original = f.owner.resolve(binding)
  expect(await original?.execute(request)).toEqual({
    success: false,
    text: 'original_owner_denied'
  })
  const post = f.snapshot.roles[0]
  if (!post) {
    throw new Error('fixture role missing')
  }
  post.permissions = { studio_send_message: 'deny' }
  f.snapshot.directoryRevision += 1
  expect(await original?.execute(request)).toEqual({
    success: false,
    text: 'original_owner_denied'
  })
  const next = refreshNativeToolSet(original, binding)
  expect(next?.definitions.some((entry) => entry.name === request.tool)).toBe(false)
  expect(await next?.execute({ ...request, turnId: 'next' })).toMatchObject({
    success: false,
    text: expect.stringContaining('permission_denied')
  })
  expect(f.execute).toHaveBeenCalledTimes(2)
})

it('does not invalidate native tool namespaces for unrelated directory receipts or key order', () => {
  const f = fixture()
  const first = f.owner.resolve(binding)
  f.snapshot.directoryRevision += 1
  expect(f.owner.resolve(binding)).toBe(first)
  const post = f.snapshot.roles[0]
  if (!post) {
    throw new Error('fixture role missing')
  }
  post.permissions = { studio_send_message: 'allow', studio_list_rooms: 'deny' }
  const changed = f.owner.resolve(binding)
  expect(changed?.namespaceKey).not.toBe(first?.namespaceKey)
  post.permissions = { studio_list_rooms: 'deny', studio_send_message: 'allow' }
  f.snapshot.directoryRevision += 1
  expect(f.owner.resolve(binding)).toBe(changed)
})

it('keeps disablement and current-turn checks live even for an admitted policy snapshot', async () => {
  const f = fixture()
  const tools = f.owner.resolve(binding)
  expect(await tools?.execute({ ...request, isCurrent: () => false })).toMatchObject({
    success: false
  })
  const agent = f.snapshot.agents[0]
  if (agent) {
    agent.disabled = true
  }
  expect(await tools?.execute(request)).toMatchObject({ success: false })
  expect(f.execute).not.toHaveBeenCalled()
})

it('revokes admitted tool sets on close without reading a closed persistence owner', async () => {
  const f = fixture()
  const tools = f.owner.resolve(binding)
  f.owner.close()
  f.organization.mockImplementation(() => {
    throw new Error('closed source')
  })
  expect(f.owner.resolve(binding)).toBeUndefined()
  expect(await tools?.execute(request)).toMatchObject({ success: false })
  expect(f.execute).not.toHaveBeenCalled()
})
