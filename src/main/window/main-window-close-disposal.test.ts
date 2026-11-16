import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { registerMainWindowCloseDisposal } from './main-window-close-disposal'

describe('registerMainWindowCloseDisposal', () => {
  it('uses one BrowserWindow listener for independent service cleanup', () => {
    const window = new EventEmitter()
    const callbacks = Array.from({ length: 12 }, () => vi.fn())

    for (const callback of callbacks) {
      registerMainWindowCloseDisposal(window, callback)
    }

    expect(window.listenerCount('closed')).toBe(1)
    window.emit('closed')
    expect(callbacks.every((callback) => callback.mock.calls.length === 1)).toBe(true)
    expect(window.listenerCount('closed')).toBe(0)
  })

  it('allows a service to detach its cleanup before the window closes', () => {
    const window = new EventEmitter()
    const retained = vi.fn()
    const detached = vi.fn()
    registerMainWindowCloseDisposal(window, retained)
    const unregister = registerMainWindowCloseDisposal(window, detached)

    unregister()
    window.emit('closed')

    expect(retained).toHaveBeenCalledOnce()
    expect(detached).not.toHaveBeenCalled()
  })
})
