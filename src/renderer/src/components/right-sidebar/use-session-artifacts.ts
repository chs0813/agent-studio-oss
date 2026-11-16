import { useEffect, useMemo, useState } from 'react'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import type {
  SessionArtifactQueryRequest,
  SessionArtifactQueryResult
} from '../../../../shared/agent-studio/session-artifact-query'

export function sessionArtifactRequest(
  tab: Pick<TerminalTab, 'id' | 'managedAgentId' | 'launchAgent' | 'worktreeId'> & {
    initialProviderSession?: { id: string }
  }
): SessionArtifactQueryRequest | null {
  const provider = tab.launchAgent
  if (
    !tab.managedAgentId ||
    !tab.initialProviderSession?.id ||
    tab.worktreeId !== 'global-floating-terminal'
  ) {
    return null
  }
  if (
    provider !== 'claude' &&
    provider !== 'codex' &&
    provider !== 'grok' &&
    provider !== 'hermes' &&
    provider !== 'openclaw'
  ) {
    return null
  }
  return {
    schemaVersion: 1,
    managedAgentId: tab.managedAgentId,
    tabId: tab.id,
    provider,
    providerSessionId: tab.initialProviderSession.id
  }
}

type QueryState =
  | { key: string; phase: 'loading' | 'unavailable' | 'error' }
  | { key: string; phase: 'resolved'; result: SessionArtifactQueryResult }

export function useSessionArtifacts(tab: TerminalTab) {
  const { id, managedAgentId, launchAgent, worktreeId, initialProviderSession } = tab
  const sessionId = initialProviderSession?.id
  const request = useMemo(
    () =>
      sessionArtifactRequest({
        id,
        managedAgentId,
        launchAgent,
        worktreeId,
        initialProviderSession: sessionId ? { id: sessionId } : undefined
      }),
    [id, managedAgentId, launchAgent, worktreeId, sessionId]
  )
  const key = JSON.stringify(request)
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<QueryState>({ key: '', phase: 'loading' })
  useEffect(() => {
    let cancelled = false
    if (!request) {
      return
    }
    const query = window.api?.taskBus?.listSessionArtifacts
    if (!query) {
      setState({ key, phase: 'unavailable' })
      return
    }
    setState({ key, phase: 'loading' })
    void Promise.resolve()
      .then(() => query(request))
      .then((result) => {
        if (cancelled) {
          return
        }
        if (
          (result.status === 'ready' || result.status === 'empty') &&
          (result.binding.managedAgentId !== request.managedAgentId ||
            result.binding.tabId !== request.tabId ||
            result.binding.provider !== request.provider ||
            result.binding.providerSessionId !== request.providerSessionId)
        ) {
          setState({ key, phase: 'error' })
          return
        }
        setState({ key, phase: 'resolved', result })
      })
      .catch(() => {
        if (!cancelled) {
          setState({ key, phase: 'error' })
        }
      })
    return () => {
      cancelled = true
    }
  }, [request, key, revision])
  return {
    request,
    state: state.key === key ? state : { key, phase: 'loading' as const },
    refresh: () => setRevision((value) => value + 1)
  }
}
