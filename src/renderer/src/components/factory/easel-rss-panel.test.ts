// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ content: vi.fn(), call: vi.fn() }))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    call: mocks.call,
    element: (id: string) => document.getElementById(id),
    bindAction: vi.fn(),
    runAction: (_id: string, _status: string, handler: () => Promise<void>) => handler()
  })
)
afterEach(() => {
  document.body.replaceChildren()
  mocks.content.mockReset()
  mocks.call.mockReset()
  vi.resetModules()
})
const settings = {
  urls: ['https://feed.example/rss'],
  feedFile: '',
  keyword: '',
  since: 0,
  limit: 50
}
async function panel() {
  const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
  document.body.innerHTML = readFileSync(join(root, 'rss-panel.html'), 'utf8')
  return import(join(root, 'rss-panel.js'))
}
describe('RSS view', () => {
  it('retains user edits during delayed reads and makes source links owner-resolved buttons', async () => {
    const view = await panel()
    const configuration = Promise.withResolvers<unknown>()
    mocks.content.mockImplementation((operation: string) =>
      operation === 'rss.settings'
        ? configuration.promise
        : Promise.resolve({
            updated: 1000,
            count: 1,
            sources: [{ title: 'Broken feed', count: 0, error: 'HTTP 503' }],
            items: [
              {
                id: 'a'.repeat(32),
                title: '<img src=x onerror=bad()>',
                summary: 'Unverified summary',
                published: '',
                feed: 'Blog',
                link: 'javascript:bad()',
                sourceUrl: settings.urls[0]
              }
            ]
          })
    )
    const pending = view.refreshRss()
    const input = document.querySelector<HTMLTextAreaElement>('#rss-urls')
    if (!input) {
      throw new Error('Subscription input missing')
    }
    input.value = 'https://new.example/rss'
    input.dispatchEvent(new Event('input'))
    configuration.resolve({ settings })
    await pending
    expect(input.value).toBe('https://new.example/rss')
    expect(document.querySelector('#rss-items img')).toBeNull()
    expect(document.querySelector('#rss-items')?.textContent).toContain('Published: 未知')
    expect(document.querySelector('#rss-sources')?.textContent).toContain('HTTP 503')
    const link = document.querySelector<HTMLButtonElement>('#rss-items [role="link"]')
    expect(link?.tagName).toBe('BUTTON')
    mocks.call.mockResolvedValue({ ok: true })
    link?.click()
    await vi.waitFor(() =>
      expect(mocks.call).toHaveBeenCalledWith('content.openRssSource', {
        id: 'a'.repeat(32),
        which: 'feed'
      })
    )
  })
  it('discards an older digest when a newer load completes first', async () => {
    const view = await panel()
    const older = Promise.withResolvers<unknown>()
    let reads = 0
    mocks.content.mockImplementation((operation: string) =>
      operation === 'rss.settings'
        ? Promise.resolve({ settings })
        : ++reads === 1
          ? older.promise
          : Promise.resolve({ updated: 2, count: 0, sources: [], items: [] })
    )
    const pending = view.refreshRss()
    await view.refreshRss()
    older.resolve({ updated: 1, count: 1, sources: [], items: [{ title: 'Old result' }] })
    await pending
    expect(document.querySelector('#rss-items')?.textContent).not.toContain('Old result')
  })
})
