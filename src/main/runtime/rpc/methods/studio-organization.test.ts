import { describe, expect, it, vi } from 'vitest'
import { OrcaRuntimeService } from '../../orca-runtime'
import { RpcDispatcher } from '../dispatcher'
import type { StudioOrganizationSnapshot } from '../../../../shared/studio-organization-read'

const snapshot: StudioOrganizationSnapshot = {
  schemaVersion: 1,
  directoryRevision: 12,
  organizationUnits: [],
  roles: [{ id: 'ops', name: 'Ops', responsibilities: 'Operations' }],
  agents: [
    {
      agentId: 'agent-ops',
      displayName: 'Ops',
      system: 'hermes',
      workspaceId: 'ws',
      assignments: [{ projectId: null, roleIds: ['ops'] }]
    }
  ]
}
const request = {
  id: 'read-org',
  authToken: 'fixture-only',
  method: 'studio.organization.read',
  params: {}
}

describe('Studio organization RPC owner boundary', () => {
  it('reads the host owner over unary and WebSocket dispatch without a second store', async () => {
    const reader = vi.fn(() => snapshot)
    const dispatcher = new RpcDispatcher({
      runtime: new OrcaRuntimeService(null),
      readStudioOrganization: reader
    })
    expect(await dispatcher.dispatch(request)).toMatchObject({
      ok: true,
      result: { ok: true, organization: snapshot }
    })
    const replies: unknown[] = []
    await dispatcher.dispatchStreaming(
      { ...request, method: 'studio.organization.resolveRole', params: { roleId: 'ops' } },
      (reply) => {
        replies.push(JSON.parse(reply))
      },
      { clientKind: 'runtime' }
    )
    expect(replies).toContainEqual(
      expect.objectContaining({
        ok: true,
        result: { ok: true, roleId: 'ops', agentId: 'agent-ops', directoryRevision: 12 }
      })
    )
    expect(reader).toHaveBeenCalledTimes(2)
  })

  it('rejects mobile and caller-supplied owner or identity before reading', async () => {
    const reader = vi.fn(() => snapshot)
    const dispatcher = new RpcDispatcher({
      runtime: new OrcaRuntimeService(null),
      readStudioOrganization: reader
    })
    expect(await dispatcher.dispatch(request, { clientKind: 'mobile' })).toMatchObject({
      ok: true,
      result: { ok: false, reason: 'runtime_scope_required' }
    })
    expect(await dispatcher.dispatch({ ...request, params: { agentId: 'other' } })).toMatchObject({
      ok: false
    })
    expect(reader).not.toHaveBeenCalled()
  })

  it('reports unavailable owners and unresolved roles explicitly', async () => {
    const missing = new RpcDispatcher({ runtime: new OrcaRuntimeService(null) })
    expect(await missing.dispatch(request)).toMatchObject({
      ok: true,
      result: { ok: false, reason: 'studio_owner_unavailable' }
    })
    const dispatcher = new RpcDispatcher({
      runtime: new OrcaRuntimeService(null),
      readStudioOrganization: () => snapshot
    })
    expect(
      await dispatcher.dispatch({
        ...request,
        method: 'studio.organization.resolveRole',
        params: { roleId: 'absent' }
      })
    ).toMatchObject({
      ok: true,
      result: { ok: false, reason: 'role_not_found', directoryRevision: 12 }
    })
  })
})
