import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { createEaselContentOperations } from './easel-content-operations'
vi.mock('../../shared/child-process/run-process', () => ({ runProcess: vi.fn() }))
beforeEach(() => vi.mocked(runProcess).mockReset())
function result(link: string) {
  vi.mocked(runProcess).mockResolvedValue({
    code: 0,
    signal: null,
    timedOut: false,
    stderr: '',
    stdout: JSON.stringify({
      workspace: { name: 'workspace' },
      module: 'easel.content',
      sourceHashes: { 'persona.py': 'a'.repeat(64), 'templates.py': 'b'.repeat(64) },
      value: {
        kind: 'rss_item',
        entry: {
          id: 'a'.repeat(32),
          title: 'Article',
          link,
          summary: 'Summary',
          published: '',
          feed: 'Feed',
          _dt: '',
          sourceUrl: 'https://feed.example/rss',
          resolvedUrl: 'https://feed.example/rss',
          fetchedAt: 1
        }
      }
    })
  })
}
describe('RSS source opener', () => {
  it('resolves the selected item on the execution owner and validates article URLs before opening', async () => {
    const openExternal = vi.fn(async () => {})
    const service = createEaselContentOperations({
      bundleRoot: '/bundle',
      chooseFiles: async () => [],
      resolveContext: async () => ({ path: '/workspace', executionHostId: 'local' }),
      openExternal
    })
    for (const link of [
      'file:///private/secret',
      'javascript:bad()',
      'https://user:password@story.example'
    ]) {
      result(link)
      await expect(service.openRssSource({ id: 'a'.repeat(32), which: 'story' })).rejects.toThrow(
        'HTTP(S)'
      )
    }
    expect(openExternal).not.toHaveBeenCalled()
    result('https://story.example/article')
    await expect(service.openRssSource({ id: 'a'.repeat(32), which: 'feed' })).resolves.toEqual({
      accepted: true
    })
    expect(openExternal).toHaveBeenCalledWith('https://feed.example/rss')
    const process = vi.mocked(runProcess).mock.calls.at(-1)?.[0]
    expect(process?.cwd).toBe('/workspace')
    expect(JSON.parse(process?.input ?? '{}')).toEqual({ operation: 'rss.get', id: 'a'.repeat(32) })
  })
  it('rejects disconnected or remote execution before any source lookup or external opening', async () => {
    const openExternal = vi.fn(async () => {})
    const service = createEaselContentOperations({
      bundleRoot: '/bundle',
      chooseFiles: async () => [],
      resolveContext: async () => ({ path: '/remote', executionHostId: 'ssh:host' }),
      openExternal
    })
    await expect(service.openRssSource({ id: 'a'.repeat(32), which: 'feed' })).rejects.toThrow()
    expect(runProcess).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })
})
