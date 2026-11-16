import { describe, expect, it } from 'vitest'
import { nativeChatComposerPlaceholder } from './native-chat-composer-target'

describe('nativeChatComposerPlaceholder', () => {
  it('shows the normal prompt when a native provider transport is available without a PTY', () => {
    expect(nativeChatComposerPlaceholder(true, true)).toBe('Send a message…')
  })

  it('reports a disconnected transport only when no send transport exists', () => {
    expect(nativeChatComposerPlaceholder(false, true)).toBe(
      'No live terminal — toggle back to reconnect.'
    )
  })

  it('reports a device lock after transport availability is established', () => {
    expect(nativeChatComposerPlaceholder(true, false)).toBe('Input is held by another device.')
  })
})
