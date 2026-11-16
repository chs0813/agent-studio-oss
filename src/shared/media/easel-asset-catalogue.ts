import { z } from 'zod'

const tag = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((value) => !value.includes(','))
const tags = z.array(tag).max(50)
export const easelAssetCatalogueFields = {
  assetType: z.enum([
    'image',
    'video',
    'audio',
    'text',
    'other',
    'card',
    'poster',
    'script',
    'note'
  ]),
  platform: z.enum(['xiaohongshu', 'weibo', 'douyin', 'zhihu', 'wechat', 'x', 'unknown']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tags
}
const filters = {
  platform: easelAssetCatalogueFields.platform.optional(),
  assetType: easelAssetCatalogueFields.assetType.optional(),
  date: z
    .string()
    .regex(/^(today|this-week|this-month|20\d{2}-\d{2}(-\d{2})?)$/)
    .optional(),
  since: z.iso.date().optional(),
  until: z.iso.date().optional(),
  tags: tags.default([]),
  archived: z.boolean().default(false)
}
export const easelAssetScanSchema = z.object({ operation: z.literal('assets.scan') }).strict()
export const easelAssetOrganizeSchema = z
  .object({
    operation: z.literal('assets.organize'),
    path: z.string().min(1).max(4096).default('.'),
    apply: z.boolean().default(false),
    expectedPlanHash: z
      .string()
      .regex(/^sha256:[a-f0-9]{64}$/)
      .optional()
  })
  .strict()
  .refine((value) => !value.apply || Boolean(value.expectedPlanHash), {
    message: 'Inspect the current archive preview before applying',
    path: ['expectedPlanHash']
  })
export const easelAssetTagSchema = z
  .object({
    operation: z.literal('assets.tag'),
    id: z.string().regex(/^[a-f0-9]{32}$/),
    add: tags.default([]),
    remove: tags.default([])
  })
  .strict()
export const easelAssetSearchSchema = z
  .object({
    operation: z.literal('assets.search'),
    query: z.string().max(1600).optional(),
    ...filters,
    offset: z.number().int().nonnegative().default(0)
  })
  .strict()
export const easelAssetReportSchema = z
  .object({ operation: z.literal('assets.report'), ...filters })
  .strict()
const count = z.number().int().nonnegative()
export const easelAssetReportResultSchema = z
  .object({
    kind: z.literal('asset_report'),
    total: count,
    byteLength: count,
    types: z.record(z.string(), count),
    platforms: z.record(
      z.string(),
      z.object({ count, latest: easelAssetCatalogueFields.date }).strict()
    ),
    dates: z.record(z.string(), count)
  })
  .strict()
export const easelAssetArchiveResultSchema = z
  .object({
    kind: z.literal('asset_archive'),
    mode: z.enum(['preview', 'apply']),
    referenceCheck: z.enum(['verified', 'unavailable']),
    planHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    items: z.array(
      z
        .object({
          id: z.string().regex(/^[a-f0-9]{32}$/),
          sourcePath: z.string(),
          targetPath: z.string(),
          sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
          byteLength: count,
          status: z.enum([
            'move',
            'protected',
            'skip_organized',
            'skip_same_path',
            'skip_identical',
            'conflict',
            'moved',
            'failed'
          ])
        })
        .strict()
    ),
    plannedMoves: count,
    moved: count,
    failures: z.array(z.object({ sourcePath: z.string(), reason: z.string() }).strict())
  })
  .strict()
