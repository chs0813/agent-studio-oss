import { z } from 'zod'
import { easelClipifyInputSchema } from '../../shared/media/easel-clipify'

export const easelClipifyTool = {
  name: 'easel_clipify',
  description:
    'Original Clipify through the current workspace and media owner. Probe exports the actual displayed middle frame and optional mouth/tile boxes; inspect it before rendering. Render a selected clip in explicit 9:16/16:9/1:1 with center crop; original 9:16 pan/split requires both actual mouth ROIs, split also requires both face tile crops. Reuse trimmed-clip ASR actual words and explicit opus/karaoke/minimal style for font-checked subtitle burn, or render without captions then use the existing ASR burn owner for custom ASS. Motion is a normalized 30fps heuristic; scene cuts and ties must be reviewed, not called face/semantic identification. Original analyze/pan/captions/align helpers remain available; PCM alignment is a candidate and checks memory before FFT. Exports/diagnostics/production receipts persist without overwrites. No models, Agent identity, credentials or service overrides.',
  inputSchema: z.toJSONSchema(easelClipifyInputSchema, { io: 'input' })
}

export function parseEaselClipifyRequest(value: unknown) {
  return { operation: 'clipify.run' as const, ...easelClipifyInputSchema.parse(value) }
}
