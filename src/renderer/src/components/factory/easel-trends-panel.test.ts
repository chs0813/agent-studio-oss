// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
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
async function panel() {
  const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
  document.body.innerHTML = readFileSync(join(root, 'trends-panel.html'), 'utf8')
  return import(join(root, 'trends-panel.js'))
}
describe('Easel hot-list view', () => {
  it('shows stale provenance and failed sources while treating titles and links as untrusted content', async () => {
    const view = await panel()
    mocks.content.mockResolvedValue({
      updated: 1000,
      trends: [
        {
          platform: 'weibo',
          label: '微博',
          fetchedAt: 500,
          sourceUrl: 'https://source',
          availability: 'stale',
          errors: [{ sourceUrl: 'https://source', message: 'HTTP 503' }],
          items: [{ title: '<img onerror="bad()">', hot: '10', url: 'javascript:bad()' }]
        },
        {
          platform: 'zhihu',
          label: '知乎',
          fetchedAt: null,
          sourceUrl: null,
          availability: 'unavailable',
          errors: [],
          items: []
        }
      ]
    })
    await view.refreshTrends()
    const text = document.querySelector('#trends-groups')?.textContent
    expect(text).toContain('stale cache')
    expect(text).toContain('No source data available')
    expect(text).toContain('HTTP 503')
    expect(text).toContain('<img onerror="bad()">')
    expect(document.querySelector('#trends-groups img')).toBeNull()
    expect(document.querySelector('#trends-groups a[href^="javascript:"]')).toBeNull()
    mocks.call.mockResolvedValue({ ok: true, value: { accepted: true } })
    const source = document.querySelector<HTMLButtonElement>('#trends-groups [role="link"]')
    expect(source?.tagName).toBe('BUTTON')
    source?.click()
    await vi.waitFor(() =>
      expect(mocks.call).toHaveBeenCalledWith('content.openTrendSource', {
        platform: 'weibo',
        title: '<img onerror="bad()">',
        which: 'hotlist'
      })
    )
  })
  it('keeps an empty newest selection when an older network result completes later', async () => {
    const view = await panel()
    const older = Promise.withResolvers<unknown>()
    mocks.content.mockReturnValueOnce(older.promise)
    const pending = view.refreshTrends()
    for (const input of document.querySelectorAll<HTMLInputElement>('#trends-platforms input')) {
      input.checked = false
    }
    await view.refreshTrends()
    older.resolve({
      updated: 1000,
      trends: [
        {
          platform: 'weibo',
          label: '旧结果',
          fetchedAt: 500,
          sourceUrl: 'https://source',
          availability: 'cached',
          errors: [],
          items: []
        }
      ]
    })
    await pending
    expect(document.querySelector('#trends-groups')?.textContent).toBe('')
    expect(document.querySelector('#trends-updated')?.textContent).toBe('')
  })
})
