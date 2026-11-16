import { modelTierCopy as copy } from '@/i18n/model-tier-copy'
import { MODEL_TIERS, type ModelTier } from '../../../../shared/studio-model-tiers'

/** Which tier this Agent's sessions start on; the tier table names the concrete model. */
export function ManagedAgentModelTierField({
  value,
  model,
  disabled,
  onChange
}: {
  value: ModelTier | null
  /** The model the chosen tier names for this Agent's system, when the table has one. */
  model: string | null
  disabled: boolean
  onChange: (tier: ModelTier | null) => void
}): React.JSX.Element {
  return (
    <label className="grid gap-1.5 text-sm" data-agent-model-tier>
      <span className="font-medium">{copy('agentTier')}</span>
      <select
        className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm"
        value={value ?? ''}
        disabled={disabled}
        onChange={(event) => {
          const next = MODEL_TIERS.find((tier) => tier === event.target.value)
          onChange(next ?? null)
        }}
      >
        <option value="">{copy('agentTierNone')}</option>
        {MODEL_TIERS.map((tier) => (
          <option key={tier} value={tier}>
            {copy(tier)}
          </option>
        ))}
      </select>
      <span className="text-xs text-muted-foreground">
        {value && model ? `${model} · ` : ''}
        {value && !model ? `${copy('unset')} · ` : ''}
        {copy('agentTierHint')}
      </span>
    </label>
  )
}
