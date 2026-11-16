import { expect, it } from 'vitest'
import { fixture } from './easel-native-export-tools.fixture'

it('routes information collection through the bound owner and preserves strict source inputs', async () => {
  const f = fixture()
  const requests = [
    {
      tool: 'easel_rss',
      arguments: { operation: 'rss.fetch', urls: ['https://example.org/feed.xml'], limit: 3 }
    },
    {
      tool: 'easel_news',
      arguments: { operation: 'news.fetch', sources: 'hackernews', limit: 3 }
    },
    {
      tool: 'easel_trends',
      arguments: { operation: 'trends.list', platforms: 'bilibili', limit: 3 }
    }
  ]
  for (const request of requests) {
    expect((await f.tools.execute({ ...f.call, ...request })).success).toBe(true)
    expect(f.convert).toHaveBeenLastCalledWith(
      expect.objectContaining(request.arguments),
      `path:${f.root}`
    )
    expect(
      (
        await f.tools.execute({
          ...f.call,
          ...request,
          arguments: { ...request.arguments, workspace: '/other' }
        })
      ).success
    ).toBe(false)
  }
  expect(
    (
      await f.tools.execute({
        ...f.call,
        tool: 'easel_rss',
        arguments: { operation: 'rss.fetch', urls: ['https://secret@example.org/feed'] }
      })
    ).success
  ).toBe(false)
  expect(f.convert).toHaveBeenCalledTimes(3)
})
