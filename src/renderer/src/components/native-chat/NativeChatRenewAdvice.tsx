import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { AgentType } from '../../../../shared/agent-status-types'
import type {
  NativeChatContextCompaction,
  NativeChatContextUsage
} from '../../../../shared/native-chat-context-usage'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { currentOccupancy } from './NativeChatContextUsageIndicator'
import type { NativeChatComposerHandle } from './native-chat-composer-types'
import {
  continuationDraft,
  findHandoffReply,
  handoffPrompt,
  renewAdviceDue,
  restoreContinuation,
  takeContinuation
} from './native-chat-renew-advice'
import { renewNativeChatSession } from './native-chat-session-renew'

/** Completed compactions seen in this session; the view is keyed by session, so it starts at 0. */
function useCompletedCompactions(compaction: NativeChatContextCompaction | null): number {
  const seen = useRef(new Set<string>())
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (compaction?.status !== 'completed') {
      return
    }
    seen.current.add(compaction.id ?? compaction.updatedAt)
    setCount(seen.current.size)
  }, [compaction])
  return count
}

/**
 * Suggests handing a long conversation over to a fresh session of the same Agent: the Agent writes
 * a short handover, the session renews (identity, settings and memory stay), and the handover waits
 * in the new session's composer for the user to send.
 */
export function NativeChatRenewAdvice({
  agent,
  managedAgentId,
  tabId,
  cwd,
  session,
  isWorking,
  composerRef
}: {
  agent: AgentType
  managedAgentId: string | null | undefined
  tabId: string
  cwd: string | null | undefined
  session: {
    messages: readonly NativeChatMessage[]
    contextUsage?: NativeChatContextUsage | null
    contextCompaction?: NativeChatContextCompaction | null
  }
  isWorking: boolean
  composerRef: RefObject<NativeChatComposerHandle | null>
}): React.JSX.Element | null {
  const compactions = useCompletedCompactions(session.contextCompaction ?? null)
  const occupancy = currentOccupancy(session.contextUsage ?? null)
  const [dismissedAt, setDismissedAt] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const handoff = isWorking ? null : findHandoffReply(session.messages)

  useEffect(() => {
    const draft = takeContinuation(tabId)
    if (draft && !composerRef.current?.replaceDraft(draft)) {
      restoreContinuation(tabId, draft)
    }
  })

  if (!managedAgentId) {
    return null
  }
  const due = renewAdviceDue({ compactions, occupancy })
  if (!handoff && (!due || dismissedAt === compactions)) {
    return null
  }

  const renew = async (): Promise<void> => {
    if (!handoff) {
      return
    }
    setBusy(true)
    setError(null)
    const renewed = await renewNativeChatSession({
      agent,
      managedAgentId,
      tabId,
      cwd,
      continuation: continuationDraft(handoff)
    })
    setBusy(false)
    if (!renewed.ok) {
      setError(renewed.reason)
    }
  }

  const reason =
    compactions > 0
      ? translate(
          'agentStudio.nativeChat.renewAdviceCompacted',
          '本会话已压缩 {{count}} 次，继续下去每次调用都更耗额度。',
          { count: compactions }
        )
      : translate(
          'agentStudio.nativeChat.renewAdviceFull',
          '本会话上下文已占 {{percent}}%，继续下去每次调用都更耗额度。',
          { percent: occupancy ?? 0 }
        )

  return (
    <div className="mx-3 mb-1 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1">
        {handoff
          ? translate(
              'agentStudio.nativeChat.renewAdviceReady',
              '交接已写好。换新会话后，交接会放进输入框，由你发送。'
            )
          : `${reason}${translate(
              'agentStudio.nativeChat.renewAdviceHint',
              '建议先让 Agent 写交接，再换同一 Agent 的新会话（设置与记忆不变）。'
            )}`}
        {error ? <span className="ml-1 text-destructive">{error}</span> : null}
      </span>
      {handoff ? (
        <Button size="sm" variant="default" disabled={busy} onClick={() => void renew()}>
          {translate('agentStudio.nativeChat.renewAdviceRenew', '换新会话并带上交接')}
        </Button>
      ) : (
        <>
          <Button
            size="sm"
            variant="default"
            disabled={isWorking}
            onClick={() => {
              composerRef.current?.replaceDraft(handoffPrompt())
              composerRef.current?.focus()
            }}
          >
            {translate('agentStudio.nativeChat.renewAdviceHandoff', '写交接')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setDismissedAt(compactions)}>
            {translate('agentStudio.nativeChat.renewAdviceLater', '稍后')}
          </Button>
        </>
      )}
    </div>
  )
}
