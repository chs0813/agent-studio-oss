import { z } from 'zod'

const fields = z.object({
  operation: z.literal('data-report.run'),
  inputPath: z.string().min(1).max(4000)
})
const analyze = fields.extend({ mode: z.literal('analyze') }).strict()
const report = fields
  .extend({
    mode: z.literal('report'),
    outputPath: z.string().min(1).max(4000),
    title: z.string().max(1000).optional(),
    kpi: z.array(z.string().min(1)).min(1).optional(),
    insights: z.array(z.string().min(1).max(2000)).min(3).max(5).optional(),
    png: z.boolean().default(false),
    width: z.number().int().min(320).max(1920).optional(),
    mainColor: z
      .string()
      .regex(/^#[a-fA-F0-9]{6}$/)
      .optional()
  })
  .strict()
export const easelDataReportWriteSchema = z.discriminatedUnion('mode', [analyze, report])
export const easelDataReportInputSchema = z.discriminatedUnion('mode', [
  analyze.omit({ operation: true }),
  report.omit({ operation: true })
])
const sha = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const easelDataReportResultSchema = z
  .object({
    kind: z.literal('data_report'),
    mode: z.enum(['analyze', 'report']),
    inputPath: z.string(),
    inputSha256: sha,
    requiresNetwork: z.literal(false),
    overview: z.record(z.string(), z.json()),
    kpis: z.array(z.object({ label: z.string(), value: z.string(), sub: z.string() }).strict()),
    chartCount: z.number().int().nonnegative().max(4),
    files: z
      .array(
        z
          .object({
            path: z.string(),
            byteLength: z.number().int().positive(),
            sha256: sha,
            mediaType: z.enum(['text/html', 'image/png'])
          })
          .strict()
      )
      .max(2)
  })
  .strict()
