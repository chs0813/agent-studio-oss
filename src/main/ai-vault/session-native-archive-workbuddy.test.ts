import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ runtime: vi.fn(), read: vi.fn(), archive: vi.fn() }))
vi.mock('../native-session/workbuddy-installed-runtime', () => ({
  resolveInstalledWorkBuddyRuntime: mocks.runtime
}))
vi.mock('../native-session/workbuddy-desktop-sessions', () => ({
  getWorkBuddyDesktopSession: mocks.read
}))
vi.mock('../native-session/workbuddy-original-registration', () => ({
  setWorkBuddyDesktopSessionArchived: mocks.archive
}))
import { setNativeWorkBuddySessionArchived } from './session-native-archive-workbuddy'

const roots: string[] = []
afterEach(async () => {
  vi.clearAllMocks()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function fixture() {
  const providerHome = await mkdtemp(join(tmpdir(), 'studio-workbuddy-archive-test-'))
  roots.push(providerHome)
  const filePath = join(providerHome, 'workbuddy.db')
  await writeFile(filePath, '')
  const runtime = { providerHome }
  mocks.runtime.mockResolvedValue(runtime)
  mocks.read.mockReturnValue({ sessionId: 'native', cwd: '/original/work', deletedAtMs: null })
  return {
    runtime,
    args: {
      agent: 'workbuddy' as const,
      sessionId: 'native',
      filePath,
      executionHostId: 'local' as const,
      archived: true
    }
  }
}

describe('WorkBuddy archive original source boundary', () => {
  it('uses the installed original home and authoritative record cwd', async () => {
    const { runtime, args } = await fixture()
    expect(await setNativeWorkBuddySessionArchived(args)).toEqual({
      agent: 'workbuddy',
      sessionId: 'native',
      filePath: args.filePath,
      providerArchived: true
    })
    expect(mocks.archive).toHaveBeenCalledWith(
      runtime,
      {
        agent: 'workbuddy',
        sessionId: 'native',
        cwd: '/original/work'
      },
      true
    )
  })

  it('rejects a foreign database before reading or mutating a session', async () => {
    const { args } = await fixture()
    const filePath = join(roots[0], 'foreign.db')
    await writeFile(filePath, '')
    await expect(setNativeWorkBuddySessionArchived({ ...args, filePath })).rejects.toThrow(
      'native_archive_source_outside_owner'
    )
    expect(mocks.read).not.toHaveBeenCalled()
    expect(mocks.archive).not.toHaveBeenCalled()
  })
})
