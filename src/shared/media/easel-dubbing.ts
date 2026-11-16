import { z } from 'zod'
const path = z.string().min(1).max(4096)
const shot = z.union([z.number().int().nonnegative(), z.string().min(1)])
const durations = z.record(z.string(), z.number().positive())
const gap = {
  gap: z.number().nonnegative().optional(),
  minShot: z.number().positive().optional(),
  tail: z.number().nonnegative().optional()
}
const groups = {
  groupOrder: z.array(shot).min(1),
  actionDurations: durations.optional(),
  clipDurations: durations.optional(),
  ...gap
}
const sources = { castPath: path, linesPath: path }
const output = { outputPath: path.optional(), topic: z.string().min(1).max(160).optional() }
const provider = z.enum(['minimax', 'dashscope', 'fish-audio', 'openai-compatible', 'gemini'])
const entry = z
  .object({
    name: z.string().min(1),
    role: z.string().optional(),
    engine: z.enum(['edge', 'clone']).optional(),
    voice: z.string().nullable().optional(),
    provider: provider.nullable().optional(),
    voice_id: z.string().nullable().optional(),
    rate: z
      .string()
      .regex(/^[+-]?\d+%$/)
      .nullable()
      .optional(),
    pitch: z
      .string()
      .regex(/^[+-]?\d+Hz$/)
      .nullable()
      .optional(),
    volume: z
      .string()
      .regex(/^[+-]?\d+%$/)
      .nullable()
      .optional(),
    archetype: z.string().optional(),
    ref: z.string().optional(),
    note: z.string().optional()
  })
  .strict()
const inputs = [
  z.object({ mode: z.literal('cast-init'), title: z.string().optional(), ...output }).strict(),
  z.object({ mode: z.literal('cast-add'), castPath: path, entry, ...output }).strict(),
  z.object({ mode: z.literal('cast-list'), castPath: path }).strict(),
  z.object({ mode: z.literal('cast-check'), castPath: path }).strict(),
  z
    .object({ mode: z.literal('validate'), ...sources, groupOrder: z.array(shot).optional() })
    .strict(),
  z.object({ mode: z.literal('plan'), ...sources }).strict(),
  z.object({ mode: z.literal('shot-durations'), linesPath: path, ...groups }).strict(),
  z
    .object({
      mode: z.literal('layout'),
      ...sources,
      ...groups,
      lineDurations: z.record(z.string(), z.number().nonnegative())
    })
    .strict(),
  z
    .object({
      mode: z.literal('dub'),
      ...sources,
      ...output,
      gap: gap.gap,
      allowEdge: z.boolean().optional(),
      withSpeaker: z.boolean().optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal('grouped'),
      ...sources,
      ...output,
      ...groups,
      strict: z.boolean().optional(),
      allowEdge: z.boolean().optional(),
      withSpeaker: z.boolean().optional(),
      allowEmpty: z.boolean().optional()
    })
    .strict(),
  z.object({ mode: z.literal('selftest') }).strict()
] as const
export const easelDubbingInputSchema = z.discriminatedUnion('mode', inputs)
export const easelDubbingWriteSchema = z.discriminatedUnion('mode', [
  inputs[0].extend({ operation: z.literal('dubbing.run') }),
  inputs[1].extend({ operation: z.literal('dubbing.run') }),
  inputs[2].extend({ operation: z.literal('dubbing.run') }),
  inputs[3].extend({ operation: z.literal('dubbing.run') }),
  inputs[4].extend({ operation: z.literal('dubbing.run') }),
  inputs[5].extend({ operation: z.literal('dubbing.run') }),
  inputs[6].extend({ operation: z.literal('dubbing.run') }),
  inputs[7].extend({ operation: z.literal('dubbing.run') }),
  inputs[8].extend({ operation: z.literal('dubbing.run') }),
  inputs[9].extend({ operation: z.literal('dubbing.run') }),
  inputs[10].extend({ operation: z.literal('dubbing.run') })
])
const sha = z.string().regex(/^[a-f0-9]{64}$/)
export const easelDubbingResultSchema = z
  .object({
    kind: z.literal('dubbing'),
    mode: z.enum([
      'cast-init',
      'cast-add',
      'cast-list',
      'cast-check',
      'validate',
      'plan',
      'shot-durations',
      'layout',
      'dub',
      'grouped',
      'selftest'
    ]),
    status: z.literal('passed'),
    sourceAuthority: z.literal('shared/scripts/multivoice.py'),
    durationAuthority: z.enum(['estimated', 'provided', 'measured']).optional(),
    data: z.record(z.string(), z.unknown()),
    originalReport: z.string(),
    diagnostics: z.string(),
    resolvedVoices: z.array(z.string()),
    lineReports: z.array(z.record(z.string(), z.unknown())),
    runtimeTools: z.record(
      z.string(),
      z.object({ path: z.string(), sha256: sha, version: z.string().optional() }).strict()
    ),
    executedCommands: z.array(z.array(z.string())),
    sources: z.array(z.object({ path: z.string(), sha256: sha }).strict()),
    backend: z
      .object({
        id: z.string(),
        capability: z.literal('dubbing.run'),
        sourceHashes: z.record(z.string(), sha)
      })
      .strict(),
    emptySubtitle: z
      .object({
        path: z.string(),
        sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
        bytes: z.literal(0),
        mediaType: z.literal('application/x-subrip')
      })
      .strict()
      .optional(),
    artifacts: z.array(
      z
        .object({
          path: z.string(),
          sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
          bytes: z.number().int().positive(),
          mediaType: z.enum(['application/json', 'audio/mpeg', 'application/x-subrip'])
        })
        .strict()
    )
  })
  .strict()
