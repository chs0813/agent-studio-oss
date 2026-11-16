import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  mutate: vi.fn(),
  list: vi.fn(),
  parse: vi.fn(),
  background: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle } }))
vi.mock('../ai-vault/session-native-archive', () => ({ setNativeSessionArchived: mocks.mutate }))
vi.mock('../ai-vault/cached-session-list', () => ({
  invalidateAiVaultSessionListCache: mocks.list
}))
vi.mock('../ai-vault/session-scanner-parse-cache', () => ({
  invalidateSessionParseCacheEntry: mocks.parse
}))
vi.mock('../ai-vault/session-scanner-background', () => ({
  invalidateAiVaultBackgroundCache: mocks.background
}))
import { registerAiVaultArchiveHandler } from './ai-vault-archive'
beforeEach(() => {
  vi.clearAllMocks()
})
async function invoke() {
  const invalidation = vi.fn()
  registerAiVaultArchiveHandler({ invalidateMultiHostListCache: invalidation })
  const handler = mocks.handle.mock.calls[0][1]
  try {
    return await handler({}, { filePath: '/old' })
  } finally {
    expect(invalidation).toHaveBeenCalledOnce()
    expect(mocks.list).toHaveBeenCalledOnce()
  }
}
describe('native archive IPC cache owner', () => {
  it('invalidates both original paths after native success', async () => {
    mocks.mutate.mockResolvedValueOnce({ filePath: '/new', providerArchived: true })
    expect(await invoke()).toMatchObject({ providerArchived: true })
    expect(mocks.parse.mock.calls).toEqual([['/old'], ['/new']])
    expect(mocks.background).toHaveBeenCalledWith(['/old', '/new'])
  })
  it('refreshes original state when mutation or its readback fails', async () => {
    mocks.mutate.mockRejectedValueOnce(new Error('readback unavailable'))
    await expect(invoke()).rejects.toThrow('readback unavailable')
    expect(mocks.background).toHaveBeenCalledWith(['/old'])
  })
})

it.each(['runtime', 'ssh'] as const)(
  'routes archive to its %s owner without local native mutation',
  async (host) => {
    const result = {
      sessionId: 'thread',
      filePath: '/remote/archive/thread',
      codexHome: '/remote/codex',
      providerArchived: true
    }
    const remote = vi.fn().mockResolvedValue(result)
    const invalidate = vi.fn()
    registerAiVaultArchiveHandler({
      invalidateMultiHostListCache: invalidate,
      setRuntimeSessionArchived: host === 'runtime' ? remote : undefined,
      setSshSessionArchived: host === 'ssh' ? remote : undefined
    })
    const handler = mocks.handle.mock.calls[0][1]
    const args = {
      agent: 'codex',
      sessionId: 'thread',
      executionHostId: `${host}:remote`,
      filePath: '/remote/sessions/thread',
      codexHome: '/remote/codex',
      archived: true
    }
    await expect(handler({}, args)).resolves.toEqual(result)
    expect(remote).toHaveBeenCalledWith('remote', args)
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.parse).not.toHaveBeenCalled()
    expect(invalidate).toHaveBeenCalledOnce()
  }
)

it.each(['runtime', 'ssh'] as const)(
  'never falls back locally when a %s owner is unavailable',
  async (host) => {
    const invalidate = vi.fn()
    registerAiVaultArchiveHandler({ invalidateMultiHostListCache: invalidate })
    const handler = mocks.handle.mock.calls[0][1]
    await expect(
      handler({}, { executionHostId: `${host}:remote`, filePath: '/remote/session' })
    ).rejects.toThrow('native_archive_host_unavailable')
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(invalidate).toHaveBeenCalledOnce()
  }
)
