import { expect, it, vi } from 'vitest'
import {
  STUDIO_EXTERNAL_TASK_SOURCE_METHODS,
  requireExternalTaskRuntimeOwner
} from './studio-external-task-sources'
const read = STUDIO_EXTERNAL_TASK_SOURCE_METHODS[0]
const input = {
  context: {
    kind: 'task-source' as const,
    provider: 'linear' as const,
    projectId: 'account-backed-task-source',
    hostId: 'local' as const,
    providerIdentity: { provider: 'linear' as const, workspaceId: 'workspace' }
  },
  item: { kind: 'issue' as const, id: 'issue' }
}
it('requires the actual paired runtime lane; a mobile or absent host owner cannot read provider credentials', () => {
  expect(() => requireExternalTaskRuntimeOwner({ clientKind: 'mobile' })).toThrow(
    'studio_external_task_runtime_owner_required'
  )
  expect(() => requireExternalTaskRuntimeOwner({ clientKind: 'runtime' })).toThrow(
    'studio_external_task_runtime_owner_required'
  )
})
it('passes validated input only to the installed host owner', async () => {
  const owner = vi.fn(async () => ({
    source: {
      kind: 'external_issue' as const,
      context: input.context,
      item: input.item,
      providerItemId: 'issue',
      url: 'https://linear.example/issue'
    },
    title: 'Actual',
    body: '',
    state: 'Todo',
    revision: 'r1',
    labels: [],
    comments: []
  }))
  const context = {
    clientKind: 'runtime' as const,
    externalTaskSources: { read: owner, mutate: vi.fn(async () => undefined) }
  }
  const parsed = read.params.parse(input)
  await expect(requireExternalTaskRuntimeOwner(context).read(parsed)).resolves.toHaveProperty(
    'title',
    'Actual'
  )
  expect(owner).toHaveBeenCalledWith(parsed)
})
