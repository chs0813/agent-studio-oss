import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { resolve } from 'node:path'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { createEaselContentOperations } from './easel-content-operations'

vi.mock('../../shared/child-process/run-process', () => ({ runProcess: vi.fn() }))
const output = {
  module: 'easel.content',
  workspace: { path: '/workspace-a', name: 'workspace-a' },
  sourceHashes: { 'persona.py': 'a'.repeat(64), 'templates.py': 'b'.repeat(64) },
  value: { kind: 'assets', selected: [], items: [], failures: [], total: 0, nextOffset: null }
}
beforeEach(() => vi.mocked(runProcess).mockReset())
function completed() {
  vi.mocked(runProcess).mockResolvedValue({
    code: 0,
    signal: null,
    stdout: JSON.stringify(output),
    stderr: '',
    timedOut: false
  })
}

describe('Easel content owner and file grants', () => {
  it('returns an unverifiable doctor for the selected remote host without any local probe', async () => {
    const readStudioDoctor = vi.fn()
    const resolveContext = vi.fn(async () => ({
      path: '/remote',
      executionHostId: 'ssh:server' as const
    }))
    const service = createEaselContentOperations({
      bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
      chooseFiles: async () => [],
      resolveContext,
      readStudioDoctor
    })
    const result = await service.execute(
      { operation: 'environment.doctor', systems: ['codex'] },
      'id:remote'
    )
    expect(result.value).toMatchObject({
      kind: 'environment_doctor',
      status: 'unverifiable',
      taskExecutionVerified: false
    })
    expect(resolveContext).toHaveBeenCalledExactlyOnceWith('id:remote')
    expect(runProcess).not.toHaveBeenCalled()
    expect(readStudioDoctor).not.toHaveBeenCalled()
  })
  it('routes an internal explicit selector without using the focused workspace', async () => {
    completed()
    const resolveContext = vi.fn(async (selector?: string) => ({
      path: selector ? '/requested-workspace' : '/focused-workspace',
      executionHostId: 'local' as const
    }))
    const service = createEaselContentOperations({
      bundleRoot: '/bundle',
      chooseFiles: async () => [],
      resolveContext
    })
    await service.execute({ operation: 'assets.list', offset: 0, archived: false }, 'id:requested')
    expect(resolveContext).toHaveBeenCalledExactlyOnceWith('id:requested')
    expect(vi.mocked(runProcess).mock.calls[0][0].cwd).toBe('/requested-workspace')
  })

  it('does not fall back to focus when an explicit execution workspace is missing', async () => {
    const resolveContext = vi.fn(async () => null)
    const service = createEaselContentOperations({
      bundleRoot: '/bundle',
      chooseFiles: async () => [],
      resolveContext
    })
    await expect(
      service.execute({ operation: 'assets.list', offset: 0, archived: false }, 'id:missing')
    ).rejects.toThrow('Select an execution workspace')
    expect(resolveContext).toHaveBeenCalledTimes(1)
    expect(runProcess).not.toHaveBeenCalled()
  })

  it('pins a migration picker grant to its execution host and workspace', async () => {
    completed()
    let path = '/workspace-a'
    const context = { path, executionHostId: 'local' as const }
    const add = vi.fn(async () => '/selected/legacy')
    const get = vi.fn(() => ['/selected/legacy'])
    const service = createEaselContentOperations({
      bundleRoot: '/bundle',
      chooseFiles: async () => [],
      resolveContext: async () => ({ path, executionHostId: 'local' }),
      chooseLegacyDirectory: async () => {
        path = '/workspace-b'
        return '/selected/legacy'
      },
      legacySourceGrants: { add, get }
    })
    await service.importLegacy()
    expect(add).toHaveBeenCalledWith(context, '/selected/legacy')
    expect(runProcess).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/workspace-a',
        input: JSON.stringify({
          operation: 'migrations.planSelected',
          sourcePath: '/selected/legacy',
          allowedSourceRoots: ['/selected/legacy']
        })
      })
    )
    await service.execute({ operation: 'migrations.apply', id: 'a'.repeat(64) })
    expect(get).toHaveBeenLastCalledWith({ path: '/workspace-b', executionHostId: 'local' })
  })
  it('rejects caller-supplied source authority and private picker operations', () => {
    expect(
      easelContentWriteSchema.safeParse({
        operation: 'migrations.planSelected',
        sourcePath: '/outside'
      }).success
    ).toBe(false)
    expect(
      easelContentWriteSchema.safeParse({
        operation: 'migrations.apply',
        id: 'a'.repeat(64),
        allowedSourceRoots: ['/outside']
      }).success
    ).toBe(false)
  })
  it('pins the execution workspace before a native picker can change focus', async () => {
    completed()
    let path = '/workspace-a'
    const resolveContext = vi.fn(async () => ({ path, executionHostId: 'local' as const }))
    const service = createEaselContentOperations({
      bundleRoot: '/bundle',
      resolveContext,
      chooseFiles: async () => {
        path = '/workspace-b'
        return ['/selected/outside.png']
      }
    })
    const result = await service.importFiles()
    expect(result).toEqual({ ...output, workspace: { name: 'workspace-a' } })
    expect(result.workspace).not.toHaveProperty('path')
    expect(resolveContext).toHaveBeenCalledTimes(1)
    expect(runProcess).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/workspace-a',
        input: JSON.stringify({
          operation: 'assets.importSelected',
          paths: ['/selected/outside.png']
        })
      })
    )
  })

  it.each(['ssh:server', 'runtime:server'] as const)(
    'rejects %s before opening a client picker',
    async (executionHostId) => {
      const chooseFiles = vi.fn(async () => ['/local/secret.md'])
      const service = createEaselContentOperations({
        bundleRoot: '/bundle',
        chooseFiles,
        resolveContext: async () => ({ path: '/remote', executionHostId })
      })
      await expect(service.importFiles()).rejects.toThrow('no local fallback')
      expect(chooseFiles).not.toHaveBeenCalled()
      expect(runProcess).not.toHaveBeenCalled()
    }
  )

  it('does not allow panel or worker requests to manufacture a native selection grant', () => {
    expect(
      easelContentWriteSchema.safeParse({ operation: 'assets.importSelected', paths: ['/outside'] })
        .success
    ).toBe(false)
    expect(
      easelContentWriteSchema.safeParse({
        operation: 'assets.import',
        paths: ['file.md'],
        allowExternal: true
      }).success
    ).toBe(false)
  })

  it('rejects corrupted successful module output', async () => {
    completed()
    vi.mocked(runProcess).mockResolvedValue({
      code: 0,
      signal: null,
      stdout: JSON.stringify({ ...output, sourceHashes: {} }),
      stderr: '',
      timedOut: false
    })
    const service = createEaselContentOperations({
      bundleRoot: '/bundle',
      chooseFiles: async () => [],
      resolveContext: async () => ({ path: '/workspace-a', executionHostId: 'local' })
    })
    await expect(
      service.execute({ operation: 'assets.list', offset: 0, archived: false })
    ).rejects.toThrow()
  })
})

