import { describe, expect, it } from 'vitest'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { nativeChatProgressPatch } from './native-chat-progress-observation'

const binding = { agent: 'codex', sessionId: 'session', agentInstanceId: 'stable' } as const
const item: NativeChatQueueItem = {
  hostKey: 'local',
  binding,
  id: 'item',
  idempotencyKey: 'key',
  text: 'test',
  status: 'working',
  turnId: 'turn',
  createdAt: '2026-10-08T10:00:00Z',
  updatedAt: '2026-10-08T10:00:01Z'
}
const event: NativeSessionEvent = {
  binding,
  message: {
    id: 'message',
    role: 'assistant',
    turnId: 'turn',
    source: 'transcript',
    timestamp: 1791453602000,
    blocks: [{ type: 'text', text: 'working' }]
  }
}

describe('native task progress evidence', () => {
  it('records new output but does not freshen identical replay or another turn', () => {
    const patch = nativeChatProgressPatch(item, event, '2026-10-08T10:00:03Z')
    expect(patch?.lastProgressAt).toBe('2026-10-08T10:00:03Z')
    expect(nativeChatProgressPatch({ ...item, ...patch }, event, '2026-10-08T10:10:00Z')).toBeNull()
    expect(
      nativeChatProgressPatch(
        item,
        { ...event, message: { ...event.message!, turnId: 'other' } },
        '2026-10-08T10:10:00Z'
      )
    ).toBeNull()
  })
  it('does not count repeated working lifecycle snapshots as progress', () => {
    expect(
      nativeChatProgressPatch(
        item,
        {
          binding,
          lifecycle: {
            turnId: 'turn',
            state: 'working',
            timestamp: null
          }
        },
        '2026-10-08T10:10:00Z'
      )
    ).toBeNull()
  })
})
