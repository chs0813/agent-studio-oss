import { afterEach, expect, it, vi } from 'vitest'
import { BrowserAgentActivity } from './browser-agent-activity'
import { BROWSER_AGENT_ACTIVITY_CHANNEL } from '../../shared/browser-agent-activity-contract'

afterEach(() => vi.useRealTimers())

it('attributes each command and the final idle notification to its own chat', () => {
  vi.useFakeTimers()
  const send = vi.fn()
  const renderer = { send, isDestroyed: () => false }
  const activity = new BrowserAgentActivity(() => renderer)
  const page = { browserPageId: 'page', worktreeId: 'workspace' }

  activity.beginCommand({ ...page, agentSessionId: 'chat-a' })()
  vi.advanceTimersByTime(10_000)
  const finish = activity.beginCommand({ ...page, agentSessionId: 'chat-b' })
  vi.advanceTimersByTime(20_000)
  expect(send.mock.calls).toEqual([
    [BROWSER_AGENT_ACTIVITY_CHANNEL, { ...page, agentSessionId: 'chat-a', active: true }],
    [BROWSER_AGENT_ACTIVITY_CHANNEL, { ...page, agentSessionId: 'chat-b', active: true }]
  ])
  finish()
  vi.advanceTimersByTime(20_000)
  expect(send).toHaveBeenLastCalledWith(BROWSER_AGENT_ACTIVITY_CHANNEL, {
    ...page,
    agentSessionId: 'chat-b',
    active: false
  })
})
