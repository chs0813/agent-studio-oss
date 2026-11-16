import { z } from 'zod'
import { easelUpstreamVersionSchema } from './easel-upstream'

const env = z.string().regex(/^[A-Z][A-Z0-9_]*$/)
export const easelServiceFieldSchema = z
  .object({
    env,
    label: z.string(),
    required: z.boolean(),
    secret: z.boolean(),
    aliases: z.array(env).default([]),
    choices: z.array(z.string()).default([])
  })
  .strict()
const provider = z
  .object({ id: z.string(), name: z.string(), keys: z.array(easelServiceFieldSchema) })
  .strict()
const group = z
  .object({
    skill: z.string(),
    label: z.string(),
    providers: z.array(provider),
    settings: z.array(easelServiceFieldSchema).default([])
  })
  .strict()
export const easelServiceCatalogueSchema = z
  .object({
    groups: z.array(group),
    placeholderPattern: z.string(),
    placeholderIgnoreCase: z.boolean(),
    valuePattern: z.string(),
    sourceHashes: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/))
  })
  .strict()
const fieldStatus = easelServiceFieldSchema
  .extend({ configured: z.boolean(), configuredVia: env.nullable(), value: z.string().optional() })
  .strict()
  .superRefine((field, context) => {
    if (field.secret && field.value !== undefined) {
      context.addIssue({
        code: 'custom',
        message: 'Secret values must not be included in configuration results'
      })
    }
  })
export const easelServiceConfigurationSchema = z
  .object({
    kind: z.literal('easel_service_configuration'),
    upstream: easelUpstreamVersionSchema.optional(),
    connectionStatus: z.literal('not_checked'),
    groups: z.array(
      group
        .omit({ providers: true, settings: true })
        .extend({
          configured: z.boolean(),
          settings: z.array(fieldStatus),
          providers: z.array(
            provider
              .omit({ keys: true })
              .extend({ configured: z.boolean(), keys: z.array(fieldStatus) })
              .strict()
          )
        })
        .strict()
    )
  })
  .strict()
export const easelServiceUpdateSchema = z.object({ env, value: z.string().max(4096) }).strict()
export type EaselServiceCatalogue = z.infer<typeof easelServiceCatalogueSchema>
export type EaselServiceConfiguration = z.infer<typeof easelServiceConfigurationSchema>
export type EaselServiceUpdate = z.infer<typeof easelServiceUpdateSchema>
