import { z } from 'zod'
const path = z.string().min(1).max(4000)
const provider = z.enum(['minimax', 'dashscope', 'fish-audio', 'openai-compatible', 'gemini'])
const host = {
  model: z.string().min(1).max(180).optional(),
  region: z.enum(['cn', 'global']).optional()
}
const enrollment = {
  provider: z.enum(['minimax', 'dashscope']),
  samplePath: path.optional(),
  sampleUrl: z.string().url().startsWith('https://').max(4000).optional(),
  name: z.string().min(1).max(256).optional(),
  outputPath: path,
  ...host
}
const shapes = [
  { mode: z.literal('providers') },
  { mode: z.literal('selftest') },
  { mode: z.literal('check'), provider, ...host },
  { mode: z.literal('enroll-plan'), ...enrollment },
  { mode: z.literal('enroll'), ...enrollment },
  {
    mode: z.literal('clone'),
    provider,
    text: z.string().min(1).max(10000),
    voiceId: z.string().min(1).max(256).optional(),
    samplePath: path.optional(),
    sampleText: z.string().max(10000).optional(),
    emotion: z.string().max(120).optional(),
    speed: z.number().min(0.5).max(2).optional(),
    outputPath: path.optional(),
    topic: z.string().min(1).max(180).optional(),
    ...host
  }
] as const
export const easelVoiceCloneInputSchema = z.discriminatedUnion('mode', [
  z.object(shapes[0]).strict(),
  z.object(shapes[1]).strict(),
  z.object(shapes[2]).strict(),
  z.object(shapes[3]).strict(),
  z.object(shapes[4]).strict(),
  z.object(shapes[5]).strict()
])
export const easelVoiceCloneWriteSchema = z.discriminatedUnion('mode', [
  z.object({ ...shapes[0], operation: z.literal('voice.clone') }).strict(),
  z.object({ ...shapes[1], operation: z.literal('voice.clone') }).strict(),
  z.object({ ...shapes[2], operation: z.literal('voice.clone') }).strict(),
  z.object({ ...shapes[3], operation: z.literal('voice.clone') }).strict(),
  z.object({ ...shapes[4], operation: z.literal('voice.clone') }).strict(),
  z.object({ ...shapes[5], operation: z.literal('voice.clone') }).strict()
])
export const easelVoiceCloneResultSchema = z
  .object({
    kind: z.literal('voice'),
    mode: z.enum(['providers', 'check', 'selftest', 'enroll-plan', 'enroll', 'clone']),
    status: z.literal('passed'),
    sourceAuthority: z.literal('shared/scripts/voice_clone.py'),
    data: z.record(z.string(), z.unknown()),
    originalReport: z.string(),
    diagnostics: z.string(),
    executedRequests: z.array(z.record(z.string(), z.unknown())),
    executedCommands: z.array(z.array(z.string())),
    runtimeTools: z.record(z.string(), z.unknown()),
    artifacts: z.array(
      z
        .object({
          path,
          sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
          bytes: z.number().int().positive(),
          mediaType: z.enum(['application/json', 'audio/mpeg', 'audio/wav', 'audio/mp4'])
        })
        .strict()
    ),
    backend: z.record(z.string(), z.unknown())
  })
  .strict()
