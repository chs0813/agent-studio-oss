import { z } from 'zod'

/**
 * Facade contract for `image.generate`, the original `ai_image.py` generation step.
 *
 * The authority is `modules/content_image_generation.py`. The field set, the enums, the numeric
 * ranges, the per-mode required fields, the rejection of a prompt for `variations` and the
 * rejection of whitespace-only text all mirror checks in that module.
 *
 * The path, `parameters.size` and `topic` fields are length-capped, which is narrower than the
 * authority (it only requires nonempty text); `topic` matches the authority's own 160-character
 * `component()` cap. The caps are recorded in the package handoff.
 *
 * Credentials and endpoints are never part of this contract: the module resolves them from the
 * execution host and rejects `apiKey`/`key`/`token`/`secret`/`baseUrl`/`endpoint`/`url`/
 * `credentials`/`env`/`envFile`/`headers` explicitly, so `.strict()` here is a second line of
 * defence rather than the guard.
 */
const path = z.string().min(1).max(4096)
/** A nonempty, non-whitespace string. The authority rejects text that is only whitespace. */
const text = z.string().regex(/\S/)
const topic = text.max(160).optional()
const parameters = z
  .object({
    size: text.max(32).optional(),
    count: z.number().int().min(1).max(4).optional(),
    format: z.enum(['png', 'jpeg', 'webp']).optional(),
    quality: z.enum(['low', 'medium', 'high']).optional(),
    resolution: z.enum(['1k', '2k', '4k']).optional(),
    apiMode: z.enum(['sync', 'async']).optional(),
    pollInterval: z.number().int().min(1).max(900).optional(),
    timeout: z.number().int().min(1).max(900).optional()
  })
  .strict()
  .optional()
const inputs = [
  z.object({ mode: z.literal('check') }).strict(),
  z
    .object({
      mode: z.literal('text2img'),
      prompt: text.max(2000),
      // The authority validates imagePath whenever it is present and only requires it for
      // img2img/variations, so a text2img call may carry one. It is kept here so the facade
      // is not stricter than the authority.
      imagePath: path.optional(),
      outputPath: path.optional(),
      topic,
      parameters
    })
    .strict(),
  z
    .object({
      mode: z.literal('img2img'),
      prompt: text.max(2000),
      imagePath: path,
      maskPath: path.optional(),
      outputPath: path.optional(),
      topic,
      parameters
    })
    .strict(),
  // `variations` takes no prompt: the authority rejects a nonempty prompt for this mode.
  z
    .object({
      mode: z.literal('variations'),
      imagePath: path,
      outputPath: path.optional(),
      topic,
      parameters
    })
    .strict()
] as const
export const easelAiImageInputSchema = z.discriminatedUnion('mode', inputs)
export const easelAiImageWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('image.generate') }),
  inputs[1].extend({ operation: z.literal('image.generate') }),
  inputs[2].extend({ operation: z.literal('image.generate') }),
  inputs[3].extend({ operation: z.literal('image.generate') })
])
