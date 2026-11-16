import type { GlobalSettings } from '../../../../shared/global-settings-types'
import {
  resolveStudioRuntimeParameters,
  StudioRuntimeParametersSchema
} from '../../../../shared/studio-runtime-parameters'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { translate } from '@/i18n/i18n'

export function EaselUpstreamSettings({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}) {
  const parameters = resolveStudioRuntimeParameters(settings.studioRuntimeParameters)
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <Label htmlFor="easel-upstream-hours">
          {translate('agentStudio.easelUpstream.hours', 'Easel 上游只读检查间隔（小时）')}
        </Label>
        <p className="text-xs text-muted-foreground">
          {translate(
            'agentStudio.easelUpstream.description',
            '默认每周检查；发现变化时创建复核工单，不自动更新内置文件。'
          )}
        </p>
      </div>
      <Input
        id="easel-upstream-hours"
        type="number"
        min={1}
        max={8760}
        className="w-24"
        value={parameters.easelUpstreamCheckHours}
        onChange={(event) => {
          const parsed = StudioRuntimeParametersSchema.safeParse({
            ...settings.studioRuntimeParameters,
            easelUpstreamCheckHours: event.currentTarget.valueAsNumber
          })
          if (parsed.success) {
            updateSettings({ studioRuntimeParameters: parsed.data })
          }
        }}
      />
    </div>
  )
}
