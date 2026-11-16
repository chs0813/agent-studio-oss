import { z } from 'zod'
import { pluginCommandIdSchema, pluginIdSchema } from './plugin-manifest-fields'
import { StudioWorkshopTemplateRefSchema } from '../studio-workshop-template'

export const PLUGIN_WORKSHOP_LIMIT = 32

/** A workshop uses its owning plugin's panel, consent and execution boundary. */
export const pluginWorkshopContributionSchema = z.object({
  id: pluginIdSchema,
  title: z.string().min(1).max(256),
  description: z.string().max(4096).optional(),
  panelId: pluginIdSchema,
  templateRef: StudioWorkshopTemplateRefSchema.optional(),
  capabilities: z.array(pluginCommandIdSchema).max(256).default([])
})

export type PluginWorkshopContribution = z.infer<typeof pluginWorkshopContributionSchema>

export type PluginWorkshopEntry = PluginWorkshopContribution & {
  tabKey: `plugin:${string}`
}
