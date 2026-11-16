import { useEffect, useState } from 'react'
import { translate } from '@/i18n/i18n'
import type { NativeSessionBinding } from '../../../../shared/native-session-adapter-types'
import {
  isNativeChatPermissionOption,
  NativeChatPermissionPicker
} from '../native-chat/NativeChatPermissionPicker'
import { NativeChatSessionOptionPickers } from '../native-chat/NativeChatSessionOptionPickers'
import { useNativeChatProviderControls } from '../native-chat/use-native-chat-provider-controls'

/**
 * A member's model and permissions in this Room, with the same pickers as the private chat. They
 * act on the member's own session in this Room only; the private chat and other Rooms keep theirs.
 */
export function RoomMemberSessionControls({
  roomId,
  agentId,
  isWorking
}: {
  roomId: string
  agentId: string
  isWorking: boolean
}): React.JSX.Element {
  const [binding, setBinding] = useState<NativeSessionBinding | null | undefined>(undefined)
  useEffect(() => {
    let active = true
    setBinding(undefined)
    void window.api.roomV2.memberSession(roomId, agentId).then(
      (next) => active && setBinding(next),
      () => active && setBinding(null)
    )
    return () => {
      active = false
    }
  }, [roomId, agentId])
  const controls = useNativeChatProviderControls(binding ?? null)
  if (binding === undefined) {
    return <p className="text-[11px] text-muted-foreground">…</p>
  }
  if (!binding) {
    return (
      <p className="text-[11px] text-muted-foreground" data-room-member-session-pending>
        {translate(
          'agentStudio.roomV2.memberSessionPending',
          '成员在本群第一次发言后，才能查看和设置它在本群用的模型与权限。'
        )}
      </p>
    )
  }
  const options = controls.snapshot?.options ?? []
  return (
    <div className="grid min-w-0 gap-1.5" data-room-member-session={agentId}>
      {/* Why: a narrow side pane must not let a long model or permission name push the row out;
          every picker, including the ones grouped inside the model pickers, wraps onto its own line
          and truncates inside the pane. */}
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1 [&_button]:min-w-0 [&_button]:max-w-full [&_button_span]:truncate [&_div]:flex-wrap">
        <NativeChatSessionOptionPickers
          surface={controls.surface}
          snapshot={options.filter((option) => !isNativeChatPermissionOption(option))}
          isWorking={isWorking}
        />
        <NativeChatPermissionPicker
          surface={controls.surface}
          snapshot={options}
          isWorking={isWorking}
        />
      </div>
      <p className="text-[11px] text-muted-foreground">
        {controls.error ??
          (controls.snapshot
            ? translate('agentStudio.roomV2.memberSessionScope', '只影响本群；私聊和其他群不变。')
            : translate('agentStudio.roomV2.memberSessionLoading', '正在读取模型与权限…'))}
      </p>
    </div>
  )
}
