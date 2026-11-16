import { NativeQuotaRecovery } from './NativeQuotaRecovery'
import { useEffect, useState } from 'react'
import { useAppStore } from '../../store'
import { resolveStudioRuntimeParameters } from '../../../../shared/studio-runtime-parameters'
import {
  nativeChatQueueScopeKey,
  nativeChatQuotaRecoverableItems,
  type NativeChatQueueSnapshot
} from '../../../../shared/native-chat-message-queue'
import { translate } from '@/i18n/i18n'
import { readManagedAgentInstances } from '../sessions/managed-agent-registry'
import { NativeChatQueueOwner } from './NativeChatQueueOwner'
import { ExternalExecutionRecovery } from './ExternalExecutionRecovery'

const REASONS = {
  quota_exhausted: '此账号额度已耗尽，消息保留在队列中，等待确认恢复。',
  folder_busy: '另一会话正在使用此工作目录，消息将继续排队。',
  external_working: '原会话仍在执行，消息将继续排队。',
  external_unknown: '原会话执行结果尚未确认，请先核对原始记录。'
} as const

/** Queue evidence stays separate from a claim that a provider is stalled or has exited. */
export function NativeChatQueueBlock({
  snapshot
}: {
  snapshot: NativeChatQueueSnapshot | null
}): React.JSX.Element | null {
  const [now, setNow] = useState(Date.now)
  const parameters = useAppStore((state) => state.settings?.studioRuntimeParameters)
  const { unknownMinutes } = resolveStudioRuntimeParameters(parameters)
  const reason = snapshot?.blockedReason
  useEffect(() => {
    if (!reason) {
      return
    }
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [reason])
  if (!snapshot || !reason || !nativeChatQuotaRecoverableItems(snapshot.items).length) {
    return null
  }
  const owner = snapshot.folderHolder
  const messageReason =
    reason === 'folder_busy' && owner?.state === 'unknown' ? 'external_unknown' : reason
  const ownerName = owner?.managedAgentId
    ? readManagedAgentInstances().find((agent) => agent.id === owner.managedAgentId)?.displayName
    : undefined
  const since = owner?.since ?? snapshot.blockedSince
  const observed = since ? Date.parse(since) : Number.NaN
  const minutes = Number.isFinite(observed)
    ? Math.max(0, Math.floor((now - observed) / 60_000))
    : null
  const queuedAt = Math.min(
    ...nativeChatQuotaRecoverableItems(snapshot.items)
      .map((item) => Date.parse(item.createdAt))
      .filter(Number.isFinite)
  )
  const waitingMinutes = Number.isFinite(queuedAt)
    ? Math.max(0, Math.floor((now - queuedAt) / 60_000))
    : null
  return (
    <div
      role="status"
      className="mx-3 rounded-t-lg border border-border bg-muted/30 px-3 py-2 text-xs"
      data-native-chat-queue-block={reason}
    >
      <p>{translate(`agentStudio.nativeQueue.block.${messageReason}`, REASONS[messageReason])}</p>
      {reason === 'quota_exhausted' ? (
        <NativeQuotaRecovery binding={snapshot.binding} resetAt={snapshot.quotaResetAt} />
      ) : null}
      {waitingMinutes !== null ? (
        <p className="mt-1 text-muted-foreground">
          {translate(
            'agentStudio.nativeQueue.block.waiting',
            '最早一条消息已排队 {{minutes}} 分钟。',
            { minutes: waitingMinutes }
          )}
        </p>
      ) : null}
      {owner ? (
        <NativeChatQueueOwner
          key={`${owner.agent}:${owner.managedAgentId}:${owner.sessionId}`}
          owner={owner}
          displayName={ownerName}
        />
      ) : null}
      {minutes !== null ? (
        <p className="mt-1 text-muted-foreground">
          {translate('agentStudio.nativeQueue.block.observed', '此状态记录于 {{minutes}} 分钟前', {
            minutes
          })}
        </p>
      ) : null}
      {reason === 'external_unknown' && minutes !== null && minutes >= unknownMinutes ? (
        <div className="mt-1 text-muted-foreground">
          {translate(
            'agentStudio.nativeQueue.block.unverifiable',
            '长时间未确认执行进展；这不表示进程已退出。'
          )}
          <ExternalExecutionRecovery
            key={`${nativeChatQueueScopeKey(snapshot)}:${snapshot.blockedSince}`}
            binding={snapshot.binding}
          />
        </div>
      ) : null}
    </div>
  )
}
