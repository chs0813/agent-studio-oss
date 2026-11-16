import { z } from 'zod'
import { easelAttributionInputSchema } from '../../shared/media/easel-attribution'

export const easelAttributionTool = {
  name: 'easel_attribution',
  description:
    'Run original Easel offline ROI, scoring, content postmortem, SnowNLP/dictionary sentiment and jieba keyword statistics, or monthly review on supplied workspace data. Requires a source description and a new outputs JSON path. Unknown scoring counts are rejected; unavailable ROI metrics stay null. Preserves input and records the real report/hash. Comments need SnowNLP and jieba in host Python. No network, account fetching, replies, publishing or overwrites.',
  inputSchema: z.toJSONSchema(easelAttributionInputSchema, { io: 'input' })
}
export function parseEaselAttributionRequest(value: unknown) {
  return { ...easelAttributionInputSchema.parse(value), operation: 'attribution.run' as const }
}
