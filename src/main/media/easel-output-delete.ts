import { relative } from 'node:path'
import {
  easelOutputDeleteRequestSchema,
  isProtectedEaselOutputPath,
  type EaselOutputDeleteRequest,
  type EaselOutputDeleteValue
} from '../../shared/media/easel-output-delete'
import type { RuntimeFileCommands } from '../runtime/orca-runtime-files'
import type { EaselExecutionContext } from './easel-module-execution'
import { outputScope, assertScopeUnchanged } from './easel-output-scope'

export type EaselOutputDeleter = (
  context: EaselExecutionContext & { worktreeId?: string },
  request: EaselOutputDeleteRequest,
  retainedPaths: (paths: readonly string[]) => Promise<string[]> | string[]
) => Promise<EaselOutputDeleteValue>

export function createEaselOutputDeleter(
  files: Pick<RuntimeFileCommands, 'statRuntimeFile' | 'deleteFileExplorerPath'>
): EaselOutputDeleter {
  return async (context, request, retainedPaths) => {
    const { path, expectedWorktreeId } = easelOutputDeleteRequestSchema.parse(request)
    const scope = await outputScope(context, path)
    if (scope.worktreeId !== expectedWorktreeId) {
      throw new Error('Output owner changed; browse the selected workspace again')
    }
    if (
      isProtectedEaselOutputPath(
        `outputs/${relative(scope.root, scope.target).replaceAll('\\', '/')}`
      )
    ) {
      throw new Error('System output data is protected')
    }
    const info = await files.statRuntimeFile(scope.selector, path)
    if ((await retainedPaths([path])).length) {
      throw new Error('Output is retained by Studio artifacts or workflows')
    }
    await assertScopeUnchanged(scope, path)
    await files.deleteFileExplorerPath(
      scope.selector,
      path,
      info.isDirectory,
      undefined,
      undefined,
      'local'
    )
    return {
      kind: 'output_deleted',
      ok: true,
      deleted: path,
      type: info.isDirectory ? 'dir' : 'file'
    }
  }
}
