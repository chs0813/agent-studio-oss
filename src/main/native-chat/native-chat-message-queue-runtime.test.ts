import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
const state = vi.hoisted(() => ({ path: '/profile-a', created: 0 }))
vi.mock('electron', () => ({ app: { once: vi.fn() }, BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: () => state.path
}))
vi.mock('./native-chat-message-queue', () => ({
  NativeChatMessageQueue: class {
    constructor() {
      state.created++
    }
    subscribeAll() {
      return () => {}
    }
    close() {}
  }
}))
import {
  acquireNativeChatMessageQueue,
  existingNativeChatMessageQueue
} from './native-chat-message-queue-runtime'
describe('original process queue reuse', () => {
  it('shares one owner for desktop/headless within a profile and isolates different profiles', () => {
    const adapters = new Map<string, NativeSessionAdapter>()
    expect(existingNativeChatMessageQueue(adapters)).toBeUndefined()
    expect(state.created).toBe(0)
    const first = acquireNativeChatMessageQueue(adapters)
    expect(existingNativeChatMessageQueue(adapters)).toBe(first)
    expect(acquireNativeChatMessageQueue(adapters)).toBe(first)
    expect(state.created).toBe(1)
    state.path = '/profile-b'
    expect(existingNativeChatMessageQueue(adapters)).toBeUndefined()
    const second = acquireNativeChatMessageQueue(adapters)
    expect(second).not.toBe(first)
    expect(state.created).toBe(2)
    state.path = '/profile-a'
    expect(acquireNativeChatMessageQueue(adapters)).toBe(first)
  })
})
