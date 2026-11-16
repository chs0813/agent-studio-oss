import { vi } from 'vitest'

import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  NativeSessionAdapter,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'

export const agent: ManagedAgentInstance = {
  id: 'agent-1',
  system: 'claude',
  displayName: 'Reviewer',
  workspaceId: 'workspace-1',
  workspacePath: '/repo',
  createdAt: '2026-07-23T10:00:00.000Z',
  lastOpenedAt: '2026-07-23T10:00:00.000Z',
  tabId: 'tab-1'
}

export function createNativeAdapter() {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
    resume: vi.fn(async () => ({ runtimeSessionId: 'provider-session-1', messages: [] })),
    send: vi.fn(async () => undefined),
    abort: vi.fn(async () => undefined),
    onEvent: vi.fn((listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }),
    close: vi.fn(async () => undefined)
  }
  return {
    adapter,
    emit: (event: NativeSessionEvent) => listeners.forEach((listener) => listener(event))
  }
}
