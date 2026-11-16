import type { GlobalSettings } from '../../../../shared/global-settings-types'
import {
  resolveStudioRuntimeParameters,
  StudioRuntimeParametersSchema,
  STUDIO_RUNTIME_PARAMETER_LIMITS
} from '../../../../shared/studio-runtime-parameters'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { translate } from '@/i18n/i18n'

export function DashboardSettings({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}): React.JSX.Element {
  const parameters = resolveStudioRuntimeParameters(settings.studioRuntimeParameters)
  const limit = STUDIO_RUNTIME_PARAMETER_LIMITS.ticketStaleHours
  const save = (ticketStaleHours: number) => {
    const parsed = StudioRuntimeParametersSchema.safeParse({
      ...settings.studioRuntimeParameters,
      ticketStaleHours
    })
    if (parsed.success) {
      updateSettings({ studioRuntimeParameters: parsed.data })
    }
  }
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex-1">
        <Label htmlFor="studio-ticket-stale-hours">
          {translate('agentStudio.dashboard.staleHours', '工单无活动提醒（小时）')}
        </Label>
        <p className="text-xs text-muted-foreground">
          {translate(
            'agentStudio.dashboard.staleHoursDescription',
            '已下发且仍在进行中的工单，超过此时间没有关联群活动时显示停滞；不会改变工单状态。'
          )}
        </p>
      </div>
      <Input
        id="studio-ticket-stale-hours"
        type="number"
        className="w-24"
        min={limit.min}
        max={limit.max}
        value={parameters.ticketStaleHours}
        onChange={(event) => save(event.currentTarget.valueAsNumber)}
      />
      <Button variant="outline" size="sm" onClick={() => save(limit.default)}>
        {translate('agentStudio.runtimeParameters.reset', '恢复默认')}
      </Button>
    </div>
  )
}
