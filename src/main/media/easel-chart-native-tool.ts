import { z } from 'zod'
import { easelChartsInputSchema } from '../../shared/media/easel-charts'

export const easelChartNativeTool = {
  name: 'easel_chart_render',
  description:
    'Render the original chart-visualization JSON through the AntV service to a PNG and source receipt. Chart data is sent to the original public service without a key. Paths use the bound Agent workspace; outputs never overwrite existing files. The JSON selects the original chart type/options; no model-selected endpoint or credentials.',
  inputSchema: z.toJSONSchema(easelChartsInputSchema, { io: 'input' })
}

export function parseEaselChartNativeRequest(argumentsValue: unknown) {
  return { ...easelChartsInputSchema.parse(argumentsValue), operation: 'charts.render' as const }
}
