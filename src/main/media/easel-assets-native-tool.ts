import { easelOutputViewerRequestSchema } from '../../shared/media/easel-output-viewer'
import { easelOutputDeleteRequestSchema } from '../../shared/media/easel-output-delete'
import { easelOutputMediaRequestSchema } from '../../shared/media/easel-output-media'
import { z } from 'zod'
import { easelOutputProjectRequestSchema } from '../../shared/media/easel-output-metadata'
import {
  easelOutputBrowseRequestSchema,
  easelOutputPreviewRequestSchema
} from '../../shared/media/easel-output-directory'
import {
  easelAssetScanSchema,
  easelAssetSearchSchema,
  easelAssetReportSchema,
  easelAssetTagSchema,
  easelAssetOrganizeSchema
} from '../../shared/media/easel-asset-catalogue'

const schema = z.discriminatedUnion('action', [
  easelOutputDeleteRequestSchema.omit({ operation: true }).extend({ action: z.literal('delete') }),
  easelOutputViewerRequestSchema.omit({ operation: true }).extend({ action: z.literal('viewer') }),
  easelOutputMediaRequestSchema.omit({ operation: true }).extend({ action: z.literal('media') }),
  easelOutputBrowseRequestSchema.omit({ operation: true }).extend({ action: z.literal('browse') }),
  easelOutputPreviewRequestSchema
    .omit({ operation: true })
    .extend({ action: z.literal('preview') }),
  easelOutputProjectRequestSchema
    .omit({ operation: true })
    .extend({ action: z.literal('project') }),
  easelAssetScanSchema.omit({ operation: true }).extend({ action: z.literal('scan') }),
  easelAssetSearchSchema.omit({ operation: true }).extend({ action: z.enum(['search', 'list']) }),
  easelAssetReportSchema.omit({ operation: true }).extend({ action: z.literal('report') }),
  easelAssetTagSchema.omit({ operation: true }).extend({ action: z.literal('tag') }),
  z
    .object({
      action: z.literal('archive'),
      path: easelAssetOrganizeSchema.shape.path,
      apply: easelAssetOrganizeSchema.shape.apply,
      expectedPlanHash: easelAssetOrganizeSchema.shape.expectedPlanHash
    })
    .strict()
])
export const easelAssetsNativeTool = {
  name: 'easel_assets',
  description:
    'Original asset scan/list/search/tag/report, unregistered output directory browsing, native HTML/PDF/audio/video viewer targets and bounded media reads, project display metadata, and date/platform/type organization through the sole workspace metadata owner. Viewer returns the selected local file target; the workshop opens the native browser for media playback without buffering the file. Media is a versioned chunk read capped at 64 MiB, not playback. Delete permanently removes the selected output file or project only after explicit user authorization, with expectedWorktreeId from browse; this expectation never selects another owner. Links are unlinked without deleting their targets. System output data and retained artifacts are protected. Archive defaults to preview; apply only after user authorization and with the current expectedPlanHash. Retained Studio artifacts/production records and aliases are protected; conflicts never overwrite. Use returned asset ids for tag or project. No paths outside outputs, caller identity overrides, private reference-check flags, secrets or second INDEX writer.',
  inputSchema: z.toJSONSchema(schema)
}
export function parseEaselAssetNativeRequest(argumentsValue: unknown) {
  const { action, ...fields } = schema.parse(argumentsValue)
  switch (action) {
    case 'delete':
      return easelOutputDeleteRequestSchema.parse({ ...fields, operation: 'outputs.delete' })
    case 'viewer':
      return easelOutputViewerRequestSchema.parse({ ...fields, operation: 'outputs.viewer' })
    case 'media':
      return easelOutputMediaRequestSchema.parse({ ...fields, operation: 'outputs.media' })
    case 'browse':
      return easelOutputBrowseRequestSchema.parse({ ...fields, operation: 'outputs.browse' })
    case 'preview':
      return easelOutputPreviewRequestSchema.parse({ ...fields, operation: 'outputs.preview' })
    case 'project':
      return easelOutputProjectRequestSchema.parse({ ...fields, operation: 'assets.project' })
    case 'scan':
      return easelAssetScanSchema.parse({ ...fields, operation: 'assets.scan' })
    case 'search':
    case 'list':
      return easelAssetSearchSchema.parse({ ...fields, operation: 'assets.search' })
    case 'report':
      return easelAssetReportSchema.parse({ ...fields, operation: 'assets.report' })
    case 'tag':
      return easelAssetTagSchema.parse({ ...fields, operation: 'assets.tag' })
    case 'archive':
      return easelAssetOrganizeSchema.parse({ ...fields, operation: 'assets.organize' })
  }
}
