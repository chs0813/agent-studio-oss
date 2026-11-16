import { stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import {
  EASEL_OUTPUT_MEDIA_MAX_BYTES,
  EASEL_OUTPUT_MEDIA_CHUNK_BYTES,
  easelOutputMediaRequestSchema,
  type EaselOutputMediaRequest,
  type EaselOutputMediaValue
} from '../../shared/media/easel-output-media'
import type { EaselOutputDirectoryEntry } from '../../shared/media/easel-output-directory'
import {
  getEaselOutputViewerFormat,
  type EaselOutputViewerValue
} from '../../shared/media/easel-output-viewer'
import type { RuntimeFilePreviewResult } from '../../shared/runtime-types'
import type { EaselExecutionContext } from './easel-module-execution'
import type { RuntimeFileCommands } from '../runtime/orca-runtime-files'
import { readEaselOutputCatalogue } from './easel-output-catalogue'
import { outputScope, assertScopeUnchanged } from './easel-output-scope'
import { createEaselOutputDeleter } from './easel-output-delete'

export type EaselOutputDirectoryReader = (
  context: EaselExecutionContext & { worktreeId?: string },
  path: string
) => Promise<EaselOutputDirectoryEntry[]>

export type EaselOutputPreviewReader = (
  context: EaselExecutionContext & { worktreeId?: string },
  path: string
) => Promise<RuntimeFilePreviewResult>

export type EaselOutputMediaReader = (
  context: EaselExecutionContext & { worktreeId?: string },
  request: EaselOutputMediaRequest
) => Promise<EaselOutputMediaValue>

export type EaselOutputViewerReader = (
  context: EaselExecutionContext & { worktreeId?: string },
  path: string
) => Promise<EaselOutputViewerValue>

function createEaselOutputDirectoryReader(input: {
  readDirectory: (selector: string, path: string) => Promise<EaselOutputDirectoryEntry[]>
  statFile: RuntimeFileCommands['statRuntimeFile']
}): EaselOutputDirectoryReader {
  return async (context, requestedPath) => {
    const readDirectory = async (path: string) => {
      let scope: Awaited<ReturnType<typeof outputScope>>
      try {
        scope = await outputScope(context, path)
        if (path === 'outputs' && !(await stat(scope.root)).isDirectory()) {
          return []
        }
      } catch (error) {
        if (
          path === 'outputs' &&
          error instanceof Error &&
          'code' in error &&
          error.code === 'ENOENT'
        ) {
          return []
        }
        throw error
      }
      const entries = await input.readDirectory(scope.selector, path)
      await assertScopeUnchanged(scope, path)
      return entries.filter((entry) =>
        path === 'outputs'
          ? entry.isDirectory &&
            !entry.isSymlink &&
            !entry.name.startsWith('_') &&
            !entry.name.startsWith('.') &&
            entry.name !== 'analytics'
          : !entry.name.startsWith('.')
      )
    }
    return readEaselOutputCatalogue({
      path: requestedPath,
      readDirectory,
      statFile: async (path) => {
        const scope = await outputScope(context, path)
        const info = await input.statFile(scope.selector, path)
        await assertScopeUnchanged(scope, path)
        return info
      }
    })
  }
}

function createEaselOutputPreviewReader(input: {
  readPreview: (selector: string, path: string) => Promise<RuntimeFilePreviewResult>
}): EaselOutputPreviewReader {
  return async (context, path) => {
    const scope = await outputScope(context, path)
    const result = await input.readPreview(scope.selector, path)
    await assertScopeUnchanged(scope, path)
    return result
  }
}

export function createEaselOutputFileReaders(
  files: Pick<
    RuntimeFileCommands,
    'readFileExplorerDir' | 'readFileExplorerPreview' | 'statRuntimeFile' | 'deleteFileExplorerPath'
  > &
    Partial<Pick<RuntimeFileCommands, 'readFileExplorerChunk'>>
) {
  return {
    deleteOutput: createEaselOutputDeleter(files),
    readOutputViewer: async (
      context: EaselExecutionContext & { worktreeId?: string },
      path: string
    ): Promise<EaselOutputViewerValue> => {
      const format = getEaselOutputViewerFormat(path)
      if (!format) {
        throw new Error('Unsupported output viewer type')
      }
      const scope = await outputScope(context, path)
      if (!(await stat(scope.target)).isFile()) {
        throw new Error('Output preview target is not a file')
      }
      if (!files.readFileExplorerChunk) {
        throw new Error('The workspace file owner is unavailable')
      }
      // Prove the existing owner's read authority without copying the document into the panel.
      await files.readFileExplorerChunk(scope.selector, path, 0, 1)
      await assertScopeUnchanged(scope, path)
      return {
        kind: 'output_viewer',
        path,
        format,
        worktreeId: scope.worktreeId,
        workspacePath: context.path,
        filePath: join(context.path, path)
      }
    },
    readOutputMedia: async (
      context: EaselExecutionContext & { worktreeId?: string },
      request: EaselOutputMediaRequest
    ): Promise<EaselOutputMediaValue> => {
      const { path, offset, version } = easelOutputMediaRequestSchema.parse(request)
      const mimeTypes: Record<string, string> = {
        '.mp4': 'video/mp4',
        '.webm': 'video/webm',
        '.mov': 'video/quicktime',
        '.m4v': 'video/mp4',
        '.mp3': 'audio/mpeg',
        '.wav': 'audio/wav',
        '.m4a': 'audio/mp4',
        '.ogg': 'audio/ogg',
        '.flac': 'audio/flac',
        '.aac': 'audio/aac'
      }
      const mimeType = mimeTypes[extname(path).toLowerCase()]
      if (!mimeType) {
        throw new Error('Unsupported output media type')
      }
      if (!files.readFileExplorerChunk) {
        throw new Error('The workspace chunk reader is unavailable')
      }
      if (offset > 0 && !version) {
        throw new Error('A media version is required after the first chunk')
      }
      const scope = await outputScope(context, path)
      const before = await stat(scope.target)
      if (!before.isFile()) {
        throw new Error('Output media is not a file')
      }
      if (before.size > EASEL_OUTPUT_MEDIA_MAX_BYTES) {
        throw new Error('Media preview is limited to 64 MiB')
      }
      if (offset > before.size) {
        throw new Error('Media offset is outside the file')
      }
      const fingerprint = (info: typeof before) =>
        `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`
      const currentVersion = fingerprint(before)
      if (version && version !== currentVersion) {
        throw new Error('Output media changed; reload the preview')
      }
      const chunk = await files.readFileExplorerChunk(
        scope.selector,
        path,
        offset,
        EASEL_OUTPUT_MEDIA_CHUNK_BYTES
      )
      await assertScopeUnchanged(scope, path)
      if (fingerprint(await stat(scope.target)) !== currentVersion) {
        throw new Error('Output media changed; reload the preview')
      }
      if (
        chunk.bytesRead !== Math.min(EASEL_OUTPUT_MEDIA_CHUNK_BYTES, before.size - offset) ||
        chunk.eof !== (offset + chunk.bytesRead === before.size)
      ) {
        throw new Error('Output media chunk is incomplete')
      }
      return {
        kind: 'output_media',
        path,
        offset,
        version: currentVersion,
        mimeType,
        totalBytes: before.size,
        ...chunk
      }
    },
    readOutputDirectory: createEaselOutputDirectoryReader({
      readDirectory: (selector, path) => files.readFileExplorerDir(selector, path),
      statFile: (selector, path) => files.statRuntimeFile(selector, path)
    }),
    readOutputPreview: createEaselOutputPreviewReader({
      readPreview: (selector, path) => files.readFileExplorerPreview(selector, path)
    })
  }
}
