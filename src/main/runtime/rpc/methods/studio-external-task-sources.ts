import {
  StudioExternalTaskRuntimeReadSchema,
  StudioExternalTaskRuntimeMutateSchema
} from '../../../../shared/studio-external-task-runtime'
import { defineMethod } from '../core'
import type { RpcContext } from '../core'
export const requireExternalTaskRuntimeOwner = (
  context: Pick<RpcContext, 'clientKind' | 'externalTaskSources'>
) => {
  if (context.clientKind !== 'runtime' || !context.externalTaskSources) {
    throw new Error('studio_external_task_runtime_owner_required')
  }
  return context.externalTaskSources
}
export const STUDIO_EXTERNAL_TASK_SOURCE_METHODS = [
  defineMethod({
    name: 'studio.externalTask.read',
    params: StudioExternalTaskRuntimeReadSchema,
    handler: (input, context) => requireExternalTaskRuntimeOwner(context).read(input)
  }),
  defineMethod({
    name: 'studio.externalTask.mutate',
    params: StudioExternalTaskRuntimeMutateSchema,
    handler: (input, context) => requireExternalTaskRuntimeOwner(context).mutate(input)
  })
] as const
