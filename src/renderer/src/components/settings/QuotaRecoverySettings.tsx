import type { GlobalSettings } from '../../../../shared/global-settings-types'
import {
  resolveStudioRuntimeParameters,
  STUDIO_RUNTIME_PARAMETER_LIMITS,
  StudioRuntimeParametersSchema
} from '../../../../shared/studio-runtime-parameters'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { translate } from '@/i18n/i18n'
import { SearchableSetting } from './SearchableSetting'

export function QuotaRecoverySettings({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}): React.JSX.Element {
  const saved = settings.studioRuntimeParameters ?? {}
  const parameters = resolveStudioRuntimeParameters(saved)
  const limit = STUDIO_RUNTIME_PARAMETER_LIMITS.quotaProbeSeconds
  const title = translate('agentStudio.runtimeParameters.quotaMode', '额度恢复')
  function save(update: unknown) {
    const parsed = StudioRuntimeParametersSchema.safeParse(update)
    if (parsed.success) {
      updateSettings({ studioRuntimeParameters: parsed.data })
    }
  }
  return (
    <SearchableSetting
      title={title}
      keywords={[translate('agentStudio.runtimeParameters.title', '运行参数')]}
    >
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">
          {translate(
            'agentStudio.runtimeParameters.quotaSupport',
            '当前已接入 Claude 额度探测；其他系统尚未支持，不会因 Claude 的额度状态暂停或重发。'
          )}
        </p>
        <div className="flex items-center gap-3">
          <Label htmlFor="studio-quota-frequency" className="flex-1">
            {translate('agentStudio.runtimeParameters.quotaFrequency', '自动恢复检查间隔（秒）')}
          </Label>
          <Input
            id="studio-quota-frequency"
            type="number"
            className="w-24"
            min={limit.min}
            max={limit.max}
            value={parameters.quotaProbeSeconds}
            onChange={(event) =>
              save({ ...saved, quotaProbeSeconds: event.currentTarget.valueAsNumber })
            }
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => save({ ...saved, quotaProbeSeconds: limit.default })}
          >
            {translate('agentStudio.runtimeParameters.reset', '恢复默认')}
          </Button>
        </div>
      </div>
    </SearchableSetting>
  )
}
