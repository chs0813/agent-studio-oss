import { executeEaselOutputFileOperation } from './easel-output-file-operation'
import { prepareEaselBreakdownWrite } from './easel-breakdown-operation'
import type { EaselOutputDeleter } from './easel-output-delete'
import { openEaselProductionArtifact } from './easel-production-artifact'
import type { easelOpenProductionArtifactSchema } from '../../shared/media/easel-production-records'
import type { EaselContentRequest } from '../../shared/media/easel-content-requests'
import type { z } from 'zod'
import type { easelOpenTrendSourceSchema } from '../../shared/media/easel-trends'
import type { easelOpenRssSourceSchema } from '../../shared/media/easel-rss'
import type { easelOpenNewsSourceSchema } from '../../shared/media/easel-news'
import {
  easelContentResultSchema,
  type EaselContentResult
} from '../../shared/media/easel-content-results'
import {
  executeEaselModule,
  resolveEaselExecutionContext,
  type EaselExecutionOptions
} from './easel-module-execution'
import type { createEaselMigrationSourceGrants } from './easel-migration-source-grants'
import type { EaselExecutionContext } from './easel-module-execution'
import type {
  EaselOutputDirectoryReader,
  EaselOutputPreviewReader,
  EaselOutputMediaReader,
  EaselOutputViewerReader
} from './easel-output-directory'
import type {
  EaselOutputDirectoryValue,
  EaselOutputPreviewValue
} from '../../shared/media/easel-output-directory'
import {
  executeEaselStudioDoctor,
  type EaselStudioDoctorReader
} from './easel-studio-doctor-operation'

