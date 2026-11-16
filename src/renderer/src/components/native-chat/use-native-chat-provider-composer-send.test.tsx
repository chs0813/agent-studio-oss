// @vitest-environment happy-dom

import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useRef, useState } from 'react'
import { useNativeChatProviderComposerSend } from './use-native-chat-provider-composer-send'

const clearLaunchDraft = vi.hoisted(() => vi.fn())
vi.mock('../../store', () => ({
  useAppStore: { getState: () => ({ clearNativeChatLaunchDraft: clearLaunchDraft }) }
}))

function useHarness() {
  const [draft, setDraft] = useState('测试，收到请回复')
  const [notice, setNotice] = useState<string | null>(null)
  const optimistic = useRef(vi.fn(() => 'pending-hermes'))
  const cancelOptimistic = useRef(vi.fn())
  const provider = useNativeChatProviderComposerSend({
    enabled: true,
    agent: 'hermes',
    sessionId: 'hermes-session',
    managedAgentId: 'managed-hermes',
    cwd: '/tmp/hermes-test',
    terminalTabId: 'tab-hermes',
    draft,
    attachmentCount: 0,
    onOptimisticSend: optimistic.current,
    onOptimisticSendCanceled: cancelOptimistic.current,
    setDraft,
    setCaret: vi.fn(),
    setHistory: vi.fn(),
    setNotice,
    clearSkillOrigin: vi.fn()
  })
  return {
    draft,
    setDraft,
    notice,
    optimistic: optimistic.current,
    cancelOptimistic: cancelOptimistic.current,
    provider
  }
}

describe('native provider composer send', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    clearLaunchDraft.mockClear()
  })

  it('explains how to re-enable a disabled Agent and preserves the unsent draft', async () => {
    const send = vi.fn().mockResolvedValue({ ok: false, error: 'managed_agent_disabled' })
    vi.stubGlobal('api', { nativeChat: { send } })
    const { result } = renderHook(() => useHarness())
    act(() => result.current.provider.send())
    await waitFor(() => expect(result.current.provider.sending).toBe(false))
    expect(result.current.notice).toMatch(/Enable it in the directory|请先在通讯录中重新启用/)
    expect(result.current.draft).toBe('测试，收到请回复')
    expect(result.current.optimistic).not.toHaveBeenCalled()
    expect(clearLaunchDraft).not.toHaveBeenCalled()
  })

  it('clears the draft only after the queue durably accepts the submission', async () => {
    let accept: (value: { ok: true }) => void = () => {}
    const send = vi.fn(() => new Promise<{ ok: true }>((resolve) => (accept = resolve)))
    vi.stubGlobal('api', { nativeChat: { send } })
    const { result } = renderHook(() => useHarness())

    act(() => result.current.provider.send())
    expect(result.current.provider.sending).toBe(true)
    expect(result.current.draft).toBe('测试，收到请回复')
    expect(result.current.optimistic).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith('hermes', 'hermes-session', '测试，收到请回复', {
      clientRequestId: expect.any(String),
      managedAgentId: 'managed-hermes',
      cwd: '/tmp/hermes-test'
    })
    act(() => accept({ ok: true }))
    await waitFor(() => expect(result.current.draft).toBe(''))
    expect(result.current.cancelOptimistic).not.toHaveBeenCalled()
  })

  it('sends a resolved image as structured provider content', async () => {
    const send = vi.fn().mockResolvedValue({ ok: true, queueItemId: 'queue-1' })
    vi.stubGlobal('api', { nativeChat: { send } })
    const { result } = renderHook(() => {
      const harness = useHarness()
      const provider = useNativeChatProviderComposerSend({
        enabled: true,
        agent: 'openclaw',
        sessionId: 'openclaw-session',
        terminalTabId: 'tab-openclaw',
        draft: '',
        imageAttachments: [{ id: 'image-1', path: '/tmp/shot.png' }],
        onAttachmentsAccepted: vi.fn(),
        setDraft: vi.fn(),
        setCaret: vi.fn(),
        setHistory: vi.fn(),
        setNotice: vi.fn(),
        clearSkillOrigin: vi.fn()
      })
      return { harness, provider }
    })

    act(() => result.current.provider.send())
    await waitFor(() => expect(send).toHaveBeenCalledOnce())
    expect(send).toHaveBeenCalledWith(
      'openclaw',
      'openclaw-session',
      '',
      expect.objectContaining({
        attachments: [{ kind: 'image', path: '/tmp/shot.png', mimeType: 'image/png' }],
        clientRequestId: expect.any(String)
      })
    )
  })

  it('retains the draft and reports a provider refusal', async () => {
    const send = vi.fn().mockResolvedValue({ ok: false, error: 'provider unavailable' })
    vi.stubGlobal('api', { nativeChat: { send } })
    const { result } = renderHook(() => useHarness())
    act(() => result.current.provider.send())
    await waitFor(() => expect(result.current.notice).toBe('provider unavailable'))
    expect(result.current.draft).toBe('测试，收到请回复')
    expect(result.current.cancelOptimistic).not.toHaveBeenCalled()
  })
})
