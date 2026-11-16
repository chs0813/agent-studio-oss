import type { RoomV2 } from '../../../../shared/room-v2-types'
import {
  ROOM_MODE_LIMITS,
  resolveRoomModeDefaults,
  type RoomModeDefaults
} from '../../../../shared/room-v2-mode-defaults'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'

export type RoomMode = NonNullable<RoomV2['mode']>
/** A Room's own limits; `null` follows the general default from Settings. */
export type RoomModeOverrides = Record<keyof RoomModeDefaults, number | null>

export function useRoomModeDefaults(): RoomModeDefaults {
  return resolveRoomModeDefaults(useAppStore((s) => s.settings?.roomDefaults))
}

/** One limit: empty follows the general default, which the placeholder shows. */
function RoomLimitInput({
  id,
  label,
  field,
  value,
  fallback,
  disabled,
  onChange
}: {
  id: string
  label: string
  field: keyof RoomModeDefaults
  value: number | null
  fallback: number
  disabled?: boolean
  onChange: (value: number | null) => void
}): React.JSX.Element {
  const { min, max } = ROOM_MODE_LIMITS[field]
  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        {label}
      </Label>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        disabled={disabled}
        value={value ?? ''}
        placeholder={translate('agentStudio.roomV2.limitDefault', '默认 {{value}}', {
          value: fallback
        })}
        onChange={(event) => {
          if (!event.target.value.trim()) {
            onChange(null)
            return
          }
          const next = Math.round(Number(event.target.value))
          if (Number.isFinite(next)) {
            onChange(Math.min(max, Math.max(min, next)))
          }
        }}
        className="h-8 w-24"
      />
    </div>
  )
}

/** 群聊 or 讨论 for one Room, with the limits that mode runs under. */
export function RoomModeSettings({
  id,
  mode,
  disabled,
  onModeChange,
  overrides,
  onOverridesChange,
  allowMentionAll,
  onAllowMentionAllChange
}: {
  id: string
  mode: RoomMode
  disabled?: boolean
  onModeChange: (mode: RoomMode) => void
  /** Limits are editable only where a handler is given. */
  overrides?: RoomModeOverrides
  onOverridesChange?: (overrides: RoomModeOverrides) => void
  allowMentionAll?: boolean
  onAllowMentionAllChange?: (value: boolean) => void
}): React.JSX.Element {
  const defaults = useRoomModeDefaults()
  const limit = (field: keyof RoomModeDefaults, label: string) =>
    overrides && onOverridesChange ? (
      <RoomLimitInput
        id={`${id}-${field}`}
        label={label}
        field={field}
        value={overrides[field]}
        fallback={defaults[field]}
        disabled={disabled}
        onChange={(value) => onOverridesChange({ ...overrides, [field]: value })}
      />
    ) : null
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <Label>{translate('agentStudio.roomV2.mode', 'Room 模式')}</Label>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={mode}
          disabled={disabled}
          onValueChange={(value) => {
            if (value === 'group' || value === 'discussion') {
              onModeChange(value)
            }
          }}
          aria-label={translate('agentStudio.roomV2.mode', 'Room 模式')}
        >
          <ToggleGroupItem value="group" data-room-mode="group">
            {translate('agentStudio.roomV2.modeGroup', '群聊模式')}
          </ToggleGroupItem>
          <ToggleGroupItem value="discussion" data-room-mode="discussion">
            {translate('agentStudio.roomV2.modeDiscussion', '讨论模式')}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <p className="text-xs text-muted-foreground">
        {mode === 'group'
          ? translate(
              'agentStudio.roomV2.modeGroupDescription',
              '你 @ 谁，谁就回复；成员在回复中 @ 其他成员，Studio 就会请对方回答并把回答送回。'
            )
          : translate(
              'agentStudio.roomV2.modeDiscussionDescription',
              '每条消息都发给所有成员，成员按轮次发言；每轮所有人回复或 (pass) 后，大家的发言一起发给每个人，进入下一轮。'
            )}
      </p>
      {mode === 'group' ? (
        <>
          {limit(
            'askLimit',
            translate(
              'agentStudio.roomV2.discussionRoundTrips',
              '你每发一条消息后，每位成员最多询问其他成员的次数'
            )
          )}
          {onAllowMentionAllChange ? (
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <Label htmlFor={`${id}-mention-all`} className="text-xs font-normal">
                  {translate('agentStudio.roomV2.allowAgentMentionAll', '允许成员 @所有人')}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {translate(
                    'agentStudio.roomV2.allowAgentMentionAllDescription',
                    '开启后，成员需要所有人各自给意见时可以 @所有人，每问一位成员计一次次数。'
                  )}
                </p>
              </div>
              <Switch
                id={`${id}-mention-all`}
                checked={allowMentionAll === true}
                disabled={disabled}
                onCheckedChange={onAllowMentionAllChange}
              />
            </div>
          ) : null}
        </>
      ) : (
        <>
          {limit(
            'discussionMaxRounds',
            translate('agentStudio.roomV2.discussionMaxRounds', '讨论最多轮数')
          )}
          {limit(
            'discussionMaxMessages',
            translate('agentStudio.roomV2.discussionMaxMessages', '讨论最多成员发言条数')
          )}
        </>
      )}
    </div>
  )
}
