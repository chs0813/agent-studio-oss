import { useEffect, useState, type ReactNode } from 'react'
import { ensureManagedAgentCreatedSession } from '../sessions/managed-agent-open'
import { readManagedAgentInstances } from '../sessions/managed-agent-registry'
import { useAppStore } from '../../store'
import { NativeChatEmptyState } from './NativeChatEmptyState'
import type { AgentProviderSessionMetadata } from '../../../../shared/agent-session-resume'

export function ManagedCodexChatSessionGate({
  managedAgentId,
  worktreeId,
  tabId,
  sessionId,
  onProviderSession,
  children
}: {
  managedAgentId: string | null
  worktreeId: string | null
  tabId: string
  sessionId: string | null
  /** Set for a chat without a terminal tab: it follows the new session here instead. */
  onProviderSession?: (providerSession: AgentProviderSessionMetadata) => void
  children: ReactNode
}): React.JSX.Element {
  const agent = readManagedAgentInstances().find((entry) => entry.id === managedAgentId)
  const needsPreparation = agent?.system === 'codex' && agent.providerSessionLifecycle !== 'durable'
  const [readySessionId, setReadySessionId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (
      !needsPreparation ||
      !agent ||
      !worktreeId ||
      readySessionId === sessionId ||
      (readySessionId !== null && sessionId === agent.providerSession?.id)
    ) {
      return
    }
    let active = true
    void ensureManagedAgentCreatedSession(agent, worktreeId, tabId).then(
      ({ instance, createFailed }) => {
        if (!active) {
          return
        }
        if (createFailed || !instance.providerSession) {
          setError('Codex 会话恢复失败；未创建替代会话，请检查后重新打开。')
          return
        }
        if (onProviderSession) {
          onProviderSession(instance.providerSession)
        } else {
          useAppStore.getState().bindTerminalTabAgent({
            tabId,
            agent: 'codex',
            managedAgentId: instance.id,
            providerSession: instance.providerSession
          })
        }
        setReadySessionId(instance.providerSession.id)
      },
      (failure: unknown) => {
        if (active) {
          setError(failure instanceof Error ? failure.message : String(failure))
        }
      }
    )
    return () => {
      active = false
    }
  }, [agent, needsPreparation, onProviderSession, readySessionId, sessionId, tabId, worktreeId])

  if (needsPreparation && readySessionId !== sessionId) {
    return <NativeChatEmptyState kind={error ? 'error' : 'loading'} message={error ?? undefined} />
  }
  return <>{children}</>
}
