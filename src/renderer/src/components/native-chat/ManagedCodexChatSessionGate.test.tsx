// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

const mockEnsure = vi.hoisted(() => vi.fn())
const mockRead = vi.hoisted(() => vi.fn())
const mockBind = vi.hoisted(() => vi.fn())

vi.mock('../sessions/managed-agent-open', () => ({
  ensureManagedAgentCreatedSession: mockEnsure
}))
vi.mock('../sessions/managed-agent-registry', () => ({
  readManagedAgentInstances: mockRead
}))
vi.mock('../../store', () => ({
  useAppStore: { getState: () => ({ bindTerminalTabAgent: mockBind }) }
}))
vi.mock('./NativeChatEmptyState', () => ({
  NativeChatEmptyState: ({ kind }: { kind: string }) => <div>{kind}</div>
}))

import { ManagedCodexChatSessionGate } from './ManagedCodexChatSessionGate'

const agent = {
  id: 'agent-1',
  system: 'codex',
  providerSessionLifecycle: 'pending_first_turn',
  providerSession: { key: 'session_id', id: 'empty-thread' }
}

describe('ManagedCodexChatSessionGate', () => {
  beforeEach(() => {
    mockRead.mockReturnValue([agent])
    mockEnsure.mockResolvedValue({
      instance: {
        ...agent,
        providerSession: { key: 'session_id', id: 'rebound-thread' }
      },
      createFailed: false
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('holds the stale chat surface until its tab points at the recovered thread', async () => {
    const props = {
      managedAgentId: 'agent-1',
      worktreeId: 'global-floating-terminal',
      tabId: 'tab-1'
    }
    const view = render(
      <ManagedCodexChatSessionGate {...props} sessionId="empty-thread">
        <div>chat composer</div>
      </ManagedCodexChatSessionGate>
    )
    expect(screen.queryByText('chat composer')).toBeNull()
    await waitFor(() =>
      expect(mockBind).toHaveBeenCalledWith({
        tabId: 'tab-1',
        agent: 'codex',
        managedAgentId: 'agent-1',
        providerSession: { key: 'session_id', id: 'rebound-thread' }
      })
    )
    expect(screen.queryByText('chat composer')).toBeNull()

    view.rerender(
      <ManagedCodexChatSessionGate {...props} sessionId="rebound-thread">
        <div>chat composer</div>
      </ManagedCodexChatSessionGate>
    )
    expect(screen.getByText('chat composer')).toBeDefined()
    expect(mockEnsure).toHaveBeenCalledTimes(1)
  })

  it('never exposes the stale composer when recovery fails', async () => {
    mockEnsure.mockResolvedValue({ instance: agent, createFailed: true })
    render(
      <ManagedCodexChatSessionGate
        managedAgentId="agent-1"
        worktreeId="global-floating-terminal"
        tabId="tab-1"
        sessionId="empty-thread"
      >
        <div>chat composer</div>
      </ManagedCodexChatSessionGate>
    )
    await waitFor(() => expect(screen.getByText('error')).toBeDefined())
    expect(screen.queryByText('chat composer')).toBeNull()
    expect(mockBind).not.toHaveBeenCalled()
  })
})
