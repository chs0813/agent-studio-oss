import { AsyncLocalStorage } from 'node:async_hooks'
import { normalizeBrowserAgentSessionId } from '../../../shared/structured-browser-session-env'
import type { RpcRequest } from './core'

const activeBrowserAgent = new AsyncLocalStorage<string | undefined>()

/** Only authenticated local CLI dispatch enters this scope. Attribution does not authorize calls. */
export function runWithBrowserAgentSession<T>(request: RpcRequest, dispatch: () => T): T {
  const session = request.method.startsWith('browser.')
    ? normalizeBrowserAgentSessionId(request.agentSessionId)
    : undefined
  return activeBrowserAgent.run(session, dispatch)
}

export function getActiveBrowserAgentSession(): string | undefined {
  return activeBrowserAgent.getStore()
}
