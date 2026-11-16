import { z } from 'zod'

/**
 * Model tiers: each system names its own strong, standard and light model, so a post or a hire can
 * ask for "strong" without knowing which concrete model that is today. A tier is a starting point
 * for an Agent's sessions, never a lock: the model pickers still change any one session.
 */
export const MODEL_TIERS = ['strong', 'standard', 'light'] as const
export const ModelTierSchema = z.enum(MODEL_TIERS)
export type ModelTier = z.infer<typeof ModelTierSchema>

/** A provider model id as the system's own model picker reports it. */
const modelId = z.string().trim().min(1).max(200)

export const ModelTierRowSchema = z
  .object({ strong: modelId.optional(), standard: modelId.optional(), light: modelId.optional() })
  .strict()

/** System id → its tier models. Systems left out have no mapping yet. */
export const ModelTierTableSchema = z.record(z.string().min(1).max(40), ModelTierRowSchema)
export type ModelTierTable = z.infer<typeof ModelTierTableSchema>

export const ModelTierTableWriteSchema = z
  .object({ expectedRevision: z.number().int().min(0), table: ModelTierTableSchema })
  .strict()

/** Managers start strong, everyone else standard, unless the post or hire says otherwise. */
export function defaultModelTier(lead: boolean): ModelTier {
  return lead ? 'strong' : 'standard'
}

export function tierModel(
  table: ModelTierTable | undefined,
  system: string,
  tier: ModelTier
): string | null {
  return table?.[system]?.[tier] ?? null
}

/** The models each system offers, read from a live session of that system. */
export type SystemModelChoices = Record<string, { value: string; label: string }[]>
