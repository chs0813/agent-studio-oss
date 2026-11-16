import { areTaskProviderIdentitiesEqual } from '../../shared/task-provider-identity'
import { z } from 'zod'
import type { StudioExternalTaskSourceSelector } from '../../shared/studio-external-task-ticket'
import type { StudioExternalWritebackAttempt } from '../../shared/studio-external-task-writeback'
import {
  StudioExternalTaskSnapshotSchema,
  STUDIO_EXTERNAL_TASK_RUNTIME_CAPABILITY
} from '../../shared/studio-external-task-runtime'
import { resolveEnvironment } from '../../shared/runtime-environment-store'
import { callRuntimeEnvironment } from '../ipc/runtime-environment-transport-routing'

const statusSchema = z.object({ capabilities: z.array(z.string()) })
const mutateSchema = z.object({ accepted: z.boolean() }).optional()
export function externalTaskRuntimeRouting(userDataPath: string) {
  async function target(hostId: string, expectedRevision?: number) {
    if (!hostId.startsWith('runtime:')) {
      throw new Error('studio_external_task_runtime_owner_required')
    }
    const selector = hostId.slice('runtime:'.length)
    const environment = resolveEnvironment(userDataPath, selector)
    const revision = environment.pairingRevision ?? environment.createdAt
    if (expectedRevision !== undefined && expectedRevision !== revision) {
      throw new Error('studio_external_task_runtime_pairing_changed')
    }
    const status = await callRuntimeEnvironment(
      userDataPath,
      selector,
      'status.get',
      null,
      10000,
      revision
    )
    if (
      !status.ok ||
      !statusSchema
        .parse(status.result)
        .capabilities.includes(STUDIO_EXTERNAL_TASK_RUNTIME_CAPABILITY)
    ) {
      throw new Error('studio_external_task_remote_update_required')
    }
    return { selector, revision }
  }
  return {
    read: async (source: StudioExternalTaskSourceSelector) => {
      const remote = await target(source.context.hostId, source.executionOwnerRevision)
      const context = { ...source.context, hostId: 'local' as const, projectHostSetupId: null }
      const response = await callRuntimeEnvironment(
        userDataPath,
        remote.selector,
        'studio.externalTask.read',
        {
          context,
          item: source.item,
          ...(source.providerItemId ? { providerItemId: source.providerItemId } : {}),
          ...(source.executionOwnerRevision !== undefined
            ? { executionOwnerRevision: source.executionOwnerRevision }
            : {})
        },
        30000,
        remote.revision
      )
      if (!response.ok) {
        throw new Error(`studio_external_task_remote_read_failed:${response.error.code}`)
      }
      const snapshot = StudioExternalTaskSnapshotSchema.parse(response.result)
      if (
        snapshot.source.context.hostId !== 'local' ||
        snapshot.source.context.provider !== source.context.provider ||
        snapshot.source.context.projectId !== source.context.projectId ||
        (snapshot.source.context.repoId ?? null) !== (source.context.repoId ?? null) ||
        !areTaskProviderIdentitiesEqual(
          snapshot.source.context.providerIdentity,
          source.context.providerIdentity
        ) ||
        snapshot.source.item.id !== source.item.id ||
        snapshot.source.item.kind !== source.item.kind
      ) {
        throw new Error('studio_external_task_remote_source_changed')
      }
      return {
        ...snapshot,
        source: {
          ...snapshot.source,
          context: source.context,
          executionOwnerRevision: remote.revision
        }
      }
    },
    mutate: async (attempt: StudioExternalWritebackAttempt) => {
      const remote = await target(
        attempt.source.context.hostId,
        attempt.source.executionOwnerRevision
      )
      const source = {
        ...attempt.source,
        context: { ...attempt.source.context, hostId: 'local' as const, projectHostSetupId: null }
      }
      const response = await callRuntimeEnvironment(
        userDataPath,
        remote.selector,
        'studio.externalTask.mutate',
        { attempt: { ...attempt, source } },
        30000,
        remote.revision
      )
      if (!response.ok) {
        throw new Error(`studio_external_task_remote_write_unverifiable:${response.error.code}`)
      }
      return mutateSchema.parse(response.result)
    }
  }
}
