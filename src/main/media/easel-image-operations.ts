import {
  imageOperationResultSchema,
  type ImageOperationRequest,
  type ImageOperationResult
} from '../../shared/media/image-operations'
import {
  executeEaselModule,
  resolveEaselExecutionContext,
  type EaselExecutionContext,
  type EaselExecutionOptions
} from './easel-module-execution'

export type ImageExecutionContext = EaselExecutionContext

/** The same packaged Python module is callable by a workshop and a native Agent task. */
export function createEaselImageOperations(
  input: EaselExecutionOptions
): (request: ImageOperationRequest, workspaceSelector?: string) => Promise<ImageOperationResult> {
  return async (request, workspaceSelector) => {
    const context = await resolveEaselExecutionContext(input, workspaceSelector)
    return imageOperationResultSchema.parse(
      await executeEaselModule(input, context, 'image_bridge.py', request)
    )
  }
}
