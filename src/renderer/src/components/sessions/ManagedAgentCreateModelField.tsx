import { createAgentCopy as copy } from '@/i18n/managed-agent-create-copy'
import { modelTierCopy } from '@/i18n/model-tier-copy'
import {
  MODEL_TIERS,
  type ModelTier,
  type ModelTierTable
} from '../../../../shared/studio-model-tiers'

/**
 * The model a new Agent starts on, chosen as a tier so the tier table stays the one place that
 * names models: following the post (lead strong, staff standard) or a tier picked here.
 */
export function ManagedAgentCreateModelField({
  system,
  table,
  automatic,
  value,
  onChange,
  disabled
}: {
  system: string
  table: ModelTierTable | undefined
  /** The tier the post would give; null when the Agent takes no post. */
  automatic: ModelTier | null
  value: ModelTier | null
  onChange: (tier: ModelTier | null) => void
  disabled?: boolean
}): React.JSX.Element {
  const label = (tier: ModelTier) =>
    `${modelTierCopy(tier)} · ${table?.[system]?.[tier] ?? copy('modelUnset')}`
  return (
    <label className="grid content-start gap-1.5 text-sm">
      <span className="font-medium">{copy('model')}</span>
      <select
        aria-label={copy('model')}
        data-create-agent-model
        className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring"
        value={value ?? ''}
        disabled={disabled}
        onChange={(event) =>
          onChange(MODEL_TIERS.find((tier) => tier === event.target.value) ?? null)
        }
      >
        <option value="">
          {automatic
            ? copy('modelAuto', { tier: label(automatic) })
            : modelTierCopy('agentTierNone')}
        </option>
        {MODEL_TIERS.map((tier) => (
          <option key={tier} value={tier}>
            {label(tier)}
          </option>
        ))}
      </select>
      <span className="text-xs text-muted-foreground">{copy('modelHint')}</span>
    </label>
  )
}
