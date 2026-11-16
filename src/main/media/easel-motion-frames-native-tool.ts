import { z } from 'zod'
import { easelMotionFramesInputSchema } from '../../shared/media/easel-motion-frames'

export const easelMotionFramesTool = {
  name: 'easel_motion_frames',
  description:
    'Render exact zero-based Remotion composition frames to PNGs and a new outputs JSON manifest without exporting a movie. Specify frames, cuts, or both; cuts render cut minus/plus span (default4 frames) following the original Easel transition gate. FPS comes from the actual composition and is never overridden; all indices must be within its actual duration. Shared host renderer, fonts, input validation, production records and artifacts are reused. Returned transitionPairs can be passed to easel_video_check. Source aliases, overwrite, runtime/key/provider overrides are rejected. This is technical frame extraction, not semantic or rights approval.',
  inputSchema: z.toJSONSchema(easelMotionFramesInputSchema, { io: 'input' })
}

export function parseEaselMotionFramesRequest(value: unknown) {
  return { ...easelMotionFramesInputSchema.parse(value), operation: 'motion.frames' as const }
}
