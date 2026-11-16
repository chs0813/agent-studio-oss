import type { GlobalSettings } from '../../../../shared/global-settings-types'
import {
  resolveStudioRuntimeParameters,
  StudioRuntimeParametersSchema
} from '../../../../shared/studio-runtime-parameters'
import {
  defaultStudioOpsParameters,
  type StudioOpsParameters
} from '../../../../shared/studio-runtime-events'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Button } from '../ui/button'
import { Checkbox } from '../ui/checkbox'
import { translate } from '@/i18n/i18n'

const numbers = [
  ['workingMinutes', 'Execution inactivity (minutes)'],
  ['heldMinutes', 'Unresolved delivery (minutes)'],
  ['failureCount', 'Failure count'],
  ['failureWindowMinutes', 'Failure window (minutes)'],
  ['folderSeconds', 'Record folder waits after (seconds)'],
  ['retentionDays', 'Event retention (days)'],
  ['eventLimit', 'Maximum retained events'],
  ['frequentHours', 'Frequent inspection interval (hours)'],
  ['dailyHours', 'Daily inspection interval (hours)'],
  ['weeklyDays', 'Weekly inspection interval (days)'],
  ['healthyDays', 'Healthy days before weekly inspection'],
  ['unhealthyRuns', 'Problematic runs before frequent inspection']
] as const

export function RuntimeEventSettings({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}) {
  const parameters = resolveStudioRuntimeParameters(settings.studioRuntimeParameters).operations
  const save = (changes: Partial<StudioOpsParameters>) => {
    const parsed = StudioRuntimeParametersSchema.safeParse({
      ...settings.studioRuntimeParameters,
      operations: { ...parameters, ...changes }
    })
    if (parsed.success) {
      updateSettings({ studioRuntimeParameters: parsed.data })
    }
  }
  return (
    <details className="space-y-3 rounded border p-3">
      <summary className="cursor-pointer text-sm font-medium">
        {translate('agentStudio.events.settings.title', 'Runtime events and inspection')}
      </summary>
      {numbers.map(([key, label]) => (
        <div key={key} className="flex items-center justify-between gap-3">
          <Label htmlFor={`ops-${key}`}>
            {translate(`agentStudio.events.settings.${key}`, label)}
          </Label>
          <Input
            className="w-28"
            id={`ops-${key}`}
            type="number"
            min={1}
            value={parameters[key]}
            onChange={(event) => save({ [key]: event.currentTarget.valueAsNumber })}
          />
        </div>
      ))}
      <Label htmlFor="ops-frequency">
        {translate('agentStudio.events.frequency.label', 'Inspection frequency')}
      </Label>
      <select
        id="ops-frequency"
        className="rounded border bg-background p-2 text-sm"
        value={parameters.inspectionFrequency}
        onChange={(event) => {
          const value = event.currentTarget.value
          if (
            value === 'adaptive' ||
            value === 'four_hourly' ||
            value === 'daily' ||
            value === 'weekly'
          ) {
            save({ inspectionFrequency: value })
          }
        }}
      >
        {(['adaptive', 'four_hourly', 'daily', 'weekly'] as const).map((value) => (
          <option key={value} value={value}>
            {translate(`agentStudio.events.frequency.${value}`, value)}
          </option>
        ))}
      </select>
      <div className="flex items-center gap-2">
        <Checkbox
          id="ops-autoRepairTicket"
          checked={parameters.autoRepairTicket}
          onCheckedChange={(value) => save({ autoRepairTicket: value === true })}
        />
        <Label htmlFor="ops-autoRepairTicket">
          {translate(
            'agentStudio.events.autoRepair',
            'Automatically create a development repair ticket (may use model quota)'
          )}
        </Label>
      </div>
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          save({
            ...defaultStudioOpsParameters(),
            systemNotifications: parameters.systemNotifications
          })
        }
      >
        {translate('agentStudio.runtimeParameters.reset', 'Reset defaults')}
      </Button>
    </details>
  )
}
