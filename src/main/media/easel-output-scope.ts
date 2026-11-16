import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { isPathInsideOrEqual } from '../../shared/cross-platform-path'
import { easelOutputProjectReadSchema } from '../../shared/media/easel-output-directory'
import type { EaselExecutionContext } from './easel-module-execution'

export async function outputScope(
  context: EaselExecutionContext & { worktreeId?: string },
  path: string
) {
  easelOutputProjectReadSchema.shape.path.parse(path)
  if (context.executionHostId !== 'local' || !context.worktreeId) {
    throw new Error('Output browsing requires the selected local file owner')
  }
  const workspace = await realpath(context.path)
  const root = await realpath(join(workspace, 'outputs'))
  const target = await realpath(join(workspace, path))
  if (!isPathInsideOrEqual(workspace, root) || !isPathInsideOrEqual(root, target)) {
    throw new Error('Output directory is outside outputs')
  }
  return {
    selector: `id:${context.worktreeId}`,
    worktreeId: context.worktreeId,
    workspace,
    root,
    target
  }
}

export async function assertScopeUnchanged(
  scope: Awaited<ReturnType<typeof outputScope>>,
  path: string
) {
  if (
    (await realpath(join(scope.workspace, 'outputs'))) !== scope.root ||
    (await realpath(join(scope.workspace, path))) !== scope.target
  ) {
    throw new Error('Output directory scope changed while reading')
  }
}
