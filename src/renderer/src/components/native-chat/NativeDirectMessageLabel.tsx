import type { NativeDirectReplyDelivery } from '../../../../shared/native-chat-message-queue'
import type { StudioDirectMessageOrigin } from '../../../../shared/studio-direct-message'
import { translate } from '@/i18n/i18n'

export function NativeDirectMessageLabel({
  origin,
  outgoingReply
}: {
  origin: StudioDirectMessageOrigin
  outgoingReply?: NativeDirectReplyDelivery
}) {
  const replyStatus =
    outgoingReply?.state === 'sent'
      ? translate('agentStudio.directMessage.replyDelivered', '已送达')
      : outgoingReply?.state === 'failed'
        ? translate('agentStudio.directMessage.replyFailed', '发送失败')
        : outgoingReply?.state === 'unknown'
          ? translate('agentStudio.directMessage.unknown', '结果待确认')
          : translate('agentStudio.directMessage.queued', '排队中')
  const name = outgoingReply?.targetName ?? origin.fromName
  const label =
    outgoingReply || origin.direction === 'reply'
      ? translate('agentStudio.directMessage.reply', '私信回复')
      : origin.direction === 'notice'
        ? translate('agentStudio.directMessage.notice', '私信状态')
        : translate('agentStudio.directMessage.request', '私信')
  return (
    <span
      data-agent-direct-message={origin.dmId}
      data-agent-direct-message-direction={outgoingReply ? 'outgoing' : origin.direction}
      aria-live={outgoingReply ? 'polite' : undefined}
      className="mb-1 flex items-center gap-2 text-xs text-muted-foreground"
    >
      <span
        aria-hidden="true"
        className="flex size-5 items-center justify-center rounded-full bg-muted font-medium"
      >
        {Array.from(name)[0]}
      </span>
      {outgoingReply ? (
        <>
          {label} → {name} · {replyStatus}
          {outgoingReply.errorCode ? ` (${outgoingReply.errorCode})` : ''}
        </>
      ) : (
        <>
          {origin.direction === 'notice'
            ? translate('agentStudio.directMessage.noticeTo', '发给 {{name}} 的私信', {
                name: origin.fromName
              })
            : origin.fromName}{' '}
          · {label}
        </>
      )}
    </span>
  )
}
