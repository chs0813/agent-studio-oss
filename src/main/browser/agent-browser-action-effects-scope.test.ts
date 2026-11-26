import { describe, expect, it } from 'vitest'
import {
  isReportingActionEffects,
  runReportingActionEffects
} from './agent-browser-action-effects-scope'
import { BrowserPageEvents } from './browser-page-events'

describe('action effects scope', () => {
  it('marks work started inside it, across awaits, and nothing outside', async () => {
    expect(isReportingActionEffects()).toBe(false)

    const inside = await runReportingActionEffects(async () => {
      await Promise.resolve()
      return isReportingActionEffects()
    })

    expect(inside).toBe(true)
    expect(isReportingActionEffects()).toBe(false)
  })
})

describe('BrowserPageEvents', () => {
  it('delivers events only to observers of that page until they unobserve', () => {
    const events = new BrowserPageEvents()
    const seen: string[] = []
    const stop = events.observe('a', (event) => seen.push(`a:${event.kind}`))
    events.observe('b', (event) => seen.push(`b:${event.kind}`))

    events.emit('a', { kind: 'tab', url: 'https://x.test/' })
    stop()
    events.emit('a', { kind: 'download', filename: 'f', origin: 'o' })

    expect(seen).toEqual(['a:tab'])
  })
})
