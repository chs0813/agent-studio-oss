// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NativeChatQueueOwner } from './NativeChatQueueOwner'

const openSession = vi.hoisted(() => vi.fn())
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
vi.mock('../sessions/agent-chat-session', () => ({ openAgentChatSession: openSession }))
vi.mock('../sessions/managed-agent-registry', () => ({
  readManagedAgentInstances: () => [
    { id: 'owner', providerSession: { key: 'session_id', id: 'different-private-session' } }
  ]
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('passes the exact blocking session to the shared opener for Room or private routing', () => {
  render(
    <NativeChatQueueOwner
      owner={{
        agent: 'claude',
        managedAgentId: 'owner',
        sessionId: 'actual-owner-session',
        cwd: '/work',
        since: '2026-10-30T10:00:00Z'
      }}
      displayName="Engineer"
    />
  )
  fireEvent.click(screen.getByText('查看占用会话'))
  expect(openSession).toHaveBeenCalledWith(
    expect.objectContaining({
      agent: 'claude',
      managedAgentId: 'owner',
      cwd: '/work',
      providerSession: { key: 'session_id', id: 'actual-owner-session' }
    })
  )
})
