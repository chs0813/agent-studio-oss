import { z } from 'zod'
import { gaps } from './easel-publication-draft-validation'

export const easelPublicationPlatforms = [
  { key: 'xiaohongshu', label: '小红书', title: 20, body: 1000, media: 'image-or-video' },
  { key: 'douyin', label: '抖音', title: 55, body: 55, media: 'video' },
  { key: 'kuaishou', label: '快手', title: 30, body: 1000, media: 'image-or-video' },
  { key: 'weixin-channels', label: '视频号', title: 0, body: 1000, media: 'video' },
  { key: 'zhihu', label: '知乎', title: 0, body: 5000, media: 'optional' },
  { key: 'bilibili', label: 'B站', title: 80, body: 2000, media: 'video' },
  { key: 'wechat-oa', label: '公众号', title: 64, body: 20000, media: 'image-or-video' }
] as const
const platform = z.enum(easelPublicationPlatforms.map((entry) => entry.key))
const text = z.string().max(1024 * 1024)
const mediaPath = z.string().min(1).max(4096)
export const easelPublicationDraftSchema = z
  .object({
    title: text,
    body: text,
    tags: text,
    platforms: z
      .array(platform)
      .max(7)
      .refine((items) => new Set(items).size === items.length),
    overrides: z.partialRecord(platform, text),
    media: z.array(mediaPath).max(50).default([])
  })
  .strict()
  .refine(
    (draft) => new TextEncoder().encode(JSON.stringify(draft)).byteLength <= 1024 * 1024,
    'Publish draft exceeds 1 MiB; preserve it as a workspace file'
  )
const snapshotPath = z.string().regex(/^outputs\/publication-inputs\/[a-f0-9]{32}\.json$/)
export const easelPublicationReadSchemas = [
  z.object({ operation: z.literal('publication.load') }).strict(),
  z.object({ operation: z.literal('publication.reports') }).strict(),
  z.object({ operation: z.literal('publication.result'), snapshotPath }).strict()
] as const
export const easelPublicationWriteSchemas = [
  z
    .object({ operation: z.literal('publication.save'), draft: easelPublicationDraftSchema })
    .strict(),
  z
    .object({
      operation: z.literal('publication.prepare'),
      mode: z.enum(['adapt', 'check', 'publish', 'readback']),
      draft: easelPublicationDraftSchema
    })
    .strict()
    .superRefine((request, context) => {
      if (request.mode !== 'publish') {
        return
      }
      for (const platform of easelPublicationPlatforms) {
        if (request.draft.platforms.includes(platform.key)) {
          for (const issue of gaps(request.draft, platform)) {
            context.addIssue({
              code: 'custom',
              path: ['draft'],
              message: `${platform.label}：${issue}`
            })
          }
        }
      }
    })
] as const
export const easelPublicationResultSchemas = [
  z.object({ kind: z.literal('publication_draft'), draft: easelPublicationDraftSchema }).strict(),
  z
    .object({
      kind: z.literal('publication_reports'),
      truncated: z.boolean(),
      unreadable: z.number().int().nonnegative(),
      items: z
        .array(
          z
            .object({
              platforms: z.array(platform),
              recordedAt: z.string().datetime(),
              preview: z.string().max(4000),
              snapshotPath,
              resultPath: z.string(),
              inputSha256: z.string().regex(/^[a-f0-9]{64}$/)
            })
            .strict()
        )
        .max(14)
    })
    .strict(),
  z
    .object({
      kind: z.literal('publication_result'),
      mode: z.enum(['adapt', 'check', 'publish', 'readback']),
      overrides: z.partialRecord(platform, text),
      report: text,
      resultPath: z.string(),
      inputSha256: z.string().regex(/^[a-f0-9]{64}$/)
    })
    .strict()
] as const

export type EaselPublicationDraft = z.infer<typeof easelPublicationDraftSchema>
export type EaselPublicationPlatform = (typeof easelPublicationPlatforms)[number]
