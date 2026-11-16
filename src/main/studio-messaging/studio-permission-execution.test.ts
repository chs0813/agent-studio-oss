import { expect, it, vi } from 'vitest'
import { executeStudioPermission } from './studio-permission-execution'
import type { StudioRolePermissions } from '../../shared/studio-role-permissions'
import { captureStudioPermissions } from './studio-tool-permissions'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'

function fixture(permissions: StudioRolePermissions, tool: string, args: unknown) {
  const live: StudioOrganizationSnapshot = {
    schemaVersion: 1,
    directoryRevision: 1,
    organizationUnits: [],
    roles: [
      { id: 'post', name: 'Post', responsibilities: '', permissions, permissionSchemaVersion: 1 }
    ],
    agents: [
      {
        agentId: 'a',
        system: 'codex',
        displayName: 'A',
        workspaceId: 'w',
        assignments: [{ projectId: null, roleIds: ['post'] }]
      }
    ]
  }
  const snapshot = captureStudioPermissions(live, 'a')
  const invoke = vi.fn(async () => ({ success: true, text: 'original owner' }))
  return {
    invoke,
    live,
    input: {
      agentId: 'a',
      snapshot,
      organization: () => live,
      request: {
        binding: { agent: 'codex' as const, sessionId: 'session', managedAgentId: 'a' },
        turnId: 'turn',
        callId: 'call',
        tool,
        arguments: args,
        isCurrent: () => true
      },
      projectForArguments: () => null,
      homeRoomId: () => null,
      approvals: null,
      invoke
    }
  }
}

it('enforces invite permission at execution even when the create-room tool is allowed', async () => {
  const f = fixture({ studio_create_room: 'allow', 'room.invite': 'deny' }, 'studio_create_room', {
    title: 'Team',
    members: ['b']
  })
  expect(await executeStudioPermission(f.input)).toMatchObject({ success: false })
  expect(f.invoke).not.toHaveBeenCalled()
})

it('allows ordinary messages but checks @everyone independently of the message tool permission', async () => {
  const f = fixture(
    { studio_send_message: 'allow', 'room.mention_all': 'deny' },
    'studio_send_message',
    { roomId: 'room', text: '@Beta hello' }
  )
  expect(await executeStudioPermission(f.input)).toMatchObject({ success: true })
  expect(
    await executeStudioPermission({
      ...f.input,
      request: { ...f.input.request, arguments: { roomId: 'room', text: '@所有人 hello' } }
    })
  ).toMatchObject({ success: false })
  expect(f.invoke).toHaveBeenCalledOnce()
})

it('does not execute when invitation approval is required but no original approval owner is available', async () => {
  const f = fixture(
    { studio_create_room: 'allow', 'room.invite': 'approval' },
    'studio_create_room',
    { title: 'Team', members: ['b'] }
  )
  expect(await executeStudioPermission(f.input)).toMatchObject({
    success: false,
    text: 'studio_permission_approval_unavailable'
  })
  expect(f.invoke).not.toHaveBeenCalled()
})

it('audits a denial through WP6 without storing native session IDs or model arguments', async () => {
  const f = fixture({ 'room.invite': 'deny' }, 'studio_create_room', {
    title: 'private content',
    members: ['b']
  })
  const append = vi.fn<StudioRuntimeEventStore['append']>(() => null)
  expect(await executeStudioPermission({ ...f.input, events: { append } })).toMatchObject({
    success: false
  })
  expect(append).toHaveBeenCalledWith(
    expect.objectContaining({
      state: 'permission_denied',
      permissionCheck: {
        policyRevision: 1,
        projectId: null,
        permissionIds: ['studio_create_room', 'room.invite'],
        result: 'deny'
      }
    })
  )
  expect(JSON.stringify(append.mock.calls)).not.toContain('private content')
  expect(append.mock.calls[0][0]).not.toHaveProperty('sessionId')
  expect(f.invoke).not.toHaveBeenCalled()
})

it('applies role-policy edits to the next turn while preserving the admitted frozen turn', async () => {
  const f = fixture({ studio_create_room: 'allow' }, 'studio_create_room', { title: 'Team' })
  f.live.directoryRevision = 2
  f.live.roles[0].permissions = { studio_create_room: 'deny' }
  const admitted = vi.fn<Parameters<typeof executeStudioPermission>[0]['invoke']>(
    async (_args, entitlement) => {
      expect(entitlement?.isCurrent()).toBe(true)
      return { success: true, text: 'original frozen turn' }
    }
  )
  expect(await executeStudioPermission({ ...f.input, invoke: admitted })).toMatchObject({
    success: true
  })
  expect(admitted).toHaveBeenCalledOnce()
  const next = await executeStudioPermission({
    ...f.input,
    snapshot: captureStudioPermissions(f.live, 'a')
  })
  expect(next).toMatchObject({ success: false })
  expect(f.invoke).not.toHaveBeenCalled()
})

it('revokes the admitted call authority when its actual role appointment is removed', async () => {
  const f = fixture({ studio_create_room: 'allow' }, 'studio_create_room', {
    title: 'Team',
    members: ['b']
  })
  await executeStudioPermission({
    ...f.input,
    invoke: async (_args, entitlement) => {
      expect(entitlement?.source).toBe('role')
      expect(entitlement?.isCurrent()).toBe(true)
      f.live.agents[0].assignments = []
      expect(entitlement?.isCurrent()).toBe(false)
      return { success: false, text: 'original owner rejects revoked authority' }
    }
  })
  expect(f.invoke).not.toHaveBeenCalled()
})
