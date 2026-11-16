import { useState } from 'react'
import {
  StudioApprovalRuleSchema,
  type StudioApprovalRule
} from '../../../../shared/studio-approval-policy'
import { translate } from '@/i18n/i18n'
import { Input } from '../ui/input'
import { Button } from '../ui/button'
import { Label } from '../ui/label'

export function StudioApprovalRuleFields({
  kind,
  rule: initialRule,
  disabled,
  onChange
}: {
  kind: string
  rule?: StudioApprovalRule
  disabled: boolean
  onChange: (rule: StudioApprovalRule) => void
}): React.JSX.Element | null {
  const [invalid, setInvalid] = useState(false)
  // UI-only row identities survive edits; an accepted owner snapshot resets this editor.
  const [tierKeys, setTierKeys] = useState(
    () => initialRule?.amountTiers?.map(() => crypto.randomUUID()) ?? []
  )
  if (!initialRule) {
    return null
  }
  const rule = initialRule
  function update(candidate: StudioApprovalRule): boolean {
    const parsed = StudioApprovalRuleSchema.safeParse(candidate)
    setInvalid(!parsed.success)
    if (parsed.success) {
      onChange(parsed.data)
    }
    return parsed.success
  }
  function removeTier(index: number): void {
    if (update({ ...rule, amountTiers: rule.amountTiers?.filter((_, at) => at !== index) })) {
      setTierKeys((keys) => keys.filter((_, at) => at !== index))
    }
  }
  function addTier(): void {
    if (
      update({
        ...rule,
        amountTiers: [
          ...(rule.amountTiers ?? []),
          { currency: 'CNY', maxMinor: 0, mode: 'operator' }
        ]
      })
    ) {
      setTierKeys((keys) => [...keys, crypto.randomUUID()])
    }
  }
  function rate(key: 'hour' | 'day', text: string): void {
    const next = {
      ...rule,
      rateLimit: { ...rule.rateLimit, overflow: rule.rateLimit?.overflow ?? ('superior' as const) }
    }
    if (text === '') {
      delete next.rateLimit[key]
    } else {
      next.rateLimit[key] = Number(text)
    }
    if (next.rateLimit.hour === undefined && next.rateLimit.day === undefined) {
      const withoutRate = { ...rule }
      delete withoutRate.rateLimit
      update(withoutRate)
    } else {
      update(next)
    }
  }
  return (
    <details className="mt-2 rounded border p-3 text-xs text-muted-foreground">
      <summary className="cursor-pointer">
        {translate('agentStudio.autonomy.conditions', '额度、频率与超时条件')}
      </summary>
      <fieldset disabled={disabled} className="mt-3 space-y-3">
        {invalid ? (
          <p role="alert" className="text-destructive">
            {translate('agentStudio.autonomy.invalidCondition', '条件无效，已保留上次有效的设置。')}
          </p>
        ) : null}
        <div className="flex flex-wrap items-end gap-3">
          {(['hour', 'day'] as const).map((key) => (
            <div key={key} className="space-y-1">
              <Label htmlFor={`${kind}-rate-${key}`}>
                {key === 'hour'
                  ? translate('agentStudio.autonomy.hourly', '每小时次数上限')
                  : translate('agentStudio.autonomy.daily', '每日次数上限')}
              </Label>
              <Input
                id={`${kind}-rate-${key}`}
                className="w-32"
                type="number"
                min={0}
                step={1}
                value={rule.rateLimit?.[key] ?? ''}
                onChange={(event) => rate(key, event.currentTarget.value)}
              />
            </div>
          ))}
          {rule.rateLimit ? (
            <label className="space-y-1">
              <span>{translate('agentStudio.autonomy.overflow', '超限后')}</span>
              <select
                className="h-9 rounded border bg-background px-2"
                value={rule.rateLimit.overflow}
                onChange={(event) => {
                  const overflow = event.currentTarget.value
                  if (overflow === 'superior' || overflow === 'operator') {
                    update({ ...rule, rateLimit: { ...rule.rateLimit, overflow } })
                  }
                }}
              >
                <option value="superior">
                  {translate('agentStudio.autonomy.superior', '上级批准')}
                </option>
                <option value="operator">
                  {translate('agentStudio.autonomy.operator', '我批准')}
                </option>
              </select>
            </label>
          ) : null}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor={`${kind}-timeout`}>
              {translate('agentStudio.autonomy.timeout', '超时（分钟；留空沿用负责人规则）')}
            </Label>
            <Input
              id={`${kind}-timeout`}
              className="w-32"
              type="number"
              min={1}
              max={43200}
              step={1}
              value={rule.timeout?.minutes ?? ''}
              onChange={(event) => {
                const text = event.currentTarget.value
                if (text === '') {
                  const next = { ...rule }
                  delete next.timeout
                  update(next)
                } else {
                  update({
                    ...rule,
                    timeout: { minutes: Number(text), action: rule.timeout?.action ?? 'operator' }
                  })
                }
              }}
            />
          </div>
          {rule.timeout ? (
            <label className="space-y-1">
              <span>{translate('agentStudio.autonomy.afterTimeout', '超时后')}</span>
              <select
                className="h-9 rounded border bg-background px-2"
                value={rule.timeout.action}
                onChange={(event) => {
                  const action = event.currentTarget.value
                  if (
                    rule.timeout &&
                    (action === 'superior' ||
                      action === 'operator' ||
                      action === 'forbidden' ||
                      action === 'wait')
                  ) {
                    update({ ...rule, timeout: { ...rule.timeout, action } })
                  }
                }}
              >
                <option value="superior">
                  {translate('agentStudio.autonomy.superior', '上级批准')}
                </option>
                <option value="operator">
                  {translate('agentStudio.autonomy.operator', '我批准')}
                </option>
                <option value="forbidden">
                  {translate('agentStudio.autonomy.forbidden', '禁止')}
                </option>
                <option value="wait">{translate('agentStudio.autonomy.wait', '继续等待')}</option>
              </select>
            </label>
          ) : null}
        </div>
        {kind === 'spend' ? (
          <div className="space-y-2">
            <p>
              {translate(
                'agentStudio.autonomy.amountHint',
                '金额上限使用该币种的最小单位（例如人民币 100 分 = 1 元）。超过所有档位时，使用本项的基础审批方式。'
              )}
            </p>
            {tierKeys.map((tierKey, index) => {
              const tier = rule.amountTiers?.[index]
              if (!tier) {
                return null
              }
              return (
                <div key={tierKey} className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label={translate('agentStudio.autonomy.currency', '币种代码')}
                    className="w-24"
                    maxLength={3}
                    defaultValue={tier.currency}
                    onBlur={(event) => {
                      const valid = update({
                        ...rule,
                        amountTiers: rule.amountTiers?.map((entry, at) =>
                          at === index
                            ? { ...entry, currency: event.currentTarget.value.toUpperCase() }
                            : entry
                        )
                      })
                      if (!valid) {
                        event.currentTarget.value = tier.currency
                      }
                    }}
                  />
                  <Input
                    aria-label={translate('agentStudio.autonomy.amount', '金额上限（最小单位）')}
                    className="w-32"
                    type="number"
                    min={0}
                    step={1}
                    value={tier.maxMinor}
                    onChange={(event) =>
                      update({
                        ...rule,
                        amountTiers: rule.amountTiers?.map((entry, at) =>
                          at === index
                            ? { ...entry, maxMinor: event.currentTarget.valueAsNumber }
                            : entry
                        )
                      })
                    }
                  />
                  <select
                    aria-label={translate('agentStudio.autonomy.tierMode', '档位审批方式')}
                    className="h-9 rounded border bg-background px-2"
                    value={tier.mode}
                    onChange={(event) => {
                      const mode = event.currentTarget.value
                      if (
                        mode === 'auto' ||
                        mode === 'superior' ||
                        mode === 'operator' ||
                        mode === 'forbidden'
                      ) {
                        update({
                          ...rule,
                          amountTiers: rule.amountTiers?.map((entry, at) =>
                            at === index ? { ...entry, mode } : entry
                          )
                        })
                      }
                    }}
                  >
                    <option value="auto">{translate('agentStudio.autonomy.auto', '自动')}</option>
                    <option value="superior">
                      {translate('agentStudio.autonomy.superior', '上级批准')}
                    </option>
                    <option value="operator">
                      {translate('agentStudio.autonomy.operator', '我批准')}
                    </option>
                    <option value="forbidden">
                      {translate('agentStudio.autonomy.forbidden', '禁止')}
                    </option>
                  </select>
                  <Button variant="ghost" size="sm" onClick={() => removeTier(index)}>
                    {translate('agentStudio.autonomy.removeTier', '删除档位')}
                  </Button>
                </div>
              )
            })}
            <Button
              variant="outline"
              size="sm"
              disabled={(rule.amountTiers?.length ?? 0) >= 32}
              onClick={addTier}
            >
              {translate('agentStudio.autonomy.addTier', '添加金额档位')}
            </Button>
          </div>
        ) : null}
      </fieldset>
    </details>
  )
}
