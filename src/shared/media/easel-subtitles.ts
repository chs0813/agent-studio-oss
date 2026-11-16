import { z } from 'zod'
const path = z.string().min(1).max(4096)
const format = z.enum(['srt', 'vtt', 'ass'])
const exportPath = { outputPath: path.optional(), topic: z.string().min(1).max(160).optional() }
const font = z
  .string()
  .min(1)
  .max(240)
  .regex(/^[^,\r\n]+$/)
const styling = { format: format.optional(), font: font.optional() }
const translation = {
  order: z.enum(['orig-top', 'trans-top']).optional(),
  transOnly: z.boolean().optional()
}
const forceStyle = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[A-Za-z][A-Za-z0-9]*=[^,'\r\n:;]+(?:,[A-Za-z][A-Za-z0-9]*=[^,'\r\n:;]+)*$/)
const inputs = [
  z.object({ mode: z.literal('parse'), inputPath: path, ...exportPath }).strict(),
  z.object({ mode: z.literal('extract'), inputPath: path, ...exportPath }).strict(),
  z
    .object({
      mode: z.literal('merge'),
      inputPath: path,
      translationPath: path,
      ...exportPath,
      ...styling,
      ...translation
    })
    .strict(),
  z
    .object({
      mode: z.literal('build'),
      jsonPath: path.refine((value) => value !== '-', 'Use a workspace JSON file'),
      ...exportPath,
      ...styling,
      ...translation
    })
    .strict(),
  z.object({ mode: z.literal('convert'), inputPath: path, ...exportPath, ...styling }).strict(),
  z
    .object({
      mode: z.literal('burn'),
      inputPath: path,
      subtitlePath: path,
      ...exportPath,
      soft: z.boolean().optional(),
      language: z
        .string()
        .regex(/^[a-z]{3}$/)
        .optional(),
      forceStyle: forceStyle.optional(),
      fontDir: path.optional()
    })
    .strict(),
  z.object({ mode: z.literal('selftest') }).strict()
] as const
export const easelSubtitlesInputSchema = z.discriminatedUnion('mode', inputs)
export const easelSubtitlesWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('subtitles.run') }),
  inputs[1].extend({ operation: z.literal('subtitles.run') }),
  inputs[2].extend({ operation: z.literal('subtitles.run') }),
  inputs[3].extend({ operation: z.literal('subtitles.run') }),
  inputs[4].extend({ operation: z.literal('subtitles.run') }),
  inputs[5].extend({ operation: z.literal('subtitles.run') }),
  inputs[6].extend({ operation: z.literal('subtitles.run') })
])
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const cue = z
  .object({ idx: z.number().int(), start: z.number(), end: z.number(), text: z.string() })
  .strict()
export const easelSubtitlesResultSchema = z
  .object({
    kind: z.literal('subtitles'),
    mode: z.enum(['parse', 'extract', 'merge', 'build', 'convert', 'burn', 'selftest']),
    status: z.literal('passed'),
    sourceAuthority: z.string(),
    runtimeTools: z.record(z.string(), z.object({ path: z.string(), sha256: sha }).strict()),
    executedCommands: z.array(z.array(z.string())),
    originalReport: z.string(),
    diagnostics: z.string(),
    sources: z.array(z.object({ path: z.string(), sha256: sha }).strict()),
    translationLineCount: z.number().int().nonnegative().optional(),
    emptyTranslationIndices: z.array(z.number().int().positive()).optional(),
    cues: z.array(cue).optional(),
    inputCueCount: z.number().int().nonnegative().optional(),
    outputCueCount: z.number().int().nonnegative().optional(),
    lines: z.array(z.string()).optional(),
    format: format.optional(),
    order: z.enum(['orig-top', 'trans-top']).optional(),
    transOnly: z.boolean().optional(),
    font: z.string().optional(),
    soft: z.boolean().optional(),
    language: z.string().optional(),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('subtitles.run'),
        sourceHashes: z.record(z.string(), sha)
      })
      .strict(),
    artifacts: z.array(
      z
        .object({
          path: z.string(),
          sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
          bytes: z.number().int().positive(),
          mediaType: z.enum([
            'application/json',
            'text/plain',
            'application/x-subrip',
            'text/x-ssa',
            'text/vtt',
            'video/mp4',
            'video/x-matroska',
            'video/quicktime',
            'video/x-msvideo',
            'video/webm'
          ])
        })
        .strict()
    )
  })
  .strict()
