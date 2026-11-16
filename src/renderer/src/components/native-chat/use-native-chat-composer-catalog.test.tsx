// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useNativeChatComposerCatalog } from './use-native-chat-composer-catalog'
import { getVerifiedNativeChatCommands } from '../../../../shared/native-chat-agent-profiles'

describe('composer catalog', () => {
  it('offers the curated per-agent catalog on the PTY lane', () => {
    const pty = renderHook(() => useNativeChatComposerCatalog('claude'))
    expect(pty.result.current.agentCommands).toEqual(getVerifiedNativeChatCommands('claude'))
    expect(pty.result.current.sessionSkillNames).toBeUndefined()
  })
})
