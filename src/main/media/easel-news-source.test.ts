import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { createEaselContentOperations } from './easel-content-operations'
vi.mock('../../shared/child-process/run-process', () => ({ runProcess: vi.fn() }))
beforeEach(() => vi.mocked(runProcess).mockReset())
function result(url: string) {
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
        kind: 'news_item',
        entry: {
          id: 'a'.repeat(32),
          data: { title: 'Article', url },
          sourceKey: 'tencent',
          sourceUrl: 'https://source.example/news',
          resolvedUrl: 'https://source.example/news',
          fetchedAt: 1,
          bodyStatus: 'not_requested',
          bodyError: '',
          bodyFetchedAt: null,
          bodySourceUrl: ''
        }
      }
    })
  })
}
describe('News source opener', () => {
  it('uses the stored selection on its workspace owner and rejects unsafe article URLs', async () => {
    const openExternal = vi.fn(async () => {})
    const service = createEaselContentOperations({
      bundleRoot: '/bundle',
      chooseFiles: async () => [],
      resolveContext: async () => ({ path: '/workspace', executionHostId: 'local' }),
      openExternal
    })
    for (const url of [
      'file:///private/file',
      'javascript:bad()',
      'https://user:password@source.example/news'
    ]) {
      result(url)
      await expect(service.openNewsSource({ id: 'a'.repeat(32), which: 'story' })).rejects.toThrow(
        'HTTP(S)'
      )
    }
    expect(openExternal).not.toHaveBeenCalled()
    result('https://story.example/article')
    await expect(service.openNewsSource({ id: 'a'.repeat(32), which: 'source' })).resolves.toEqual({
      accepted: true
    })
    expect(openExternal).toHaveBeenCalledWith('https://source.example/news')
    const call = vi.mocked(runProcess).mock.calls.at(-1)?.[0]
    expect(call?.cwd).toBe('/workspace')
    expect(JSON.parse(call?.input ?? '{}')).toEqual({ operation: 'news.get', id: 'a'.repeat(32) })
  })
  it('rejects remote execution before a local lookup or browser opening', async () => {
    const openExternal = vi.fn(async () => {})
    const service = createEaselContentOperations({
      bundleRoot: '/bundle',
      chooseFiles: async () => [],
      resolveContext: async () => ({ path: '/remote', executionHostId: 'ssh:host' }),
      openExternal
    })
    await expect(service.openNewsSource({ id: 'a'.repeat(32), which: 'source' })).rejects.toThrow()
    expect(runProcess).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })
})
