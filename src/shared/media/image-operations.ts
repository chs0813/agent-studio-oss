import { z } from 'zod'
import { imageEnhanceRequestSchema, imageEnhancementReportSchema } from './image-enhancement'
import { imageEditingRequestSchemas } from './image-editing'
import { imageMemeRequestSchema } from './image-memes'

const workspacePath = z.string().min(1).max(4096)
const dimension = z.number().int().positive().max(16384)

export const imageInfoRequestSchema = z.object({ inputPath: workspacePath }).strict()
export const imageResizeRequestSchema = z
  .object({
    inputPath: workspacePath,
    outputPath: workspacePath,
    width: dimension.optional(),
    height: dimension.optional(),
    percent: z.number().positive().max(10000).optional(),
    keepRatio: z.boolean().default(true),
    quality: z.number().int().min(1).max(100).default(90)
  })
  .strict()
  .refine(
    (value) =>
      value.width !== undefined || value.height !== undefined || value.percent !== undefined,
    'specify width, height or percent'
  )

export const imageOperationRequestSchema = z.discriminatedUnion('operation', [
  imageInfoRequestSchema.extend({ operation: z.literal('info') }),
  imageResizeRequestSchema.safeExtend({ operation: z.literal('resize') }),
  imageEnhanceRequestSchema.extend({ operation: z.literal('enhance') }),
  imageMemeRequestSchema,
  ...imageEditingRequestSchemas
])

export const imageOperationResultSchema = z
  .object({
    module: z.literal('easel.image_ops'),
    moduleHash: z.string().regex(/^[0-9a-f]{64}$/),
    path: workspacePath,
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    format: z.string().min(1).max(32),
    mediaType: z.string().min(1).max(128),
    byteLength: z.number().int().nonnegative(),
    sha256: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    generated: z.boolean(),
    enhancement: imageEnhancementReportSchema.optional(),
    previewDataUrl: z
      .string()
      .max(32768)
      .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/)
      .optional()
  })
  .strict()

export const imageEnhanceResultSchema = imageOperationResultSchema.extend({
  enhancement: imageEnhancementReportSchema
})

export type ImageOperationRequest = z.infer<typeof imageOperationRequestSchema>
export type ImageOperationResult = z.infer<typeof imageOperationResultSchema>
