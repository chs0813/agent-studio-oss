import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type {
  NativeSessionAdapter,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { NativeChatMessageQueue } from './native-chat-message-queue'

it.each(['claude-code', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
  'persists only the original %s turn artifacts, including events before the send receipt',
  async (provider) => {
    const directory = mkdtempSync(join(tmpdir(), 'native-artifact-receipt-'))
    const binding = {
      agent: provider,
      sessionId: 'original',
      managedAgentId: 'existing',
      cwd: directory
    }
    const artifact: ArtifactRef = {
      schemaVersion: 1,
      kind: 'provider_artifact',
      refId: 'original-image',
      scope: { kind: 'system', id: 'original-provider' },
      uri: `file://${directory}/image.png`,
      mediaType: 'image/png',
      byteLength: 4,
      sha256: `sha256:${'a'.repeat(64)}`
    }
    const listeners = new Set<(event: NativeSessionEvent) => void>()
    const emit = (event: NativeSessionEvent) => listeners.forEach((listener) => listener(event))
    const send = vi.fn(async () => {
      emit({
        binding,
        artifactRefs: [{ ...artifact, refId: 'other-turn-image' }],
        lifecycle: { state: 'working', turnId: 'other', timestamp: 1 }
      })
      emit({
        binding,
        artifactRefs: [artifact],
        lifecycle: { state: 'working', turnId: 'original-turn', timestamp: 2 }
      })
      emit({
        binding,
        artifactRefs: [artifact],
        lifecycle: { state: 'working', turnId: 'original-turn', timestamp: 3 }
      })
      emit({ binding, lifecycle: { state: 'completed', turnId: 'original-turn', timestamp: 4 } })
      return { turnId: 'original-turn' }
    })
    const adapter: NativeSessionAdapter = {
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
      resume: async () => ({ runtimeSessionId: 'runtime', messages: [] }),
      send,
      abort: async () => {},
      close: async () => {},
      onEvent: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
    }
    const databasePath = join(directory, 'queue.sqlite')
    let queue = new NativeChatMessageQueue({
      databasePath,
      adapters: new Map([[provider, adapter]])
    })
    try {
      const item = queue.enqueueManagedRequest({
        hostKey: 'local',
        binding,
        text: 'Generate image',
        idempotencyKey: 'request'
      })
      await vi.waitFor(() =>
        expect(queue.findManagedRequest('existing', 'request')?.status).toBe('completed')
      )
      expect(queue.findManagedRequest('existing', 'request')).toMatchObject({
        id: item.id,
        turnId: 'original-turn',
        artifactRefs: [artifact]
      })
      queue.close()
      queue = new NativeChatMessageQueue({ databasePath, adapters: new Map([[provider, adapter]]) })
      expect(queue.findManagedRequest('existing', 'request')?.artifactRefs).toEqual([artifact])
      expect(send).toHaveBeenCalledOnce()
      emit({
        binding,
        artifactRefs: [{ ...artifact, refId: 'late-image' }],
        lifecycle: { state: 'completed', turnId: 'original-turn', timestamp: 5 }
      })
      expect(queue.findManagedRequest('existing', 'request')?.artifactRefs).toEqual([artifact])
    } finally {
      queue.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
)
