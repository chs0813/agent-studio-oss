import { z } from 'zod'
import { easelTrackingInputSchema } from '../../shared/media/easel-tracking'

export const easelTrackingTool = {
  name: 'easel_tracking',
  description:
    'Run original Easel snapshot, follower trend, post lifecycle or export-followers on observed workspace data. Requires sourceDescription and a new outputs JSON report. Snapshot needs platform and observed counts or postsPath; optional profile/date. Trend and lifecycle require platform when several are present; lifecycle needs postTitle. Export needs a second new JSON followerPath and can filter profile/platform. Only snapshot updates authoritative time-series data; same-date corrections preserve earlier immutable reports. Returns original calculations and saved artifact hashes. No network, fetching, publish events or external publishing.',
  inputSchema: z.toJSONSchema(easelTrackingInputSchema, { io: 'input' })
}
export function parseEaselTrackingRequest(value: unknown) {
  return { ...easelTrackingInputSchema.parse(value), operation: 'tracking.run' as const }
}
