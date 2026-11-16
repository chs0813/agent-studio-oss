import { z } from 'zod'

const path = z.string().min(1).max(4096)
const inputs = [
  z.object({ mode: z.literal('validate'), inputPath: path }).strict(),
  z
    .object({
      mode: z.literal('render'),
      inputPath: path,
      outputDirectory: path,
      contactSheetPath: path.optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal('audit'),
      inputPath: path,
      slidesDirectory: path,
      reportPath: path.optional(),
      contactSheetPath: path.optional()
    })
    .strict()
] as const
export const easelPaperSlidesInputSchema = z.discriminatedUnion('mode', inputs)
export const easelPaperSlidesWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('paperslides.run') }),
  inputs[1].extend({ operation: z.literal('paperslides.run') }),
  inputs[2].extend({ operation: z.literal('paperslides.run') })
])
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const artifact = z
  .object({
    path: z.string(),
    bytes: z.number().int().positive(),
    sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/)
  })
  .strict()
export const easelPaperSlidesResultSchema = z
  .object({
    kind: z.literal('paper_slides'),
    status: z.literal('passed'),
    mode: z.enum(['validate', 'render', 'audit']),
    slideCount: z.number().int().positive(),
    size: z.enum(['1920x1080', '1080x1920']),
    sources: z.array(z.object({ path: z.string(), sha256: sha }).strict()),
    artifacts: z.array(artifact),
    intermediates: z.array(artifact),
    adapterHashes: z.record(z.string(), sha),
    renderReport: z.json().optional(),
    auditReport: z.json().optional(),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('paperslides.run'),
        sourceHashes: z.record(z.string(), sha)
      })
      .strict()
  })
  .strict()
