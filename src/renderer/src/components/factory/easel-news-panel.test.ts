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
    option: (value: string, textContent: string) =>
      Object.assign(document.createElement('option'), { value, textContent }),
    runAction: (_id: string, _status: string, handler: () => Promise<void>) => handler()
  })
)
afterEach(() => {
  document.body.replaceChildren()
  mocks.content.mockReset()
  mocks.call.mockReset()
  vi.resetModules()
})
const catalog = {
  sources: [{ key: 'tencent', name: '腾讯新闻', domain: '综合时事' }],
  profiles: [{ key: 'creator', sections: [] }]
}
const empty = { updated: null, groups: [], sources: [] }
function research(title: string) {
  return {
    updated: 1000,
    sources: [{ sourceKey: 'tencent', matchedItems: 1, error: 'HTTP 503' }],
    groups: [
      {
        name: '资讯',
        items: [
          {
            id: 'a'.repeat(32),
            data: {
              title,
              source: 'News',
              url: 'javascript:bad()',
              time: '',
              smart_fill: true,
              content: '<img onerror="bad()">'
            },
            sourceUrl: 'https://feed.example',
            bodyStatus: 'stale',
            bodyError: '503',
            bodyFetchedAt: 999,
            bodySourceUrl: 'https://story.example'
          }
        ]
      }
    ]
  }
}
async function panel() {
  const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
  document.body.innerHTML = readFileSync(join(root, 'news-panel.html'), 'utf8')
  return import(join(root, 'news-panel.js'))
}
describe('Original news research view', () => {
  it('shows Smart Fill and stale body provenance as text, with owner-resolved source buttons', async () => {
    const view = await panel()
    mocks.content.mockImplementation((op: string) =>
      Promise.resolve(op === 'news.catalog' ? catalog : research('<img src=x>'))
    )
    await view.refreshNews()
    expect(document.querySelector('#news-groups img')).toBeNull()
    expect(document.querySelector('#news-groups')?.textContent).toContain(
      'outside the keyword filter'
    )
    expect(document.querySelector('#news-groups')?.textContent).toContain('showing prior text')
    const source = document.querySelector<HTMLButtonElement>('#news-groups [role="link"]')
    expect(source?.tagName).toBe('BUTTON')
    mocks.call.mockResolvedValue({ ok: true })
    source?.click()
    await vi.waitFor(() =>
      expect(mocks.call).toHaveBeenCalledWith('content.openNewsSource', {
        id: 'a'.repeat(32),
        which: 'source'
      })
    )
  })
  it('does not let a delayed body response overwrite a newer research view', async () => {
    const view = await panel()
    const body = Promise.withResolvers<unknown>()
    mocks.content.mockImplementation((op: string) =>
      Promise.resolve(op === 'news.catalog' ? catalog : research('Old item'))
    )
    await view.refreshNews()
    mocks.content.mockImplementation((op: string) =>
      op === 'news.enrich' ? body.promise : Promise.resolve(empty)
    )
    const button = [...document.querySelectorAll<HTMLButtonElement>('#news-groups button')].find(
      (node) => node.textContent === '补充正文 · Read body'
    )
    button?.click()
    await view.refreshNews()
    body.resolve(research('Old body response'))
    await vi.waitFor(() =>
      expect(document.querySelector('#news-groups')?.textContent).not.toContain('Old body response')
    )
  })
})
