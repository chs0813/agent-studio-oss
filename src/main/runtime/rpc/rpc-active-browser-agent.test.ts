import { expect, it } from 'vitest'
import {
  getActiveBrowserAgentSession,
  runWithBrowserAgentSession
} from './rpc-active-browser-agent'

it('isolates concurrent browser calls and ignores identity on other methods', async () => {
  const request = { id: 'req', authToken: 'fixture' }
  const inspect = async () => {
    await Promise.resolve()
    return getActiveBrowserAgentSession()
  }

  await expect(
    Promise.all([
      runWithBrowserAgentSession(
        { ...request, method: 'browser.tabCreate', agentSessionId: 'a' },
        inspect
      ),
      runWithBrowserAgentSession(
        { ...request, method: 'browser.goto', agentSessionId: 'b' },
        inspect
      ),
      runWithBrowserAgentSession(
        { ...request, method: 'terminal.list', agentSessionId: 'a' },
        inspect
      ),
      runWithBrowserAgentSession(
        { ...request, method: 'browser.click', agentSessionId: 'a\n' },
        inspect
      ),
      inspect()
    ])
  ).resolves.toEqual(['a', 'b', undefined, undefined, undefined])
})
