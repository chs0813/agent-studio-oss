import { describe, expect, it } from 'vitest'
import {
  deriveNativeChatDeliveryCanSend,
  deriveNativeChatCanSend,
  deriveNativeChatProviderCanSend,
  shouldChatTakeOverMobileSurface
} from './native-chat-send-eligibility'

describe('deriveNativeChatCanSend', () => {
  it('blocks sends when a mobile client holds the pty (presence-lock active)', () => {
    expect(deriveNativeChatCanSend({ kind: 'mobile', clientId: 'phone-1' })).toBe(false)
  })

  it('allows sends when the desktop drives the pty', () => {
    expect(deriveNativeChatCanSend({ kind: 'desktop' })).toBe(true)
  })

  it('allows sends when the pty is idle', () => {
    expect(deriveNativeChatCanSend({ kind: 'idle' })).toBe(true)
  })

  it('treats an unresolved driver (null/undefined) as unlocked', () => {
    expect(deriveNativeChatCanSend(null)).toBe(true)
    expect(deriveNativeChatCanSend(undefined)).toBe(true)
  })
})

describe('deriveNativeChatDeliveryCanSend', () => {
  it('keeps a confirmed local provider-session transport writable under a mobile PTY lease', () => {
    expect(
      deriveNativeChatDeliveryCanSend({
        ptyCanSend: false,
        expectedAgent: 'openclaw',
        foreground: { agent: null, shellForeground: true },
        hasLocalNativeProviderTransport: true
      })
    ).toBe(true)
  })

  it('retains the strict PTY and provider-owner gate for ordinary transports', () => {
    expect(
      deriveNativeChatDeliveryCanSend({
        ptyCanSend: false,
        expectedAgent: 'openclaw',
        foreground: null,
        hasLocalNativeProviderTransport: false
      })
    ).toBe(false)
    expect(
      deriveNativeChatDeliveryCanSend({
        ptyCanSend: true,
        expectedAgent: 'openclaw',
        foreground: { agent: null, shellForeground: true },
        hasLocalNativeProviderTransport: false
      })
    ).toBe(false)
  })
})

describe('deriveNativeChatProviderCanSend', () => {
  it('blocks a managed-chat send after the provider has authoritatively returned to shell', () => {
    expect(deriveNativeChatProviderCanSend('claude', { agent: null, shellForeground: true })).toBe(
      false
    )
  })

  it('blocks a send when a different provider owns the pane', () => {
    expect(
      deriveNativeChatProviderCanSend('claude', { agent: 'codex', shellForeground: false })
    ).toBe(false)
  })

  it('allows the expected live provider and transient unresolved foreground state', () => {
    expect(
      deriveNativeChatProviderCanSend('claude', { agent: 'claude', shellForeground: false })
    ).toBe(true)
    expect(deriveNativeChatProviderCanSend('claude', null)).toBe(true)
  })
})

describe('shouldChatTakeOverMobileSurface', () => {
  it('takes over the mobile surface when the tab is in chat view', () => {
    expect(shouldChatTakeOverMobileSurface('chat')).toBe(true)
  })

  it('leaves the terminal mobile overlay in place in terminal view', () => {
    expect(shouldChatTakeOverMobileSurface('terminal')).toBe(false)
  })
})
