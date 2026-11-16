// @vitest-environment happy-dom

import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import type { AgentType } from '../../../../shared/agent-status-types'
import { useNativeChatProviderComposerSend } from './use-native-chat-provider-composer-send'

const renew = vi.hoisted(() => vi.fn())
vi.mock('./native-chat-session-renew', () => ({ renewNativeChatSession: renew }))
vi.mock('../../store', () => ({
  useAppStore: { getState: () => ({ clearNativeChatLaunchDraft: vi.fn() }) }
}))

function useHarness(agent: AgentType, initialDraft: string) {
  const [draft, setDraft] = useState(initialDraft)
  const [notice, setNotice] = useState<string | null>(null)
  const provider = useNativeChatProviderComposerSend({
    enabled: true,
    agent,
    sessionId: 'session-1',
    managedAgentId: 'managed-1',
    cwd: '/tmp/work',
    terminalTabId: 'tab-1',
    draft,
    attachmentCount: 0,
    setDraft,
    setCaret: vi.fn(),
    setHistory: vi.fn(),
    setNotice,
    clearSkillOrigin: vi.fn()
  })
  return { draft, notice, provider }
}

describe('provider chat slash commands', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    renew.mockReset()
  })

  it('starts a fresh session for /clear instead of sending it to the model', async () => {
    renew.mockResolvedValue({ ok: true })
    const send = vi.fn()
    vi.stubGlobal('api', { nativeChat: { send, runCommand: vi.fn() } })
    const { result } = renderHook(() => useHarness('claude', '/clear'))
    act(() => result.current.provider.send())
    await waitFor(() => expect(result.current.provider.sending).toBe(false))
    expect(renew).toHaveBeenCalledWith(
      expect.objectContaining({ agent: 'claude', managedAgentId: 'managed-1', tabId: 'tab-1' })
    )
    expect(send).not.toHaveBeenCalled()
    expect(result.current.draft).toBe('')
  })

  it('keeps the draft and says why when the session cannot be renewed', async () => {
    renew.mockResolvedValue({ ok: false, reason: 'native_session_renew_requires_managed_agent' })
    const send = vi.fn()
    vi.stubGlobal('api', { nativeChat: { send, runCommand: vi.fn() } })
    const { result } = renderHook(() => useHarness('hermes', '/clear'))
    act(() => result.current.provider.send())
    await waitFor(() => expect(result.current.provider.sending).toBe(false))
    // Words the reader can act on, never the internal reason code.
    expect(result.current.notice).toContain('not tied to an Agent')
    expect(result.current.notice).not.toContain('native_session_renew')
    expect(result.current.draft).toBe('/clear')
    expect(send).not.toHaveBeenCalled()
  })

  it('runs a host command through the adapter and never as prose', async () => {
    const send = vi.fn()
    const runCommand = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('api', { nativeChat: { send, runCommand } })
    const { result } = renderHook(() => useHarness('codex', '/compact'))
    act(() => result.current.provider.send())
    await waitFor(() => expect(result.current.provider.sending).toBe(false))
    expect(runCommand).toHaveBeenCalledWith(
      expect.objectContaining({ agent: 'codex', sessionId: 'session-1' }),
      'compact',
      undefined
    )
    expect(send).not.toHaveBeenCalled()
    expect(result.current.draft).toBe('')
  })

  it('tells the user a terminal-only command is unavailable and keeps the draft', async () => {
    const send = vi.fn()
    const runCommand = vi.fn().mockRejectedValue(new Error('native_session_command_unsupported'))
    vi.stubGlobal('api', { nativeChat: { send, runCommand } })
    const { result } = renderHook(() => useHarness('codex', '/vim'))
    act(() => result.current.provider.send())
    await waitFor(() => expect(result.current.provider.sending).toBe(false))
    expect(result.current.notice).toContain('/vim')
    expect(result.current.draft).toBe('/vim')
    expect(send).not.toHaveBeenCalled()
  })

  it('still sends skills and ordinary messages as chat text', async () => {
    const send = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('api', { nativeChat: { send, runCommand: vi.fn() } })
    const { result } = renderHook(() => useHarness('claude', '/my-skill do it'))
    act(() => result.current.provider.send())
    await waitFor(() => expect(send).toHaveBeenCalled())
    expect(send).toHaveBeenCalledWith('claude', 'session-1', '/my-skill do it', expect.anything())
    expect(renew).not.toHaveBeenCalled()
  })
})
