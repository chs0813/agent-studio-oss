import { z } from 'zod'
import { easelPublishAnalysisInputSchema } from '../../shared/media/easel-publish-analysis'

export const easelPublishAnalysisTool = {
  name: 'easel_publish_analysis',
  description:
    'Run original read-only Easel time, tags, types, growth or all analysis. Original all means A+B+C; growth is separate. Read workspace publish-log entries and optional growth followerPath snapshots from tracking exports. Requires sourceDescription and new outputs JSON. Optional profile/timeZone; mixed timestamp awareness requires explicit timeZone. Selected zone determines local time buckets; growth compares exact UTC hours. Missing metrics retain original coverage and give zero contribution only to the proxy score, never an observed zero. Missing follower data is explicitly skipped. Returns real report/hash and saved receipt. Does not fetch, create publish events, publish externally or overwrite.',
  inputSchema: z.toJSONSchema(easelPublishAnalysisInputSchema, { io: 'input' })
}
export function parseEaselPublishAnalysisRequest(value: unknown) {
  return {
    ...easelPublishAnalysisInputSchema.parse(value),
    operation: 'publish-analysis.run' as const
  }
}
