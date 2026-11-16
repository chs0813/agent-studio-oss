import { describe, expect, it, vi } from 'vitest'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { mentionQuestion, roomToolFixture } from './room-v2-agent-tool.fixture'

const snapshot: StudioOrganizationSnapshot = {
  schemaVersion: 1,
  directoryRevision: 8,
  organizationUnits: [],
  roles: [{ id: 'developer', name: 'Developer', responsibilities: 'Develop', primaryAgentId: 'b' }],
  agents: ['a', 'b', 'private-agent'].map((agentId) => ({
    agentId,
    displayName: agentId,
    system: 'codex',
    workspaceId: 'workspace',
    assignments: [{ projectId: null, roleIds: ['developer'] }]
  }))
}

describe('authenticated Room organization tools', () => {
  it('keeps the host approval policy out of model-facing organization reads', async () => {
    const f = await roomToolFixture(undefined, undefined, undefined, () => ({
      ...snapshot,
      roles: snapshot.roles.map((role) => ({
        ...role,
        permissionSchemaVersion: 1 as const,
        permissions: { studio_assign_ticket: 'deny' as const }
      })),
      approvalPolicy: {
        schemaVersion: 1,
        global: { spend: { mode: 'operator' } },
        byRole: { developer: { spend: { mode: 'forbidden' } } }
      }
    }))
    const read = await f.peer.call(f.session('a'), 'studio_get_organization', {})
    expect(read.success).toBe(true)
    expect(JSON.parse(read.contentItems[0].text)).not.toHaveProperty('approvalPolicy')
    expect(JSON.parse(read.contentItems[0].text).roles[0]).not.toHaveProperty('permissions')
    expect(JSON.parse(read.contentItems[0].text).directoryRevision).toBe(8)
  })
  it('does not expose an out-of-scope primary identity through role metadata', async () => {
    const privatePrimary = {
      ...snapshot,
      roles: [{ ...snapshot.roles[0], primaryAgentId: 'private-agent' }]
    }
    const f = await roomToolFixture(undefined, undefined, undefined, () => privatePrimary)
    const read = await f.peer.call(f.session('a'), 'studio_get_organization', {})
    expect(read.success).toBe(true)
    expect(read.contentItems[0].text).not.toContain('private-agent')
    expect(JSON.parse(read.contentItems[0].text).roles[0]).toMatchObject({
      primaryUnavailable: true
    })
    const resolution = await f.peer.call(f.session('a'), 'studio_resolve_role', {
      roleId: 'developer'
    })
    expect(JSON.parse(resolution.contentItems[0].text)).toMatchObject({
      reason: 'role_primary_unavailable'
    })
  })
  it('reads active Room members, resolves a role and asks the resolved member by @name', async () => {
    const f = await roomToolFixture(undefined, undefined, undefined, () => snapshot)
    const a = f.session('a')
    const read = await f.peer.call(a, 'studio_get_organization', {})
    expect(read.success).toBe(true)
    expect(
      JSON.parse(read.contentItems[0].text).agents.map(
        (agent: { agentId: string }) => agent.agentId
      )
    ).toEqual(['a', 'b'])
    const resolve = await f.peer.call(a, 'studio_resolve_role', { roleId: 'developer' })
    expect(resolve.success).toBe(true)
    expect(JSON.parse(resolve.contentItems[0].text)).toEqual({
      ok: true,
      roleId: 'developer',
      agentId: 'b',
      directoryRevision: 8
    })
    expect(f.runtime.repository.countAgentRequests('room-a', 'grant-a')).toBe(0)
    f.peer.complete(a, mentionQuestion)
    await vi.waitFor(() =>
      expect(f.runtime.repository.countAgentRequests('room-a', 'grant-a')).toBe(1)
    )
  })

  it('rejects sender injection and revoked membership without granting authority from hierarchy', async () => {
    const f = await roomToolFixture(undefined, undefined, undefined, () => snapshot)
    const a = f.session('a')
    expect(
      (await f.peer.call(a, 'studio_resolve_role', { roleId: 'developer', agentId: 'b' })).success
    ).toBe(false)
    const member = f.runtime.repository
      .listMembers('room-a')
      .find((entry) => entry.agentId === 'b')!
    f.runtime.repository.putMember({ ...member, status: 'left' })
    const resolve = await f.peer.call(a, 'studio_resolve_role', { roleId: 'developer' })
    expect(JSON.parse(resolve.contentItems[0].text)).toMatchObject({
      ok: false,
      reason: 'role_primary_unavailable'
    })
    const caller = f.runtime.repository
      .listMembers('room-a')
      .find((entry) => entry.agentId === 'a')!
    f.runtime.repository.putMember({ ...caller, status: 'left' })
    expect((await f.peer.call(a, 'studio_get_organization', {})).success).toBe(false)
  })
})