describe('Easel hot-list source opening', () => {
  function source(url = 'https://example.com/story') {
    vi.mocked(runProcess).mockResolvedValue({
      code: 0,
      signal: null,
      stdout: JSON.stringify({
        ...output,
        value: {
          kind: 'trend',
          entry: {
            platform: 'weibo',
            title: '热点',
            hot: '1',
            url,
            label: '微博',
            sourceUrl: 'https://60s.viki.moe/v2/weibo',
            fetchedAt: 1000,
            stale: false
          }
        }
      }),
      stderr: '',
      timedOut: false
    })
  }
  it('resolves the selected source under the execution workspace before using the host opener', async () => {
    source()
    const openExternal = vi.fn(async () => {})
    const service = createEaselContentOperations({
      bundleRoot: '/bundle',
      chooseFiles: async () => [],
      resolveContext: async () => ({ path: '/workspace-a', executionHostId: 'local' }),
      openExternal
    })
    expect(
      await service.openTrendSource({ platform: 'weibo', title: '热点', which: 'story' })
    ).toEqual({ accepted: true })
    expect(openExternal).toHaveBeenCalledWith('https://example.com/story')
    expect(runProcess).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/workspace-a',
        input: JSON.stringify({ operation: 'trends.get', platform: 'weibo', title: '热点' })
      })
    )
    await service.openTrendSource({ platform: 'weibo', title: '热点', which: 'hotlist' })
    expect(openExternal).toHaveBeenLastCalledWith('https://60s.viki.moe/v2/weibo')
  })
  it.each(['javascript:alert(1)', 'file:///private/data', 'https://user:password@example.com/'])(
    'refuses an unsafe source link %s',
    async (url) => {
      source(url)
      const openExternal = vi.fn(async () => {})
      const service = createEaselContentOperations({
        bundleRoot: '/bundle',
        chooseFiles: async () => [],
        resolveContext: async () => ({ path: '/workspace-a', executionHostId: 'local' }),
        openExternal
      })
      await expect(
        service.openTrendSource({ platform: 'weibo', title: '热点', which: 'story' })
      ).rejects.toThrow('HTTP(S)')
      expect(openExternal).not.toHaveBeenCalled()
    }
  )
  it('refuses remote execution and missing host opening support', async () => {
    const openExternal = vi.fn(async () => {})
    const remote = createEaselContentOperations({
      bundleRoot: '/bundle',
      chooseFiles: async () => [],
      resolveContext: async () => ({ path: '/workspace-a', executionHostId: 'ssh:host' }),
      openExternal
    })
    await expect(
      remote.openTrendSource({ platform: 'weibo', title: '热点', which: 'story' })
    ).rejects.toThrow()
    const older = createEaselContentOperations({
      bundleRoot: '/bundle',
      chooseFiles: async () => [],
      resolveContext: async () => ({ path: '/workspace-a', executionHostId: 'local' })
    })
    await expect(
      older.openTrendSource({ platform: 'weibo', title: '热点', which: 'story' })
    ).rejects.toThrow('unavailable')
    expect(openExternal).not.toHaveBeenCalled()
    expect(runProcess).not.toHaveBeenCalled()
  })
})
