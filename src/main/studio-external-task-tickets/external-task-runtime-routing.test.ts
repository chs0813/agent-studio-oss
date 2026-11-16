import { expect, it, vi, beforeEach } from 'vitest'
import { externalTaskRuntimeRouting } from './external-task-runtime-routing'
import { STUDIO_EXTERNAL_TASK_RUNTIME_CAPABILITY } from '../../shared/studio-external-task-runtime'
import { resolveEnvironment } from '../../shared/runtime-environment-store'
import { callRuntimeEnvironment } from '../ipc/runtime-environment-transport-routing'
vi.mock('../../shared/runtime-environment-store', () => ({
  resolveEnvironment: vi.fn(() => ({ id: 'remote', pairingRevision: 4, createdAt: 1 }))
}))
vi.mock('../ipc/runtime-environment-transport-routing', () => ({ callRuntimeEnvironment: vi.fn() }))
const context = {
  kind: 'task-source' as const,
  provider: 'linear' as const,
  projectId: 'account-backed-task-source',
  hostId: 'runtime:remote' as const,
  providerIdentity: { provider: 'linear' as const, workspaceId: 'workspace' }
}
const item = { kind: 'issue' as const, id: 'immutable' }
beforeEach(() => vi.clearAllMocks())
it('refuses old remote capability and a re-paired owner before a provider operation', async () => {
  vi.mocked(callRuntimeEnvironment).mockResolvedValue({
    id: 'status',
    ok: true,
    result: { capabilities: [] },
    _meta: { runtimeId: 'runtime' }
  })
  const route = externalTaskRuntimeRouting('/fixture')
  await expect(route.read({ context, item })).rejects.toThrow(
    'studio_external_task_remote_update_required'
  )
  expect(callRuntimeEnvironment).toHaveBeenCalledTimes(1)
  await expect(route.read({ context, item, executionOwnerRevision: 3 })).rejects.toThrow(
    'studio_external_task_runtime_pairing_changed'
  )
  expect(callRuntimeEnvironment).toHaveBeenCalledTimes(1)
})
it('pins original pairing revision, executes only on that host, and restores source provenance', async () => {
  vi.mocked(callRuntimeEnvironment)
    .mockResolvedValueOnce({
      id: 'status',
      ok: true,
      result: { capabilities: [STUDIO_EXTERNAL_TASK_RUNTIME_CAPABILITY] },
      _meta: { runtimeId: 'runtime' }
    })
    .mockResolvedValueOnce({
      id: 'read',
      ok: true,
      result: {
        source: {
          kind: 'external_issue',
          context: { ...context, hostId: 'local' },
          item,
          providerItemId: 'immutable',
          url: 'https://linear.example/issue'
        },
        title: 'Actual',
        body: 'Actual',
        state: 'Todo',
        revision: 'r1',
        labels: [],
        comments: []
      },
      _meta: { runtimeId: 'runtime' }
    })
  const value = await externalTaskRuntimeRouting('/fixture').read({ context, item })
  expect(value.source.context).toEqual(context)
  expect(value.source.executionOwnerRevision).toBe(4)
  expect(callRuntimeEnvironment).toHaveBeenLastCalledWith(
    '/fixture',
    'remote',
    'studio.externalTask.read',
    { context: { ...context, hostId: 'local', projectHostSetupId: null }, item },
    30000,
    4
  )
  expect(resolveEnvironment).toHaveBeenCalledWith('/fixture', 'remote')
})
