import { useState } from 'react'
import type { RoomV2UndeliveredMessage } from '../../../../shared/room-v2-api-types'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { translate } from '@/i18n/i18n'

/** Marks a resend so the timeline shows which message it replaces. */
export function roomResendBody(message: RoomV2UndeliveredMessage, body: string): string {
  return `${translate('agentStudio.roomV2.resendPrefix', '（补发第 {{sequence}} 条）', {
    sequence: message.sequence
  })}\n${body.trim()}`
}

function resendBlockerText(reason: string, name: string): string {
  if (reason === 'room_native_member_busy') {
    return translate(
      'agentStudio.roomV2.resendBlocked.busy',
      '{{name}} 正在处理上一条消息，请稍后再重新发送。',
      { name }
    )
  }
  if (reason === 'room_native_owner_unavailable') {
    return translate(
      'agentStudio.roomV2.resendBlocked.notReady',
      '{{name}} 的会话还没准备好，请稍后再重新发送。',
      { name }
    )
  }
  return translate(
    'agentStudio.roomV2.resendBlocked.other',
    '暂时无法重新发送给 {{name}}（{{reason}}）。请在成员设置里检查其会话状态。',
    { name, reason }
  )
}

/**
 * Resend, edit-then-resend or cancel a message that never reached one member.
 * A resend is always a new message with a new deadline; the original is never replayed.
 */
export function RoomUndeliveredMessageActions({
  roomId,
  message,
  agentName,
  onResend,
  onResolved
}: {
  roomId: string
  message: RoomV2UndeliveredMessage
  agentName: string
  onResend: (agentId: string, body: string) => Promise<void>
  onResolved: () => void
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(message.body)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (outcome: 'resent' | 'cancelled', body?: string): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      if (outcome === 'resent' && body !== undefined) {
        // Why first: a resend goes through the same path that failed; say why it cannot
        // work now instead of failing again and leaving a second undelivered copy.
        const blocker = await window.api.roomV2.checkResendable({
          roomId,
          agentId: message.agentId
        })
        if (blocker) {
          setError(resendBlockerText(blocker, agentName))
          return
        }
        await onResend(message.agentId, roomResendBody(message, body))
      }
      await window.api.roomV2.resolveUndelivered({
        roomId,
        attentionId: message.attentionId,
        outcome
      })
      onResolved()
    } catch {
      setError(translate('agentStudio.roomV2.undeliveredActionFailed', '操作未完成，请重试。'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2 space-y-1.5">
      <p className="text-muted-foreground">
        {translate('agentStudio.roomV2.undeliveredTo', '未送达：{{name}} · 第 {{sequence}} 条', {
          name: agentName,
          sequence: message.sequence
        })}
      </p>
      {message.reason === 'room_native_tool_reconnect_required' ? (
        <p>
          {translate(
            'agentStudio.roomV2.reason.permission_reconnect',
            '工具权限已变更，需要重新连接会话'
          )}
        </p>
      ) : null}
      {editing ? (
        <Textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="min-h-16 text-xs"
          aria-label={translate('agentStudio.roomV2.undeliveredEditLabel', '修改要重发的内容')}
        />
      ) : (
        <p className="scrollbar-sleek max-h-20 overflow-y-auto break-words rounded border bg-background/60 p-2 text-foreground">
          {message.body}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        {editing ? (
          <Button
            variant="secondary"
            size="xs"
            disabled={busy || !text.trim()}
            onClick={() => void run('resent', text)}
          >
            {translate('agentStudio.roomV2.undeliveredSendEdited', '发送修改后的内容')}
          </Button>
        ) : (
          <>
            <Button
              variant="secondary"
              size="xs"
              disabled={busy}
              onClick={() => void run('resent', message.body)}
            >
              {translate('agentStudio.roomV2.undeliveredResend', '重新发送')}
            </Button>
            <Button variant="outline" size="xs" disabled={busy} onClick={() => setEditing(true)}>
              {translate('agentStudio.roomV2.undeliveredEdit', '修改后重发')}
            </Button>
          </>
        )}
        <Button
          variant="ghost"
          size="xs"
          disabled={busy}
          onClick={() => (editing ? setEditing(false) : void run('cancelled'))}
        >
          {editing
            ? translate('agentStudio.roomV2.undeliveredBack', '返回')
            : translate('agentStudio.roomV2.undeliveredCancel', '取消投递')}
        </Button>
      </div>
      {error ? <p className="text-destructive">{error}</p> : null}
    </div>
  )
}
