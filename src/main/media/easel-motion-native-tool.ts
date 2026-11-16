import { z } from 'zod'
import { easelMotionInputSchema } from '../../shared/media/easel-motion'

export const easelMotionTool = {
  name: 'easel_motion',
  description:
    'Render a workspace motion project to a new outputs MP4 with renderer=hyperframes or remotion; omission uses the registered media binding. HyperFrames uses index.html and original lint/check. Remotion uses a React project, compositionId and optional entryPoint (default src/index.tsx); requested FPS must match its composition. It bundles only project and host dependencies, renders a real preview PNG and MP4, and rejects browser resource errors. Original Easel FX resources are retained; missing stock fonts are supplied by the existing font owner with an explicit licensed Noto replacement for proprietary SimHei. Source aliases/overwrite are rejected; no project Node config or install scripts are executed. Shared production records/artifacts are reused. Rendering does not generate voice/music or approve content or materials. Runtime and provider settings belong to the host; one render worker.',
  inputSchema: z.toJSONSchema(easelMotionInputSchema, { io: 'input' })
}

export function parseEaselMotionRequest(value: unknown) {
  return { ...easelMotionInputSchema.parse(value), operation: 'motion.render' as const }
}
