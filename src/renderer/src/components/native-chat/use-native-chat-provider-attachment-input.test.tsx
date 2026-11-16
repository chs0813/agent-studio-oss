// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useNativeChatProviderAttachmentInput } from './use-native-chat-provider-attachment-input'
import type { AgentType } from '../../../../shared/agent-status-types'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('provider attachment capability', () => {
  it('does not carry a previous provider capability into another conversation', async () => {
    let releaseClaude:
      | ((value: {
          image: 'provider_content'
          file: 'local_path_reference'
          directory: 'local_path_reference'
        }) => void)
      | undefined
    const getAttachmentInput = vi.fn((agent: string) =>
      agent === 'claude'
        ? new Promise((resolve) => {
            releaseClaude = resolve
          })
        : Promise.resolve({ image: 'none', file: 'none', directory: 'none' })
    )
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { nativeChat: { getAttachmentInput } }
    })
    const { result, rerender } = renderHook(
      ({ agent }: { agent: AgentType }) => useNativeChatProviderAttachmentInput(agent, true),
      {
        initialProps: { agent: 'claude' }
      }
    )
    rerender({ agent: 'grok' })
    await waitFor(() => expect(result.current.capability?.image).toBe('none'))
    await act(async () =>
      releaseClaude?.({
        image: 'provider_content',
        file: 'local_path_reference',
        directory: 'local_path_reference'
      })
    )
    expect(result.current.capability?.image).toBe('none')
  })
})
