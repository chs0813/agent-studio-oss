import { describe, expect, it, vi } from 'vitest'
import { OrcaRuntimeService } from '../../orca-runtime'
import { RpcDispatcher } from '../dispatcher'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'

const directory: ManagedAgentDirectorySnapshot = {
  schemaVersion: 1,
  revision: 13,
  roles: [{ id: 'ops', name: 'Ops', responsibilities: 'Operations' }],
  profiles: [],
  projects: []
}
const role = { name: '  Custom role  ', responsibilities: 'Custom work', expectedRevision: 12 }
const profile = {
  agentId: 'agent-ops',
  expectedRevision: 0,
  assignments: [{ projectId: null, roleIds: ['ops'], responsibilities: 'Custom work' }]
}
const request = {
  id: 'write-org',
  authToken: 'fixture-only',
  method: 'studio.organization.saveRole',
  params: role
}

function setup() {
  const writer = {
    getDirectory: vi.fn(() => directory),
    saveRole: vi.fn(() => directory),
    saveProfile: vi.fn(() => directory),
    saveStructure: vi.fn(() => directory),
    saveOrganization: vi.fn(() => directory)
  }
  const getStudioOrganizationDirectoryOwner = vi.fn(() => writer)
  const options = { runtime: new OrcaRuntimeService(null), getStudioOrganizationDirectoryOwner }
  return { writer, getStudioOrganizationDirectoryOwner, dispatcher: new RpcDispatcher(options) }
}

