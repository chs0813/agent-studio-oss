import { z } from 'zod'
import { easelRemoveBackgroundInputSchema } from '../../shared/media/easel-remove-background'

export const easelRemoveBgTool = {
  name: 'easel_remove_background',
  description:
    'Use original rembg semantic segmentation for workspace pictures: transparent PNG, solid-color background or a real scene image. Preserve original model and alpha-matting options. Assess host hardware, memory pressure and disk before downloading or loading a model; prefer an assessed lightweight model and record insufficient capacity. First use provisions the selected official model through the installed host library. check reports dependencies and cache without downloading. Preserve sources, never overwrite outputs, and return actual image hashes and dimensions. No keys, custom download URLs, executables or identity overrides.',
  inputSchema: z.toJSONSchema(easelRemoveBackgroundInputSchema, { io: 'input' })
}

export function parseEaselRemoveBgRequest(value: unknown) {
  return { ...easelRemoveBackgroundInputSchema.parse(value), operation: 'image.remove-bg' as const }
}
