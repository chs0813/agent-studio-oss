import { z } from 'zod'

export const easelChartTypes = [
  'bar',
  'column',
  'waterfall',
  'dual-axes',
  'area',
  'line',
  'scatter',
  'boxplot',
  'histogram',
  'violin',
  'funnel',
  'pie',
  'liquid',
  'word-cloud',
  'organization-chart',
  'mind-map',
  'treemap',
  'sankey',
  'network-graph',
  'venn',
  'flow-diagram',
  'fishbone-diagram',
  'radar',
  'spreadsheet'
] as const

export const easelChartsWriteSchema = z
  .object({
    operation: z.literal('charts.render'),
    inputPath: z.string().min(1).max(4096),
    outputPath: z
      .string()
      .min(1)
      .max(4096)
      .regex(/\.png$/i)
  })
  .strict()
export const easelChartsInputSchema = easelChartsWriteSchema.omit({ operation: true })
const sha = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const easelChartsResultSchema = z
  .object({
    kind: z.literal('chart_export'),
    chartType: z.string().regex(/^[a-z][a-z0-9-]{0,127}$/),
    backend: z.string().min(1),
    requiresNetwork: z.boolean(),
    inputPath: z.string().min(1),
    inputSha256: sha,
    sourceSkillSha256: sha,
    remoteUrl: z.string().url().max(4096).optional(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    files: z
      .array(
        z
          .object({
            path: z.string().min(1),
            mediaType: z.enum(['image/png', 'application/json']),
            byteLength: z.number().int().positive(),
            sha256: sha
          })
          .strict()
      )
      .length(2),
    previewDataUrl: z
      .string()
      .max(32768)
      .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/)
      .optional()
  })
  .strict()
