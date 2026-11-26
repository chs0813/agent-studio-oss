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

export function DirectMessageSettings({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}) {
  const parameters = resolveStudioRuntimeParameters(settings.studioRuntimeParameters)
  const limit = STUDIO_RUNTIME_PARAMETER_LIMITS.directMessageHourlyLimit
  const save = (directMessageHourlyLimit: number) => {
    const parsed = StudioRuntimeParametersSchema.safeParse({
      ...settings.studioRuntimeParameters,
      directMessageHourlyLimit
    })
    if (parsed.success) {
      updateSettings({ studioRuntimeParameters: parsed.data })
    }
  }
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex-1">
        <Label htmlFor="studio-dm-limit">
          {translate('agentStudio.directMessage.limit', '每对 Agent 每小时私信上限')}
        </Label>
        <p className="text-xs text-muted-foreground">
          {translate(
            'agentStudio.directMessage.limitDescription',
            '每条请求最多自动回信一次；超过上限需你批准。经理与本部门成员之间的私信不计上限。'
          )}
        </p>
      </div>
      <Input
        id="studio-dm-limit"
        type="number"
        className="w-24"
        min={limit.min}
        max={limit.max}
        value={parameters.directMessageHourlyLimit}
        onChange={(event) => save(event.currentTarget.valueAsNumber)}
      />
      <Button variant="outline" size="sm" onClick={() => save(limit.default)}>
        {translate('agentStudio.runtimeParameters.reset', '恢复默认')}
      </Button>
    </div>
  )
}
