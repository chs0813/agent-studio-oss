import type { EaselOutputViewerRequest } from '../../shared/media/easel-output-viewer'
import type { EaselOutputDeleteRequest } from '../../shared/media/easel-output-delete'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { EaselOutputMediaRequest } from '../../shared/media/easel-output-media'
import { easelContentResultSchema } from '../../shared/media/easel-content-results'
import { resolveEaselExecutionContext, type EaselExecutionOptions } from './easel-module-execution'
import type { EaselOutputMediaReader, EaselOutputViewerReader } from './easel-output-directory'
import type { EaselOutputDeleter } from './easel-output-delete'
import type { EaselExecutionContext } from './easel-module-execution'

export async function executeEaselOutputFileOperation(
  input: EaselExecutionOptions & {
    readOutputMedia?: EaselOutputMediaReader
    readOutputViewer?: EaselOutputViewerReader
    deleteOutput?: EaselOutputDeleter
    retainedAssetPaths?: (
      context: EaselExecutionContext,
      paths: readonly string[]
    ) => Promise<string[]> | string[]
  },
  request: EaselOutputMediaRequest | EaselOutputViewerRequest | EaselOutputDeleteRequest,
  workspaceSelector?: string
) {
  const context = await resolveEaselExecutionContext(input, workspaceSelector)
  // Prepare required envelope hashes before a permanent deletion can succeed.
  const hash = async (name: string) =>
    createHash('sha256')
      .update(await readFile(join(input.bundleRoot, 'modules/vendor', name)))
      .digest('hex')
  const [persona, templates] = await Promise.all([hash('persona.py'), hash('templates.py')])
  let value
  if (request.operation === 'outputs.media') {
    if (!input.readOutputMedia) {
      throw new Error('The workspace file owner is unavailable')
    }
    value = await input.readOutputMedia(context, request)
  } else if (request.operation === 'outputs.viewer') {
    if (!input.readOutputViewer) {
      throw new Error('The workspace file owner is unavailable')
    }
    value = await input.readOutputViewer(context, request.path)
  } else {
    const retainedAssetPaths = input.retainedAssetPaths
    if (!retainedAssetPaths) {
      throw new Error('Original retained artifact readers are unavailable')
    }
    if (!input.deleteOutput) {
      throw new Error('The workspace file owner is unavailable')
    }
    value = await input.deleteOutput(context, request, (paths) =>
      retainedAssetPaths(context, paths)
    )
  }
  return easelContentResultSchema.parse({
    workspace: { name: basename(context.path) },
    module: 'easel.content',
    sourceHashes: { 'persona.py': persona, 'templates.py': templates },
    value
  })
}
