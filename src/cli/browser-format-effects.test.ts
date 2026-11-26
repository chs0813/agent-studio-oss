import { describe, expect, it } from 'vitest'
import { formatBrowserActionEffects } from './browser-format'

describe('formatBrowserActionEffects', () => {
  it('prints nothing when the runtime reported no effects', () => {
    expect(formatBrowserActionEffects({ clicked: '@e1' })).toBe('')
    expect(formatBrowserActionEffects(null)).toBe('')
  })

  it('prints (no changes) for an unchanged settled page', () => {
    expect(formatBrowserActionEffects({ effects: { page: 'unchanged', settled: true } })).toBe(
      '\n(no changes)'
    )
  })

  it('prints what an action caused', () => {
    const text = formatBrowserActionEffects({
      effects: {
        url: 'https://a.test/next',
        title: 'Next',
        newTabs: [{ browserPageId: 'p2', url: 'https://b.test/' }, { url: 'https://c.test/' }],
        popups: [{ action: 'blocked', origin: 'https://p.test' }],
        downloads: [{ filename: 'd.csv', origin: 'https://a.test' }],
        consoleErrors: ['boom'],
        page: { lines: ['- link "Go" [ref=e2]'], removedLines: 1, full: false, truncated: true },
        settled: false
      }
    })

    expect(text).toContain('Now at https://a.test/next — Next')
    expect(text).toContain('Opened tab p2: https://b.test/')
    expect(text).toContain('Opening a new tab: https://c.test/')
    expect(text).toContain('Blocked a popup to https://p.test')
    expect(text).toContain('Download started: d.csv (from https://a.test)')
    expect(text).toContain('Console error: boom')
    expect(text).toContain('Page changes:\n  - link "Go" [ref=e2]\n  (1 line removed)')
    expect(text).toContain('… run `snapshot` for the rest')
    expect(text).toContain('The page was still changing when this was read.')
  })

  it('tells the agent to wait when a navigation is still loading', () => {
    expect(formatBrowserActionEffects({ effects: { loading: true, settled: false } })).toBe(
      '\nStill loading; run `wait --load load`, then `snapshot`.'
    )
  })
})
