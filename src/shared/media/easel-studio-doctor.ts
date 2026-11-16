import { z } from 'zod'
import { easelEnvironmentReadSchema, easelEnvironmentResultSchema } from './easel-environment'

export const easelDoctorSystemSchema = z.enum([
  'claude',
  'codex',
  'grok',
  'hermes',
  'openclaw',
  'opencode'
])
export type EaselDoctorSystem = z.infer<typeof easelDoctorSystemSchema>
export const easelStudioDoctorReadSchema = z
  .object({
    operation: z.literal('environment.doctor'),
    systems: z
      .array(easelDoctorSystemSchema)
      .max(6)
      .refine((values) => new Set(values).size === values.length, 'Select each system once')
      .optional(),
    media: easelEnvironmentReadSchema.optional()
  })
  .strict()
export const easelDoctorCheckSchema = z
  .object({
    id: z.string().min(1).max(100),
    status: z.enum(['passed', 'failed', 'unverifiable', 'skipped', 'on_demand']),
    detail: z.string().min(1).max(2000)
  })
  .strict()
export type EaselDoctorCheck = z.infer<typeof easelDoctorCheckSchema>
export const easelStudioDoctorResultSchema = z
  .object({
    kind: z.literal('environment_doctor'),
    status: z.enum(['passed', 'failed', 'unverifiable']),
    scope: z.literal('selected_studio_dependencies'),
    checks: z.array(easelDoctorCheckSchema).min(1).max(30),
    media: easelEnvironmentResultSchema.optional(),
    agentStates: z
      .array(
        z
          .object({
            system: easelDoctorSystemSchema,
            states: z.array(z.string().min(1).max(100)).max(10),
            source: z.literal('hook_server_cache')
          })
          .strict()
      )
      .max(6),
    taskExecutionVerified: z.literal(false)
  })
  .strict()
  .refine(
    (value) => value.status === studioDoctorStatus(value.checks, value.media),
    'Doctor aggregate must match the observed checks'
  )

export function studioDoctorStatus(
  checks: readonly EaselDoctorCheck[],
  media?: z.infer<typeof easelEnvironmentResultSchema>
): 'passed' | 'failed' | 'unverifiable' {
  if (
    checks.some((check) => check.status === 'failed') ||
    media?.checks.some((check) => check.status === 'failed')
  ) {
    return 'failed'
  }
  if (checks.some((check) => check.status === 'unverifiable')) {
    return 'unverifiable'
  }
  return 'passed'
}
