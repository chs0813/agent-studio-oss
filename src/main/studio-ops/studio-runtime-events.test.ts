import { afterEach, expect, it, vi } from 'vitest'
import { openRoomV2Database } from '../room-v2/room-v2-database'
import { StudioRuntimeEventStore } from './studio-runtime-event-store'
import { StudioRuntimeEvents } from './studio-runtime-events'
import { emptyDashboard } from '../../shared/studio-ops-dashboard.fixture'
import type { StudioOpsDashboardSnapshot } from '../../shared/studio-ops-dashboard'
import { recordRuntimeQueue } from './studio-runtime-event-records'
import type { NativeChatQueueSnapshot } from '../../shared/native-chat-message-queue'

afterEach(() => vi.restoreAllMocks())
function fixture() {
  let now = Date.parse('2026-10-31T00:00:00Z')
  const db = openRoomV2Database(':memory:')
  const events = new StudioRuntimeEventStore(db, () => now)
  let state: StudioOpsDashboardSnapshot = emptyDashboard()
  let changed = () => {}
  const notify = vi.fn()
  const runtime = new StudioRuntimeEvents({
    events,
    now: () => now,
    settings: () => undefined,
    source: {
      read: () => state,
      subscribe: (listener) => {
        changed = listener
        return []
      }
    },
    subscribeQueue: () => () => {},
    subscribeTick: () => () => {},
    notify,
    dataDir: '/unused',
    repair: vi.fn()
  })
  return {
    events,
    runtime,
    notify,
    update: (snapshot: StudioOpsDashboardSnapshot) => {
      state = snapshot
      changed()
    },
    advance: (ms: number) => {
      now += ms
      changed()
    },
    close: () => {
      runtime.close()
      events.close()
      db.close()
    }
  }
}
it('notifies once for a committed approval digest through the original event stream', async () => {
  const f = fixture()
  try {
    const input = {
      kind: 'approval' as const,
      objectId: 'studio:approval-digest',
      state: 'digest_ready:2026-10-31',
      level: 'info' as const,
      approvalDigest: {
        day: '2026-10-31',
        startAt: '2026-10-30T13:00:00.000Z',
        endAt: '2026-10-31T13:00:00.000Z',
        groups: [],
        truncated: false
      }
    }
    const report = f.events.append(input)
    f.events.append(input)
    await vi.waitFor(() => expect(f.notify).toHaveBeenCalledExactlyOnceWith([report]))
  } finally {
    f.close()
  }
})
it('records long folder waits only and resolves alerts from current owner state', () => {
  const f = fixture()
  const waiting = {
    ...emptyDashboard(),
    blocked: [
      {
        agentId: 'a',
        agentName: 'A',
        system: 'codex',
        model: null,
        state: 'queued' as const,
        reasonCode: 'folder_busy',
        since: '2026-10-31T00:00:00Z',
        where: { kind: 'room' as const, roomId: 'r', title: '' }
      }
    ]
  }
  try {
    f.update(waiting)
    f.advance(29_000)
    expect(f.events.list({ kind: 'folder' })).toEqual([])
    f.advance(2_000)
    expect(f.events.list({ kind: 'folder' }).map((event) => event.state)).toEqual(['occupied'])
    f.update(emptyDashboard())
    expect(f.events.latest('folder', f.events.list({ kind: 'folder' })[0]!.objectId)).toMatchObject(
      { roomId: 'r', agentId: 'a' }
    )
    expect(f.events.list({ kind: 'folder' }).map((event) => event.state)).toEqual([
      'released',
      'occupied'
    ])
    f.update({
      ...waiting,
      blocked: waiting.blocked.map((item) => ({
        ...item,
        state: 'unverifiable',
        since: '2000-01-01T00:00:00.000Z'
      }))
    })
    expect(f.runtime.snapshot().alerts).toHaveLength(1)
    expect(f.notify).toHaveBeenCalledOnce()
    f.advance(60_000)
    expect(f.notify).toHaveBeenCalledOnce()
    f.update(emptyDashboard())
    expect(f.runtime.snapshot().alerts).toHaveLength(0)
    expect(f.events.list({ kind: 'alert' })[0]?.state).toBe('resolved')
  } finally {
    f.close()
  }
})
it('records cancellation sources and quota retry without re-pausing the old attempt on replay', () => {
  const f = fixture()
  const scope = {
    hostKey: 'local' as const,
    binding: { agent: 'codex', sessionId: 's', managedAgentId: 'a' }
  }
  const base = {
    ...scope,
    id: 'a',
    idempotencyKey: 'a',
    text: 'PRIVATE CONTENT',
    status: 'failed' as const,
    failureKind: 'not_sent' as const,
    errorCode: 'quota_exhausted',
    createdAt: '2026-10-31T00:00:00Z',
    updatedAt: '2026-10-31T00:00:00Z'
  }
  const first: NativeChatQueueSnapshot = { ...scope, items: [base] }
  try {
    recordRuntimeQueue(f.events, first)
    const second: NativeChatQueueSnapshot = {
      ...scope,
      items: [
        base,
        { ...base, id: 'b', status: 'queued', retryOfItemId: 'a', errorCode: undefined }
      ]
    }
    recordRuntimeQueue(f.events, second)
    recordRuntimeQueue(f.events, second)
    expect(f.events.list({ kind: 'quota' }).map((event) => event.state)).toEqual([
      'continued',
      'paused'
    ])
    recordRuntimeQueue(f.events, {
      ...scope,
      items: [
        {
          ...base,
          id: 'c',
          status: 'cancelled',
          cancellationSource: 'operator',
          errorCode: undefined
        }
      ]
    })
    expect(f.events.latest('queue', 'c')?.reason).toBe('operator')
    expect(JSON.stringify(f.events.list())).not.toContain('PRIVATE CONTENT')
  } finally {
    f.close()
  }
})

it('records a completed attempt while a later item is still queued', () => {
  const f = fixture()
  const scope = {
    hostKey: 'local' as const,
    binding: { agent: 'codex' as const, sessionId: 's', managedAgentId: 'a' }
  }
  const base = {
    ...scope,
    text: 'SECRET HISTORY',
    createdAt: '2026-10-31T00:00:00Z',
    updatedAt: '2026-10-31T00:00:00Z'
  }
  try {
    recordRuntimeQueue(f.events, {
      ...scope,
      items: [
        { ...base, id: 'A', idempotencyKey: 'A', status: 'working' },
        { ...base, id: 'B', idempotencyKey: 'B', status: 'queued' }
      ]
    })
    recordRuntimeQueue(f.events, {
      ...scope,
      items: [
        {
          ...base,
          id: 'A',
          idempotencyKey: 'A',
          status: 'completed',
          updatedAt: '2026-10-31T00:01:00Z'
        },
        { ...base, id: 'B', idempotencyKey: 'B', status: 'queued' }
      ]
    })
    expect(f.events.latest('queue', 'A')?.state).toBe('completed')
    expect(f.events.latest('queue', 'B')?.state).toBe('queued')
    expect(JSON.stringify(f.events.list())).not.toContain('SECRET HISTORY')
  } finally {
    f.close()
  }
})
