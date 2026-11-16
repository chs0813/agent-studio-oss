import { z } from 'zod'

/**
 * Facade contract for `shortvideo.run`, the original `auto-short-video` composition step.
 *
 * The authority is `modules/content_short_video.py`. The field set, the enums, the numeric
 * ranges, the required/forbidden combinations and the rejection of whitespace-only text all
 * mirror checks in that module. `operation` is added by the write schema, exactly like the
 * existing per-capability contracts.
 *
 * Two places are deliberately narrower than the authority, following the existing slideshow
 * facade: `size` requires a clean `WxH` of positive even integers, where the authority parses
 * with `int()` and therefore also tolerates surrounding whitespace and a leading sign; and the
 * path and font-name fields are length-capped. Both are recorded in the package handoff.
 */
const path = z.string().min(1).max(4096)
/** A nonempty, non-whitespace string. The authority rejects text that is only whitespace. */
const text = z.string().regex(/\S/)
const size = z
  .string()
  .regex(/^[1-9]\d*[xX][1-9]\d*$/)
  .refine((v) =>
    v.split(/[xX]/).every((n) => Number.isSafeInteger(Number(n)) && Number(n) % 2 === 0)
  )
const motion = z.enum(['static', 'ken-burns'])
const shot = z
  .object({
    imagePath: path.optional(),
    videoPath: path.optional(),
    duration: z.number().positive().optional(),
    caption: text.max(2000).optional(),
    motion: motion.optional(),
    audioMode: z.enum(['native', 'dub']).optional()
  })
  .strict()
  .refine((v) => (v.imagePath === undefined) !== (v.videoPath === undefined), {
    message: 'Each short video shot needs exactly one imagePath or videoPath'
  })
const topic = text.max(160).optional()
const parameters = z
  .object({
    imageMotion: motion.optional(),
    padMode: z.enum(['trim', 'auto', 'stretch', 'loop', 'freeze']).optional(),
    bgmVolume: z.number().nonnegative().max(8).optional(),
    subFont: text.max(200).optional(),
    subFontSize: z.number().positive().max(1000).optional(),
    subMarginV: z.number().nonnegative().max(4000).optional(),
    subtitleDelivery: z.enum(['burn', 'track']).optional(),
    resume: z.boolean().optional()
  })
  .strict()
  .optional()
const inputs = [
  z
    .object({
      mode: z.literal('assemble'),
      size,
      shots: z.array(shot).min(1).max(60),
      narrationPath: path.optional(),
      bgmPath: path.optional(),
      subtitlePath: path.optional(),
      outputPath: path.optional(),
      topic,
      parameters
    })
    .strict(),
  z.object({ mode: z.literal('selftest') }).strict()
] as const
export const easelShortVideoInputSchema = z.discriminatedUnion('mode', inputs)
export const easelShortVideoWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('shortvideo.run') }),
  inputs[1].extend({ operation: z.literal('shortvideo.run') })
])
