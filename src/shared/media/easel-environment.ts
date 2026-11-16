import { z } from 'zod'

export const easelEnvironmentCapabilitySchema = z.enum([
  'audio.run',
  'audio.mix',
  'video.run',
  'shortvideo.run',
  'asr.run',
  'motion.render'
])

export const easelEnvironmentReadSchema = z
  .object({
    operation: z.literal('environment.check'),
    capabilities: z
      .array(easelEnvironmentCapabilitySchema)
      .min(1)
      .max(6)
      .refine((values) => new Set(values).size === values.length, 'Choose distinct capabilities'),
    renderer: z.enum(['hyperframes', 'remotion']).optional(),
    model: z
      .string()
      .regex(/^[a-z][a-z0-9.-]*$/)
      .max(160)
      .optional()
  })
  .strict()

export const easelEnvironmentResultSchema = z
  .object({
    kind: z.literal('environment_check'),
    scope: z.literal('selected_media_dependencies'),
    pythonExecutable: z.string().min(1),
    checks: z
      .array(
        z
          .object({
            capability: easelEnvironmentCapabilitySchema,
            backend: z.string().min(1),
            name: z.string().min(1),
            status: z.enum(['passed', 'failed']),
            detail: z.string().max(600),
            tools: z
              .record(
                z.string(),
                z.object({ path: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict()
              )
              .optional()
          })
          .strict()
      )
      .min(1)
  })
  .strict()
