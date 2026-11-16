import { RuntimeEventSettings } from './RuntimeEventSettings'
import type { GlobalSettings } from '../../../../shared/global-settings-types'
import {
  STUDIO_RUNTIME_PARAMETER_LIMITS,
  StudioRuntimeParametersSchema,
  resolveStudioRuntimeParameters
} from '../../../../shared/studio-runtime-parameters'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { translate } from '@/i18n/i18n'
import { SettingsSubsectionHeader } from './SettingsFormControls'
import { SearchableSetting } from './SearchableSetting'
import { PendingActionsSettings } from './PendingActionsSettings'
import { DashboardSettings } from './DashboardSettings'

export function StudioRuntimeParametersSection({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}): React.JSX.Element {
  const parameters = resolveStudioRuntimeParameters(settings.studioRuntimeParameters)
  const limit = STUDIO_RUNTIME_PARAMETER_LIMITS.unknownMinutes
  const title = translate(
    'agentStudio.runtimeParameters.unknownMinutes',
    '执行状态未确认提醒（分钟）'
  )
  function save(
    value: number,
    key: 'unknownMinutes' | 'n8nCallbackRecoveryLimit' = 'unknownMinutes'
  ) {
    const parsed = StudioRuntimeParametersSchema.safeParse({
      ...settings.studioRuntimeParameters,
      [key]: value
    })
    if (parsed.success) {
      updateSettings({ studioRuntimeParameters: parsed.data })
    }
  }
  return (
    <section className="space-y-4">
      <SettingsSubsectionHeader
        title={translate('agentStudio.runtimeParameters.title', '运行参数')}
        description={translate(
          'agentStudio.runtimeParameters.description',
          '调整后从下一次状态判定开始生效，不会打断正在执行的回合。'
        )}
      />
      <SearchableSetting
        id="studio-runtime-parameters"
        title={title}
        keywords={[translate('agentStudio.runtimeParameters.title', '运行参数')]}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <Label htmlFor="studio-unknown-minutes">{title}</Label>
            <p className="text-xs text-muted-foreground">
              {translate(
                'agentStudio.runtimeParameters.unknownDescription',
                '超过此时间仍无法核实进展时显示提醒；不会认定进程退出或自动取消消息。'
              )}
            </p>
          </div>
          <Input
            id="studio-unknown-minutes"
            type="number"
            className="w-24"
            min={limit.min}
            max={limit.max}
            value={parameters.unknownMinutes}
            onChange={(event) => save(event.currentTarget.valueAsNumber)}
          />
          <Button variant="outline" size="sm" onClick={() => save(limit.default)}>
            {translate('agentStudio.runtimeParameters.reset', '恢复默认')}
          </Button>
        </div>
      </SearchableSetting>
      <SearchableSetting
        id="studio-n8n-callback-recovery"
        title={translate(
          'agentStudio.runtimeParameters.n8nCallbackRecoveryLimit',
          'n8n 启动恢复核验上限'
        )}
        keywords={['n8n', 'callback']}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <Label htmlFor="studio-n8n-recovery-limit">
              {translate(
                'agentStudio.runtimeParameters.n8nCallbackRecoveryLimit',
                'n8n 启动恢复核验上限'
              )}
            </Label>
            <p className="text-xs text-muted-foreground">
              {translate(
                'agentStudio.runtimeParameters.n8nCallbackRecoveryDescription',
                '每次启动最多核实这些旧执行；未核实或失联的任务保留恢复，不认定完成。'
              )}
            </p>
          </div>
          <Input
            id="studio-n8n-recovery-limit"
            type="number"
            className="w-24"
            min={STUDIO_RUNTIME_PARAMETER_LIMITS.n8nCallbackRecoveryLimit.min}
            max={STUDIO_RUNTIME_PARAMETER_LIMITS.n8nCallbackRecoveryLimit.max}
            value={parameters.n8nCallbackRecoveryLimit}
            onChange={(event) =>
              save(event.currentTarget.valueAsNumber, 'n8nCallbackRecoveryLimit')
            }
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              save(
                STUDIO_RUNTIME_PARAMETER_LIMITS.n8nCallbackRecoveryLimit.default,
                'n8nCallbackRecoveryLimit'
              )
            }
          >
            {translate('agentStudio.runtimeParameters.reset', '恢复默认')}
          </Button>
        </div>
      </SearchableSetting>
      <PendingActionsSettings settings={settings} updateSettings={updateSettings} />
      <DashboardSettings settings={settings} updateSettings={updateSettings} />
      <RuntimeEventSettings settings={settings} updateSettings={updateSettings} />
    </section>
  )
}
