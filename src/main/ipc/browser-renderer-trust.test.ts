import { beforeEach, describe, expect, it } from 'vitest'

import {
  isTrustedBrowserRenderer,
  requireTrustedBrowserRenderer,
  setTrustedBrowserRendererWebContentsId
} from './browser-renderer-trust'

function sender(id: number, type: string = 'window') {
  const mainFrame = {}
  return {
    id,
    isDestroyed: () => false,
    getType: () => type,
    getURL: () => 'file:///index.html',
    mainFrame
  }
}

describe('browser renderer trust boundary', () => {
  beforeEach(() => setTrustedBrowserRendererWebContentsId(null))

  it('accepts only the trusted top-level renderer', () => {
    const trusted = sender(42)
    setTrustedBrowserRendererWebContentsId(42)

    expect(isTrustedBrowserRenderer(trusted)).toBe(true)
    expect(isTrustedBrowserRenderer(sender(43))).toBe(false)
    expect(isTrustedBrowserRenderer(sender(42, 'webview'))).toBe(false)
  })

  it('rejects subframes even when their webContents is trusted', () => {
    const trusted = sender(42)
    setTrustedBrowserRendererWebContentsId(42)

    expect(() => requireTrustedBrowserRenderer({ sender: trusted, senderFrame: {} })).toThrow(
      'ipc_untrusted_renderer'
    )
  })

  it('accepts the trusted main frame', () => {
    const trusted = sender(42)
    setTrustedBrowserRendererWebContentsId(42)

    expect(() =>
      requireTrustedBrowserRenderer({ sender: trusted, senderFrame: trusted.mainFrame })
    ).not.toThrow()
  })
})
