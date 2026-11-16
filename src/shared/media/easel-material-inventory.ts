import { z } from 'zod'
import {
  productionRawSha,
  productionRecordPath,
  productionTools
} from './easel-production-result-fields'

export const easelMaterialPathSchema = z
  .string()
  .min(1)
  .max(4000)
  .refine(
    (value) =>
      !value.startsWith('/') &&
      !value.includes('\\') &&
      !value.includes(':') &&
      !value.split('/').includes('..'),
    'Use a relative workspace file'
  )

export const easelMaterialIntakeInputSchema = z
  .object({
    mode: z.literal('materials'),
    materialPaths: z.array(easelMaterialPathSchema).min(1).max(50),
    framesPerVideo: z.number().int().min(0).max(300).optional(),
    outputDirectory: easelMaterialPathSchema
      .refine((value) => value.startsWith('outputs/'))
      .optional()
  })
  .strict()

export const easelMaterialInventoryResultSchema = z
  .object({
    kind: z.literal('material_inventory'),
    status: z.enum(['prepared', 'partial']),
    analysisStatus: z.literal('unverified'),
    // Older default-six records do not carry this field.
    framesPerVideo: z.number().int().min(0).max(300).optional(),
    outputDirectory: z.string().regex(/^outputs\//),
    materials: z
      .array(
        z
          .object({
            id: z.string().regex(/^m[0-9]{3}$/),
            path: easelMaterialPathSchema,
            kind: z.enum(['image', 'video', 'audio', 'text', 'unknown']),
            size_bytes: z.number().int().nonnegative(),
            caption: z.literal(''),
            usage: z.literal(''),
            strategy: z.literal(''),
            width: z.number().int().positive().nullable().optional(),
            height: z.number().int().positive().nullable().optional(),
            aspect: z.number().positive().optional(),
            duration_sec: z.number().positive().optional(),
            frames: z
              .array(z.string().regex(/^outputs\//))
              .max(300)
              .optional(),
            preview: z.string().max(400).optional(),
            error: z.string().max(1000).optional(),
            note: z.string().max(1000).optional()
          })
          .strict()
      )
      .min(1)
      .max(50),
    artifacts: z
      .array(
        z
          .object({
            path: z.string().regex(/^outputs\//),
            bytes: z.number().int().positive(),
            sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
            mediaType: z.enum(['application/json', 'image/jpeg'])
          })
          .strict()
      )
      .min(1)
      .max(301),
    inputHashes: z.record(easelMaterialPathSchema, productionRawSha),
    sourceHashes: z.record(z.string(), productionRawSha),
    runtimeTools: productionTools,
    recordPath: productionRecordPath.optional()
  })
  .strict()
  .refine(
    (value) =>
      value.materials.reduce((total, material) => total + (material.frames?.length ?? 0), 0) <=
        300 &&
      value.materials.every(
        (material) =>
          material.kind !== 'video' ||
          material.error !== undefined ||
          material.frames?.length === (value.framesPerVideo ?? 6)
      ),
    'Retain the requested real video frames within the 300-frame inventory capacity'
  )
