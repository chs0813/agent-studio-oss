import type React from 'react'
import type { GlobalSettings } from '../../../../shared/global-settings-types'
import {
  ROOM_MODE_LIMITS,
  resolveRoomModeDefaults,
  type RoomModeDefaults
} from '../../../../shared/room-v2-mode-defaults'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { SearchableSetting } from './SearchableSetting'
import { SettingsSubsectionHeader } from './SettingsFormControls'
import { translate } from '@/i18n/i18n'

type RoomDefaultsSectionProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

/** General Room limits; each Room's settings can override them. */
export function RoomDefaultsSection({
  settings,
  updateSettings
}: RoomDefaultsSectionProps): React.JSX.Element {
  const defaults = resolveRoomModeDefaults(settings.roomDefaults)
  const rows: { field: keyof RoomModeDefaults; title: string; description: string }[] = [
    {
      field: 'discussionMaxRounds',
      title: translate('agentStudio.roomDefaults.maxRounds', '讨论模式：最多轮数'),
      description: translate(
        'agentStudio.roomDefaults.maxRoundsDescription',
        '讨论进行到这个轮数就自动结束。'
      )
    },
    {
      field: 'discussionMaxMessages',
      title: translate('agentStudio.roomDefaults.maxMessages', '讨论模式：最多成员发言条数'),
      description: translate(
        'agentStudio.roomDefaults.maxMessagesDescription',
        '一次讨论里成员的发言（不含 pass）达到这个条数，本轮结束后讨论就结束。'
      )
    },
    {
      field: 'askLimit',
      title: translate('agentStudio.roomDefaults.askLimit', '群聊模式：每位成员最多 @ 询问次数'),
      description: translate(
        'agentStudio.roomDefaults.askLimitDescription',
        '你每发一条消息后，每位成员最多询问其他成员的次数。'
      )
    }
  ]
  return (
    <section className="space-y-4">
      <SettingsSubsectionHeader
        title={translate('agentStudio.roomDefaults.title', 'Room 通用设置')}
        description={translate(
          'agentStudio.roomDefaults.description',
          '所有 Room 默认使用这些上限；单个 Room 可以在它的设置里另外指定。'
        )}
      />
      {rows.map(({ field, title, description }) => {
        const { min, max } = ROOM_MODE_LIMITS[field]
        return (
          <SearchableSetting
            key={field}
            title={title}
            description={description}
            keywords={['room', 'discussion', '讨论', '群聊']}
            className="flex items-center justify-between gap-4 py-2"
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <Label htmlFor={`room-defaults-${field}`}>{title}</Label>
              <p className="text-xs text-muted-foreground">{description}</p>
            </div>
            <Input
              id={`room-defaults-${field}`}
              type="number"
              min={min}
              max={max}
              value={defaults[field]}
              onChange={(event) => {
                const next = Math.round(Number(event.target.value))
                if (event.target.value.trim() && Number.isFinite(next)) {
                  updateSettings({
                    roomDefaults: {
                      ...settings.roomDefaults,
                      [field]: Math.min(max, Math.max(min, next))
                    }
                  })
                }
              }}
              className="h-8 w-24"
            />
          </SearchableSetting>
        )
      })}
    </section>
  )
}
