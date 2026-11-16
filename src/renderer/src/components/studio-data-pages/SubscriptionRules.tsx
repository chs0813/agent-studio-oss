import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem
} from '@/components/ui/select'
import { translate } from '@/i18n/i18n'
import {
  studioSubscriptionRulesSchema,
  type StudioSubscriptionRules
} from '../../../../shared/studio-subscriptions'
import { STUDIO_RUNTIME_PARAMETER_LIMITS } from '../../../../shared/studio-runtime-parameters'
export function SubscriptionRules({
  rules,
  onSaved
}: {
  rules: StudioSubscriptionRules
  onSaved: () => void
}): React.JSX.Element {
  const prefix = useId()
  const [threshold, setThreshold] = useState(String(rules.rotationUsedPercent))
  const [age, setAge] = useState(String(rules.quotaSnapshotMaxAgeSeconds))
  const [probe, setProbe] = useState(String(rules.quotaProbeSeconds))
  const [rotationMode, setRotationMode] = useState(rules.rotationMode)
  const [returnAt, setReturnAt] = useState(String(rules.returnUsedPercent))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const save = async () => {
    const parsed = studioSubscriptionRulesSchema.safeParse({
      rotationUsedPercent: Number(threshold),
      quotaSnapshotMaxAgeSeconds: Number(age),
      quotaProbeSeconds: Number(probe),
      rotationMode,
      returnUsedPercent: Number(returnAt)
    })
    if (!parsed.success) {
      setMessage(
        translate(
          'agentStudio.dataPages.subscriptions.invalidRules',
          'Enter values within the displayed ranges.'
        )
      )
      return
    }
    setBusy(true)
    setMessage(null)
    try {
      const current = await window.api.settings.get()
      await window.api.settings.set({
        studioRuntimeParameters: {
          ...current.studioRuntimeParameters,
          quotaProbeSeconds: parsed.data.quotaProbeSeconds,
          subscriptionRotation: {
            ...current.studioRuntimeParameters?.subscriptionRotation,
            rotationUsedPercent: parsed.data.rotationUsedPercent,
            quotaSnapshotMaxAgeSeconds: parsed.data.quotaSnapshotMaxAgeSeconds,
            rotationMode: parsed.data.rotationMode,
            returnUsedPercent: parsed.data.returnUsedPercent
          }
        }
      })
      setMessage(translate('agentStudio.dataPages.subscriptions.saved', 'Rules saved'))
      onSaved()
    } catch {
      setMessage(
        translate(
          'agentStudio.dataPages.subscriptions.saveFailed',
          'Could not save settings. Previous values are preserved.'
        )
      )
    } finally {
      setBusy(false)
    }
  }
  const fields = [
    {
      key: 'threshold',
      label: translate('agentStudio.dataPages.subscriptions.threshold', 'Rotate at used quota (%)'),
      value: threshold,
      set: setThreshold,
      limits: { min: 1, max: 100 }
    },
    {
      key: 'return',
      label: translate(
        'agentStudio.dataPages.subscriptions.returnThreshold',
        'Switch back to an earlier account below (%), 0 = never'
      ),
      value: returnAt,
      set: setReturnAt,
      limits: { min: 0, max: 100 }
    },
    {
      key: 'age',
      label: translate(
        'agentStudio.dataPages.subscriptions.maxAge',
        'Quota evidence validity (seconds)'
      ),
      value: age,
      set: setAge,
      limits: { min: 1, max: 3600 }
    },
    {
      key: 'probe',
      label: translate(
        'agentStudio.dataPages.subscriptions.probe',
        'Quota check interval (seconds)'
      ),
      value: probe,
      set: setProbe,
      limits: STUDIO_RUNTIME_PARAMETER_LIMITS.quotaProbeSeconds
    }
  ]
  return (
    <section className="space-y-4 rounded-lg border p-4">
      <h2 className="font-medium">
        {translate('agentStudio.dataPages.subscriptions.rules', 'Rotation and recovery rules')}
      </h2>
      <div className="grid gap-4 md:grid-cols-3">
        {fields.map((field) => (
          <div key={field.key} className="space-y-2">
            <Label htmlFor={`${prefix}-${field.key}`}>{field.label}</Label>
            <Input
              id={`${prefix}-${field.key}`}
              type="number"
              min={field.limits.min}
              max={field.limits.max}
              value={field.value}
              onChange={(event) => field.set(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {field.limits.min}–{field.limits.max}
            </p>
          </div>
        ))}
      </div>
      <div className="max-w-sm space-y-2">
        <Label htmlFor={`${prefix}-rotation`}>
          {translate('agentStudio.dataPages.subscriptions.rotationMode', 'Account switching')}
        </Label>
        <Select
          value={rotationMode}
          onValueChange={(value) => {
            if (value === 'manual' || value === 'automatic' || value === 'off') {
              setRotationMode(value)
            }
          }}
        >
          <SelectTrigger id={`${prefix}-rotation`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="automatic">
              {translate(
                'agentStudio.dataPages.subscriptions.rotationAutomatic',
                'Automatic: switch to the next account with headroom'
              )}
            </SelectItem>
            <SelectItem value="manual">
              {translate(
                'agentStudio.dataPages.subscriptions.rotationManual',
                'Manual: only propose a switch'
              )}
            </SelectItem>
            <SelectItem value="off">
              {translate(
                'agentStudio.dataPages.subscriptions.rotationOff',
                'Off: leave other accounts alone (another tool switches them)'
              )}
            </SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {translate(
            'agentStudio.dataPages.subscriptions.rotationOrder',
            'Accounts are tried in the order they were added; the first is preferred.'
          )}
        </p>
      </div>
      <p className="text-sm text-muted-foreground">
        {translate(
          'agentStudio.dataPages.subscriptions.automatic',
          'Wait for recovery, then continue automatically'
        )}
      </p>
      <p className="text-sm text-muted-foreground">
        {translate(
          'agentStudio.dataPages.subscriptions.boundary',
          'Keep session affinity. Rotate only at a confirmed turn boundary; cross-system handoff requires approval. Executed or uncertain requests are never resent automatically.'
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {translate(
          'agentStudio.dataPages.subscriptions.compression',
          'Compression before rotation is under evaluation and remains off.'
        )}
      </p>
      {message ? (
        <p role="status" className="text-sm">
          {message}
        </p>
      ) : null}
      <Button disabled={busy} onClick={() => void save()}>
        {translate('agentStudio.dataPages.subscriptions.save', 'Save rules')}
      </Button>
    </section>
  )
}
