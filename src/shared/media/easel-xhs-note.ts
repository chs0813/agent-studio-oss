import { z } from 'zod'
import { easelCardAuditSchema, easelCardStyleSchema } from './easel-cards'
import { easelTextResultSchemas } from './easel-text'
import { productionRawSha } from './easel-production-result-fields'
import { easelMaterialIntakeInputSchema, easelMaterialPathSchema } from './easel-material-inventory'

const path = easelMaterialPathSchema
const common = { metaPath: path, draftPath: path }
const inputs = [
  z.object({ mode: z.literal('check'), ...common }).strict(),
  z
    .object({
      mode: z.literal('bundle'),
      ...common,
      inputPath: path.optional(),
      // Original metadata determines 3-9 image cards or one video cover.
      cardImagePaths: z.array(path.nullable()).min(1).max(9).optional(),
      topic: z.string().trim().min(1).max(160),
      style: easelCardStyleSchema.optional(),
      scale: z.union([z.literal(1), z.literal(2)]).default(2),
      referencePaths: z.array(path).max(20).optional()
    })
    .strict()
    .refine(
      (value) =>
        (value.cardImagePaths !== undefined &&
          value.cardImagePaths.every((slot) => slot !== null)) ||
        (value.inputPath !== undefined && value.style !== undefined),
      'Provide HTML and style for every HTML slot'
    ),
  easelMaterialIntakeInputSchema
] as const
export const easelXhsNoteInputSchema = z.discriminatedUnion('mode', inputs)
export const easelXhsNoteWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('xhs.run') }).strict(),
  inputs[1].safeExtend({ operation: z.literal('xhs.run') }).strict(),
  inputs[2].extend({ operation: z.literal('xhs.run') }).strict()
])
export const easelXhsNoteResultSchema = z
  .object({
    kind: z.literal('xhs_note'),
    mode: z.enum(['check', 'bundle']),
    status: z.enum(['passed', 'rejected']),
    postFormat: z.enum(['image', 'video']).optional(),
    storyboardCheck: z
      .object({
        shotCount: z.number().int().min(6).max(12),
        durationSeconds: z.number().min(15).max(90),
        semanticReview: z.literal('unverified')
      })
      .strict()
      .optional(),
    title: z.string().max(30).optional(),
    outputDirectory: z
      .string()
      .regex(/^outputs\//)
      .optional(),
    textCheck: z
      .object({
        exitCode: z.union([z.literal(0), z.literal(1)]),
        diagnostics: z.string().max(4000),
        draftStats: easelTextResultSchemas[0].shape.stats
      })
      .strict(),
    audits: z.array(easelCardAuditSchema).max(9),
    photoChecks: z
      .array(
        z
          .object({
            page: z.number().int().min(1).max(9),
            file: z.string().regex(/^outputs\//),
            strategy: z.enum(['text_on_photo', 'collage']),
            sourcePath: path,
            sourceSha256: productionRawSha,
            width: z.number().int().positive(),
            height: z.number().int().positive(),
            mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
            sourceMaterialIds: z.array(z.string().min(1)).max(36),
            semanticReview: z.literal('unverified')
          })
          .strict()
      )
      .max(9)
      .optional(),
    artifacts: z
      .array(
        z
          .object({
            path: z.string().regex(/^outputs\//),
            bytes: z.number().int().positive(),
            sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
            mediaType: z.enum([
              'image/png',
              'image/jpeg',
              'image/webp',
              'video/mp4',
              'video/quicktime',
              'video/x-m4v',
              'video/x-msvideo',
              'video/x-matroska',
              'video/webm',
              'audio/mpeg',
              'audio/wav',
              'audio/mp4',
              'audio/aac',
              'audio/flac',
              'audio/ogg',
              'text/markdown',
              'text/plain',
              'text/html',
              'text/csv',
              'application/rtf',
              'application/json'
            ])
          })
          .strict()
      )
      // Video notes retain the intake's 300-frame budget plus up to 60 other constituents.
      .max(360),
    inputHashes: z.record(z.string(), productionRawSha),
    sourceHashes: z.record(z.string(), productionRawSha),
    recordPath: z
      .string()
      .regex(/^outputs\/production-records\/[a-f0-9]{32}\.json$/)
      .optional()
  })
  .strict()
