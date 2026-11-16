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

const fields = [
  [
    'discussionExtensionMaxRounds',
    '单次批准加轮上限',
    '主持人只能为尚未解决的事项申请加轮；批准后才继续。'
  ],
  [
    'discussionApprovalHours',
    '讨论加轮审批超时（小时）',
    '超时后不再加轮，由主持人将未决分歧写入报告。'
  ],
  ['notificationDedupMinutes', '通知去重间隔（分钟）', '同一事项在此间隔内只提醒一次。'],
  ['notificationBatchSeconds', '通知合并等待（秒）', '此时间内到达的新事项合并为一条提示。'],
  [
    'pendingOverdueMinutes',
    '待处理超时提醒（分钟）',
    '超过此时间高亮；去重间隔结束后最多再提醒一次。'
  ],
  ['pendingToastSeconds', '待处理提示停留（秒）', '前台提示自动收起，不抢焦点。']
] as const

export function PendingActionsSettings({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}): React.JSX.Element {
  const parameters = resolveStudioRuntimeParameters(settings.studioRuntimeParameters)
  const save = (key: keyof typeof parameters, value: number | boolean): void => {
    const parsed = StudioRuntimeParametersSchema.safeParse({
      ...settings.studioRuntimeParameters,
      [key]: value
    })
    if (parsed.success) {
      updateSettings({ studioRuntimeParameters: parsed.data })
    }
  }
  return (
    <div className="space-y-3" data-pending-action-settings>
      {fields.map(([key, title, description]) => {
        const limits = STUDIO_RUNTIME_PARAMETER_LIMITS[key]
        return (
          <div key={key} className="flex items-center justify-between gap-3">
            <div className="flex-1">
              <Label htmlFor={`studio-${key}`}>
                {translate(`agentStudio.pendingActions.${key}`, title)}
              </Label>
              <p className="text-xs text-muted-foreground">
                {translate(`agentStudio.pendingActions.${key}Description`, description)}
              </p>
            </div>
            <Input
              id={`studio-${key}`}
              type="number"
              className="w-24"
              min={limits.min}
              max={limits.max}
              value={parameters[key]}
              onChange={(event) => save(key, event.currentTarget.valueAsNumber)}
            />
            <Button variant="outline" size="sm" onClick={() => save(key, limits.default)}>
              {translate('agentStudio.runtimeParameters.reset', '恢复默认')}
            </Button>
          </div>
        )
      })}
    </div>
  )
}
