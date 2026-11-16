import { z } from 'zod'

export const imageEnhanceRequestSchema = z
  .object({
    inputPath: z.string().min(1).max(4096),
    outputPath: z.string().min(1).max(4096),
    scale: z.number().positive().default(2),
    auto: z.boolean().default(false),
    denoise: z.boolean().default(false),
    autocontrast: z.boolean().default(false),
    sharpen: z.number().nonnegative().optional(),
    contrast: z.number().nonnegative().optional(),
    saturation: z.number().nonnegative().optional()
  })
  .strict()

export const imageEnhancementReportSchema = z
  .object({
    sourceSha256: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    originalWidth: z.number().int().positive(),
    originalHeight: z.number().int().positive(),
    denoiseRequested: z.boolean(),
    denoiseApplied: z.boolean(),
    report: z.string(),
    diagnostics: z.string()
  })
  .strict()
