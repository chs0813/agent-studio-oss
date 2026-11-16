import type { GlobalSettings } from '../../../../shared/global-settings-types'
import {
  resolveStudioRuntimeParameters,
  StudioRuntimeParametersSchema
} from '../../../../shared/studio-runtime-parameters'
import { translate } from '@/i18n/i18n'
import { Switch } from '../ui/switch'
import { Label } from '../ui/label'
import { Input } from '../ui/input'

export function StudioNotificationSettings({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}): React.JSX.Element {
  const parameters = resolveStudioRuntimeParameters(settings.studioRuntimeParameters)
  function save(changes: Partial<typeof parameters>): void {
    const parsed = StudioRuntimeParametersSchema.safeParse({
      ...settings.studioRuntimeParameters,
      ...changes
    })
    if (parsed.success) {
      updateSettings({ studioRuntimeParameters: parsed.data })
    }
  }
  return (
    <section className="space-y-4 border-t pt-4">
      <h3 className="text-sm font-medium">
        {translate('agentStudio.notifications.title', 'Studio 通知与日报')}
      </h3>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="studio-pending-notifications">
          {translate('agentStudio.pendingActions.systemNotifications', '待处理事项发送系统通知')}
        </Label>
        <Switch
          id="studio-pending-notifications"
          checked={parameters.pendingSystemNotifications}
          onCheckedChange={(pendingSystemNotifications) => save({ pendingSystemNotifications })}
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="studio-runtime-notifications">
          {translate('agentStudio.events.notify', '运行告警发送系统通知')}
        </Label>
        <Switch
          id="studio-runtime-notifications"
          checked={parameters.operations.systemNotifications}
          onCheckedChange={(systemNotifications) =>
            save({ operations: { ...parameters.operations, systemNotifications } })
          }
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="studio-digest-enabled">
          {translate('agentStudio.notifications.digestEnabled', '生成自治日报')}
        </Label>
        <Switch
          id="studio-digest-enabled"
          checked={parameters.approvalDigestEnabled}
          onCheckedChange={(approvalDigestEnabled) => save({ approvalDigestEnabled })}
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="studio-digest-time">
          {translate('agentStudio.notifications.digestTime', '日报时间（执行宿主本地时间）')}
        </Label>
        <Input
          id="studio-digest-time"
          type="time"
          className="w-32"
          value={parameters.approvalDigestTime}
          onChange={(event) => save({ approvalDigestTime: event.currentTarget.value })}
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="studio-digest-notifications">
          {translate('agentStudio.notifications.digestNotifications', '自治日报发送系统通知')}
        </Label>
        <Switch
          id="studio-digest-notifications"
          checked={parameters.approvalDigestNotifications}
          onCheckedChange={(approvalDigestNotifications) => save({ approvalDigestNotifications })}
        />
      </div>
    </section>
  )
}