describe('Studio organization writes use the host directory owner', () => {
  it('passes validated role and profile writes to the same owner on unary and streaming routes', async () => {
    const { writer, dispatcher } = setup()
    expect(await dispatcher.dispatch(request)).toMatchObject({
      ok: true,
      result: { ok: true, directory }
    })
    expect(writer.saveRole).toHaveBeenCalledExactlyOnceWith({ ...role, name: 'Custom role' })
    const replies: unknown[] = []
    await dispatcher.dispatchStreaming(
      { ...request, method: 'studio.organization.saveProfile', params: profile },
      (reply) => {
        replies.push(JSON.parse(reply))
      },
      { clientKind: 'runtime' }
    )
    expect(replies).toContainEqual(
      expect.objectContaining({ ok: true, result: { ok: true, directory } })
    )
    expect(writer.saveProfile).toHaveBeenCalledExactlyOnceWith(profile)
  })

  it('rejects malformed and caller-supplied owner fields before invoking the writer', async () => {
    const { writer, dispatcher } = setup()
    for (const params of [
      { ...role, owner: 'other' },
      { ...role, expectedRevision: -1 },
      { ...role, name: '' }
    ]) {
      expect(await dispatcher.dispatch({ ...request, params })).toMatchObject({
        ok: false,
        error: { code: 'invalid_argument' }
      })
    }
    expect(writer.saveRole).not.toHaveBeenCalled()
  })

  it('keeps mobile refusal and missing owner behavior without creating a fallback store', async () => {
    const { getStudioOrganizationDirectoryOwner, dispatcher } = setup()
    expect(await dispatcher.dispatch(request, { clientKind: 'mobile' })).toMatchObject({
      ok: true,
      result: { ok: false, reason: 'runtime_scope_required' }
    })
    expect(getStudioOrganizationDirectoryOwner).not.toHaveBeenCalled()
    const missing = new RpcDispatcher({ runtime: new OrcaRuntimeService(null) })
    expect(await missing.dispatch(request)).toMatchObject({
      ok: true,
      result: { ok: false, reason: 'studio_owner_unavailable' }
    })
  })

  it('preserves the original owner conflict and does not retry a mutation', async () => {
    const { writer, dispatcher } = setup()
    writer.saveRole.mockImplementation(() => {
      throw new Error('managed_agent_directory_revision_conflict')
    })
    const response = await dispatcher.dispatch(request)
    expect(response).toMatchObject({
      ok: false,
      error: { message: 'managed_agent_directory_revision_conflict' }
    })
    expect(writer.saveRole).toHaveBeenCalledTimes(1)
  })

  it('returns the original directory including profile revisions needed for CLI-only writes', async () => {
    const { writer, dispatcher } = setup()
    const fullDirectory: ManagedAgentDirectorySnapshot = {
      ...directory,
      profiles: [{ agentId: profile.agentId, revision: 4, assignments: profile.assignments }],
      structurePositions: [{ kind: 'role', id: 'ops', x: 20, y: 30 }],
      organizationViews: [{ projectId: null, positions: [], relations: [] }]
    }
    writer.getDirectory.mockReturnValue(fullDirectory)
    expect(
      await dispatcher.dispatch({ ...request, method: 'studio.organization.directory', params: {} })
    ).toMatchObject({
      ok: true,
      result: { ok: true, directory: fullDirectory }
    })
    expect(writer.getDirectory).toHaveBeenCalledTimes(1)
    expect(writer.saveRole).not.toHaveBeenCalled()
    expect(writer.saveProfile).not.toHaveBeenCalled()
  })

  it('routes structure and relationship changes through the original host writers', async () => {
    const { writer, dispatcher } = setup()
    const structure = {
      expectedRevision: 13,
      organizationUnits: [],
      roles: directory.roles,
      structurePositions: [],
      appointments: []
    }
    expect(
      await dispatcher.dispatch({
        ...request,
        method: 'studio.organization.saveStructure',
        params: structure
      })
    ).toMatchObject({ ok: true, result: { ok: true, directory } })
    expect(writer.saveStructure).toHaveBeenCalledExactlyOnceWith(structure)
    const organization = {
      expectedRevision: 13,
      projectId: null,
      positions: [],
      relations: [
        {
          id: 'edge',
          kind: 'reports-to',
          sourceAgentId: 'agent-ops',
          targetAgentId: 'agent-manager',
          active: true
        }
      ]
    }
    const replies: unknown[] = []
    await dispatcher.dispatchStreaming(
      { ...request, method: 'studio.organization.saveOrganization', params: organization },
      (reply) => {
        replies.push(JSON.parse(reply))
      },
      { clientKind: 'runtime' }
    )
    expect(replies).toContainEqual(
      expect.objectContaining({ ok: true, result: { ok: true, directory } })
    )
    expect(writer.saveOrganization).toHaveBeenCalledExactlyOnceWith(organization)
  })

  it('rejects mobile, missing owner and invalid original structure input for the new endpoints', async () => {
    const { writer, getStudioOrganizationDirectoryOwner, dispatcher } = setup()
    const calls = [
      { method: 'studio.organization.directory', params: {} },
      {
        method: 'studio.organization.saveStructure',
        params: {
          expectedRevision: 13,
          organizationUnits: [],
          roles: [],
          structurePositions: [],
          appointments: []
        }
      },
      {
        method: 'studio.organization.saveOrganization',
        params: { expectedRevision: 13, projectId: null, positions: [], relations: [] }
      }
    ]
    const missing = new RpcDispatcher({ runtime: new OrcaRuntimeService(null) })
    for (const call of calls) {
      expect(
        await dispatcher.dispatch({ ...request, ...call }, { clientKind: 'mobile' })
      ).toMatchObject({ ok: true, result: { ok: false, reason: 'runtime_scope_required' } })
      expect(await missing.dispatch({ ...request, ...call })).toMatchObject({
        ok: true,
        result: { ok: false, reason: 'studio_owner_unavailable' }
      })
    }
    expect(getStudioOrganizationDirectoryOwner).not.toHaveBeenCalled()
    expect(
      await dispatcher.dispatch({
        ...request,
        ...calls[1],
        params: { ...calls[1].params, owner: 'caller-selected' }
      })
    ).toMatchObject({ ok: false, error: { code: 'invalid_argument' } })
    expect(writer.saveStructure).not.toHaveBeenCalled()
  })
})