export function createEaselContentOperations(
  input: EaselExecutionOptions & {
    chooseFiles: () => Promise<string[]>
    readStudioDoctor?: EaselStudioDoctorReader
    readOutputDirectory?: EaselOutputDirectoryReader
    deleteOutput?: EaselOutputDeleter
    readOutputViewer?: EaselOutputViewerReader
    readOutputMedia?: EaselOutputMediaReader
    readOutputPreview?: EaselOutputPreviewReader
    chooseLegacyDirectory?: () => Promise<string | null>
    legacySourceGrants?: ReturnType<typeof createEaselMigrationSourceGrants>
    openFile?: (path: string) => Promise<string>
    openExternal?: (url: string) => Promise<void>
    retainedAssetPaths?: (
      context: EaselExecutionContext,
      paths: readonly string[]
    ) => Promise<string[]> | string[]
  }
): {
  openProductionArtifact: (
    request: z.infer<typeof easelOpenProductionArtifactSchema>,
    workspaceSelector?: string
  ) => Promise<{ accepted: true }>
  execute: (request: EaselContentRequest, workspaceSelector?: string) => Promise<EaselContentResult>
  importFiles: () => Promise<EaselContentResult>
  importLegacy: () => Promise<EaselContentResult>
  openNewsSource: (
    request: z.infer<typeof easelOpenNewsSourceSchema>
  ) => Promise<{ accepted: true }>
  openRssSource: (request: z.infer<typeof easelOpenRssSourceSchema>) => Promise<{ accepted: true }>
  openTrendSource: (
    request: z.infer<typeof easelOpenTrendSourceSchema>
  ) => Promise<{ accepted: true }>
} {
  return {
    openProductionArtifact: async (request, workspaceSelector) => {
      if (!input.openFile) {
        throw new Error('Production artifacts cannot be opened on this host')
      }
      const context = await resolveEaselExecutionContext(input, workspaceSelector)
      const result = easelContentResultSchema.parse(
        await executeEaselModule(input, context, 'content_bridge.py', {
          operation: 'production.get',
          id: request.id
        })
      )
      if (result.value.kind !== 'production_record') {
        throw new Error('Production receipt was not found')
      }
      const value = result.value.record.value
      const artifact = 'artifacts' in value ? value.artifacts[request.index] : undefined
      if (!artifact) {
        throw new Error('Production artifact was not found')
      }
      return openEaselProductionArtifact(context.path, artifact, input.openFile)
    },
    openNewsSource: async (request) => {
      const context = await resolveEaselExecutionContext(input)
      if (!input.openExternal) {
        throw new Error('External source links are unavailable on this host')
      }
      const result = easelContentResultSchema.parse(
        await executeEaselModule(input, context, 'content_bridge.py', {
          operation: 'news.get',
          id: request.id
        })
      )
      if (result.value.kind !== 'news_item') {
        throw new Error('News source could not be resolved')
      }
      const raw =
        request.which === 'story' ? result.value.entry.data.url : result.value.entry.sourceUrl
      if (typeof raw !== 'string') {
        throw new Error('News source has no URL')
      }
      const url = new URL(raw)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('News source must be an HTTP(S) link without credentials')
      }
      await input.openExternal(url.href)
      return { accepted: true }
    },
    openRssSource: async (request) => {
      const context = await resolveEaselExecutionContext(input)
      if (!input.openExternal) {
        throw new Error('External source links are unavailable on this host')
      }
      const result = easelContentResultSchema.parse(
        await executeEaselModule(input, context, 'content_bridge.py', {
          operation: 'rss.get',
          id: request.id
        })
      )
      if (result.value.kind !== 'rss_item') {
        throw new Error('Subscription source could not be resolved')
      }
      const url = new URL(
        request.which === 'story' ? result.value.entry.link : result.value.entry.sourceUrl
      )
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('Subscription source must be an HTTP(S) link without credentials')
      }
      await input.openExternal(url.href)
      return { accepted: true }
    },
    openTrendSource: async (request) => {
      const context = await resolveEaselExecutionContext(input)
      if (!input.openExternal) {
        throw new Error('External source links are unavailable on this host')
      }
      const result = easelContentResultSchema.parse(
        await executeEaselModule(input, context, 'content_bridge.py', {
          operation: 'trends.get',
          platform: request.platform,
          title: request.title
        })
      )
      if (result.value.kind !== 'trend') {
        throw new Error('Hot-list source could not be resolved')
      }
      const raw = request.which === 'story' ? result.value.entry.url : result.value.entry.sourceUrl
      const url = new URL(raw)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('Hot-list source must be an HTTP(S) link without credentials')
      }
      await input.openExternal(url.href)
      return { accepted: true }
    },
    importLegacy: async () => {
      const context = await resolveEaselExecutionContext(input)
      if (!input.chooseLegacyDirectory) {
        throw new Error('Legacy directory picker is unavailable')
      }
      const chosen = await input.chooseLegacyDirectory()
      if (chosen && !input.legacySourceGrants) {
        throw new Error('Migration source grants are unavailable')
      }
      const sourcePath = chosen ? await input.legacySourceGrants?.add(context, chosen) : null
      return easelContentResultSchema.parse(
        await executeEaselModule(
          input,
          context,
          'content_bridge.py',
          sourcePath
            ? {
                operation: 'migrations.planSelected',
                sourcePath,
                allowedSourceRoots: input.legacySourceGrants?.get(context) ?? []
              }
            : { operation: 'migrations.list' }
        )
      )
    },
    execute: async (request, workspaceSelector) => {
      if (
        request.operation === 'outputs.media' ||
        request.operation === 'outputs.viewer' ||
        request.operation === 'outputs.delete'
      ) {
        return executeEaselOutputFileOperation(input, request, workspaceSelector)
      }
      if (request.operation === 'outputs.browse' || request.operation === 'outputs.preview') {
        const context = await resolveEaselExecutionContext(input, workspaceSelector)
        let value: EaselOutputDirectoryValue | EaselOutputPreviewValue
        if (request.operation === 'outputs.browse') {
          if (!input.readOutputDirectory) {
            throw new Error('The workspace file owner is unavailable for output browsing')
          }
          value = {
            kind: 'output_directory',
            path: request.path,
            worktreeId: context.worktreeId,
            entries: await input.readOutputDirectory(context, request.path),
            project: null
          }
        } else {
          if (!input.readOutputPreview) {
            throw new Error('The workspace file owner is unavailable for output previews')
          }
          value = {
            kind: 'output_preview',
            path: request.path,
            ...(await input.readOutputPreview(context, request.path))
          }
        }
        const metadata = easelContentResultSchema.parse(
          await executeEaselModule(input, context, 'content_bridge.py', {
            operation: 'outputs.project',
            path: request.path
          })
        )
        if (metadata.value.kind !== 'asset_project') {
          throw new Error('Output project metadata is invalid')
        }
        return easelContentResultSchema.parse({
          ...metadata,
          value:
            value.kind === 'output_directory'
              ? { ...value, project: metadata.value.project }
              : value
        })
      }
      if (request.operation === 'environment.doctor') {
        const context = await input.resolveContext(workspaceSelector)
        if (!context) {
          throw new Error('Select an execution workspace before using Easel')
        }
        return executeEaselStudioDoctor(input, context, request)
      }
      if (request.operation === 'assets.organize') {
        const context = await resolveEaselExecutionContext(input, workspaceSelector)
        const preview = easelContentResultSchema.parse(
          await executeEaselModule(input, context, 'content_bridge.py', {
            ...request,
            apply: false,
            expectedPlanHash: undefined
          })
        )
        if (preview.value.kind !== 'asset_archive') {
          throw new Error('Asset archive preview is invalid')
        }
        if (!input.retainedAssetPaths) {
          if (request.apply) {
            throw new Error('Original retained artifact readers are unavailable')
          }
          return preview
        }
        const protectedPaths = await input.retainedAssetPaths(
          context,
          preview.value.items.map((item) => item.sourcePath)
        )
        return easelContentResultSchema.parse(
          await executeEaselModule(input, context, 'content_bridge.py', {
            ...request,
            _referenceCheckVerified: true,
            _protectedPaths: protectedPaths
          })
        )
      }
      const context = await resolveEaselExecutionContext(input, workspaceSelector)
      return easelContentResultSchema.parse(
        await executeEaselModule(
          input,
          context,
          'content_bridge.py',
          request.operation.startsWith('migrations.')
            ? { ...request, allowedSourceRoots: input.legacySourceGrants?.get(context) ?? [] }
            : await prepareEaselBreakdownWrite(input, context, request),
          workspaceSelector
        )
      )
    },
    importFiles: async () => {
      // Resolve the owner before the picker. A later focus change cannot redirect its writes.
      const context = await resolveEaselExecutionContext(input)
      const paths = await input.chooseFiles()
      return easelContentResultSchema.parse(
        await executeEaselModule(input, context, 'content_bridge.py', {
          operation: 'assets.importSelected',
          paths
        })
      )
    }
  }
}
