import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'
import { NativeChatControlsSnapshotCache } from './native-chat-controls-snapshot-cache'

const binding = { agent: 'claude' as const, sessionId: 'session-1' }

function snapshot(model: string): NativeSessionControlsSnapshot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the cache copies option rows verbatim, so the fixture omits descriptor fields it never reads.
  return {
    options: [
      {
        id: 'model',
        label: 'Model',
        settable: true,
        kind: { type: 'select', options: [], currentValue: model }
      }
    ],
    commands: [],
    approvals: [{ id: 'approval-1' }],
    reportedModel: { id: model, source: 'session-configuration' }
  } as unknown as NativeSessionControlsSnapshot
}

const dirs: string[] = []
function cachePath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'controls-cache-'))
  dirs.push(dir)
  return join(dir, 'native-chat-controls-cache.json')
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('NativeChatControlsSnapshotCache', () => {
  it('reads the running owner snapshot as read-only without dropping its pending approval', async () => {
    const cache = new NativeChatControlsSnapshotCache(cachePath, vi.fn())
    await cache.read(binding, async () => snapshot('opus'))
    const live = {
      ...snapshot('sonnet'),
      approvals: [
        { id: 'live-approval', title: 'Approve tool', options: [{ id: 'allow', label: 'Allow' }] }
      ]
    }
    const load = vi.fn(async () => live)
    const retained = await cache.read(binding, load, true)
    expect(load).toHaveBeenCalledOnce()
    expect(retained?.options.every((option) => !option.settable)).toBe(true)
    expect(retained?.approvals).toEqual(live.approvals)
    expect((await cache.read(binding, load))?.options).toEqual(snapshot('opus').options)
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect((await cache.read(binding, load))?.options).toEqual(snapshot('sonnet').options)
  })

  it.each(['grok', 'opencode', 'workbuddy'])(
    'retains %s controls as read-only while busy, then restores their editable snapshot',
    async (agent) => {
      const current = { ...binding, agent }
      const notify = vi.fn()
      const cache = new NativeChatControlsSnapshotCache(cachePath, notify)
      await cache.read(current, async () => snapshot('opus'))
      const busy = async () => {
        throw new Error('native_session_busy')
      }
      const retained = await cache.read(current, busy, true)
      expect(retained?.options).toEqual(
        snapshot('opus').options.map((option) => ({ ...option, settable: false }))
      )
      expect(retained?.approvals).toEqual([])
      await cache.read(current, busy, true)
      expect(notify).not.toHaveBeenCalled()
      const firstIdle = await cache.read(current, async () => snapshot('sonnet'))
      expect(firstIdle?.options.every((option) => option.settable)).toBe(true)
      await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce())
      expect((await cache.read(current, async () => snapshot('sonnet')))?.options).toEqual(
        snapshot('sonnet').options
      )
    }
  )
  it.each(['current process', 'restart'])(
    'keeps the first idle controls editable after busy in the %s',
    async (mode) => {
      const path = cachePath()
      const cache = new NativeChatControlsSnapshotCache(() => path, vi.fn())
      await cache.read(binding, async () => snapshot('opus'))
      cache.flush()
      const busyView = await cache.read(
        binding,
        async () => {
          throw new Error('native_session_busy')
        },
        true
      )
      expect(busyView?.options.every((option) => !option.settable)).toBe(true)
      cache.flush()
      const reader =
        mode === 'restart' ? new NativeChatControlsSnapshotCache(() => path, vi.fn()) : cache
      // The editable view must not depend on a successful background refresh.
      const firstIdle = await reader.read(binding, () => new Promise(() => {}))
      expect(firstIdle?.options).toEqual(snapshot('opus').options)
    }
  )

  it('does not persist a running adapter read-only snapshot over idle capabilities', async () => {
    const path = cachePath()
    const cache = new NativeChatControlsSnapshotCache(() => path, vi.fn())
    await cache.read(binding, async () => snapshot('opus'))
    const live = {
      ...snapshot('sonnet'),
      options: snapshot('sonnet').options.map((option) => ({ ...option, settable: false }))
    }
    expect((await cache.read(binding, async () => live, true))?.options).toEqual(live.options)
    cache.flush()
    const restarted = new NativeChatControlsSnapshotCache(() => path, vi.fn())
    expect((await restarted.read(binding, () => new Promise(() => {})))?.options).toEqual(
      snapshot('opus').options
    )
    expect((await cache.read(binding, () => new Promise(() => {})))?.options).toEqual(
      snapshot('opus').options
    )
  })

  it('waits for the provider when nothing is remembered', async () => {
    const notify = vi.fn()
    const cache = new NativeChatControlsSnapshotCache(cachePath, notify)
    await expect(cache.read(binding, async () => snapshot('opus'))).resolves.toEqual(
      snapshot('opus')
    )
    expect(notify).not.toHaveBeenCalled()
  })

  it('answers from the remembered controls across restarts without live evidence', async () => {
    const path = cachePath()
    const first = new NativeChatControlsSnapshotCache(() => path, vi.fn())
    await first.read(binding, async () => snapshot('opus'))
    first.flush()

    const notify = vi.fn()
    const restarted = new NativeChatControlsSnapshotCache(() => path, notify)
    let resolveFresh: (value: NativeSessionControlsSnapshot) => void = () => {}
    const remembered = await restarted.read(
      binding,
      () => new Promise((resolve) => (resolveFresh = resolve))
    )
    expect(remembered?.options).toEqual(snapshot('opus').options)
    expect(remembered?.approvals).toEqual([])
    expect(remembered?.reportedModel).toBeUndefined()

    resolveFresh(snapshot('sonnet'))
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(binding))
  })

  it('stays quiet when the fresh controls match and forgets them when the provider fails', async () => {
    const notify = vi.fn()
    const cache = new NativeChatControlsSnapshotCache(cachePath, notify)
    await cache.read(binding, async () => snapshot('opus'))
    await cache.read(binding, async () => snapshot('opus'))
    await Promise.resolve()
    expect(notify).not.toHaveBeenCalled()

    await cache.read(binding, async () => {
      throw new Error('provider down')
    })
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1))
    await expect(
      cache.read(binding, async () => {
        throw new Error('provider down')
      })
    ).rejects.toThrow('provider down')
  })
})
