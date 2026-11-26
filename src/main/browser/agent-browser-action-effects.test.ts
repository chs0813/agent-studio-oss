import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

// Why: fake timers do not reach node:timers/promises, so route its delay through the global timer.
vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number) => new Promise<void>((resolve) => globalThis.setTimeout(resolve, ms))
}))

import { runWithActionEffects, type ActionEffectsHost } from './agent-browser-action-effects'
import { readBrowserActionEffects } from '../../shared/browser-action-effects'
import { BrowserPageEvents, type BrowserPageEvent } from './browser-page-events'

class FakeGuest extends EventEmitter {
  id = 100
  url = 'https://a.test/'
  title = 'A'
  getURL = (): string => this.url
  getTitle = (): string => this.title
  isDestroyed = (): boolean => false
  isLoadingMainFrame = (): boolean => false
  executeJavaScriptInIsolatedWorld = vi.fn(async () => true)
}

function readEffects(result: unknown): { page?: unknown } {
  return readBrowserActionEffects(result) ?? {}
}

function setup(delta: unknown = { snapshot: { kind: 'unchanged' } }) {
  const guest = new FakeGuest()
  const events = new BrowserPageEvents()
  let baseline = false
  const tabs = new Map<string, string | null>([['page-1', 'https://a.test/']])
  const host: ActionEffectsHost = {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake implements the WebContents members the settle reads.
    guest: () => guest as never,
    tabUrls: () => tabs,
    loadError: () => null,
    hasDeltaBaseline: () => baseline,
    forgetDeltaBaseline: () => {
      baseline = false
    },
    snapshotDelta: vi.fn(async () => {
      baseline = true
      return delta
    }),
    observePageEvents: (listener) => events.observe('page-1', listener)
  }
  return { guest, events, host, tabs, hasBaseline: () => baseline }
}

describe('runWithActionEffects', () => {
  it('reports no change for a quiet page and merges into the result', async () => {
    const { host } = setup()

    const result = await runWithActionEffects(host, async () => ({ clicked: '@e1' }))

    expect(result).toEqual({ clicked: '@e1', effects: { page: 'unchanged', settled: true } })
  })

  it('diffs against the last reading instead of re-baselining each action', async () => {
    const { host } = setup()

    await runWithActionEffects(host, async () => ({}))
    await runWithActionEffects(host, async () => ({}))

    // One baseline reading, then one delta reading per action.
    expect(host.snapshotDelta).toHaveBeenCalledTimes(3)
  })

  it('reports navigation, console errors, popups, downloads and a new tab', async () => {
    const { guest, events, host, tabs } = setup({
      snapshot: { kind: 'delta', treeChange: { lines: ['- heading "B" [ref=e1]'], deleteCount: 1 } }
    })

    const result = await runWithActionEffects(host, async () => {
      guest.emit('console-message', { level: 'error', message: 'boom' })
      guest.emit('console-message', { level: 'info', message: 'ignored' })
      guest.url = 'https://a.test/next'
      guest.title = 'B'
      events.emit('page-1', { kind: 'tab', url: 'https://b.test/' } satisfies BrowserPageEvent)
      tabs.set('page-2', 'https://b.test/')
      events.emit('page-1', { kind: 'popup', action: 'blocked', origin: 'https://p.test' })
      events.emit('page-1', { kind: 'download', filename: 'd.csv', origin: 'https://a.test' })
      return { url: 'https://a.test/next' }
    })

    expect(result).toMatchObject({
      effects: {
        title: 'B',
        consoleErrors: ['boom'],
        newTabs: [{ browserPageId: 'page-2', url: 'https://b.test/' }],
        popups: [{ action: 'blocked', origin: 'https://p.test' }],
        downloads: [{ filename: 'd.csv', origin: 'https://a.test' }],
        page: { lines: ['- heading "B" [ref=e1]'], removedLines: 1, full: false }
      }
    })
    // The action's own result already says the url, so it is not repeated.
    expect(result).not.toHaveProperty('effects.url')
  })

  it('reports a navigation still loading and withholds the outgoing page', async () => {
    const { guest, host } = setup()
    vi.useFakeTimers()
    try {
      const run = runWithActionEffects(host, async () => {
        guest.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
        guest.url = 'https://slow.test/'
        return {}
      })
      await vi.advanceTimersByTimeAsync(6_000)
      const result = await run

      expect(result).toMatchObject({
        effects: { url: 'https://slow.test/', loading: true, settled: false }
      })
      expect(readEffects(result).page).toBeUndefined()
      expect(guest.listenerCount('did-start-navigation')).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('forgets the baseline when the page could not be read', async () => {
    const { host, hasBaseline } = setup({ nonsense: true })

    const result = await runWithActionEffects(host, async () => ({}))

    expect(readEffects(result).page).toBeUndefined()
    expect(hasBaseline()).toBe(false)
  })

  it('does not fail a finished action when the quiet probe throws', async () => {
    const { guest, host } = setup()
    guest.executeJavaScriptInIsolatedWorld.mockRejectedValue(new Error('no world'))

    const result = await runWithActionEffects(host, async () => ({ ok: true }))

    expect(result).toMatchObject({ ok: true, effects: { settled: false } })
  })

  it('stops watching the guest when the action throws', async () => {
    const { guest, host } = setup()

    await expect(
      runWithActionEffects(host, async () => {
        throw new Error('action failed')
      })
    ).rejects.toThrow('action failed')

    expect(guest.listenerCount('console-message')).toBe(0)
  })
})
