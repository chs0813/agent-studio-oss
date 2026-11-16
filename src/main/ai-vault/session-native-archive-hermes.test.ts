import { beforeEach, expect, it, vi } from 'vitest'
import { setNativeHermesSessionArchived } from './session-native-archive-hermes'

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  archive: vi.fn(),
  close: vi.fn(),
  create: vi.fn()
}))
vi.mock('node:os', () => ({ homedir: () => '/original' }))
vi.mock('node:fs', () => ({ realpathSync: (path: string) => path }))
vi.mock('../native-session/hermes-session-lifecycle', () => ({
  readHermesSessionLifecycle: mocks.read
}))
vi.mock('../native-session/hermes-archive-owner', () => ({
  HermesArchiveOwner: class {
    constructor(options: unknown) {
      mocks.create(options)
    }
    setSessionArchived = mocks.archive
    close = mocks.close
  }
}))

const args = {
  agent: 'hermes',
  sessionId: 'session_native',
  executionHostId: 'local',
  filePath: '/original/.hermes/profiles/muse/sessions/session_native.json',
  archived: true
} as const

beforeEach(() => {
  vi.clearAllMocks()
  mocks.read
    .mockReset()
    .mockReturnValueOnce({ sessionId: args.sessionId, archived: false })
    .mockReturnValue({ sessionId: args.sessionId, archived: true })
  mocks.archive.mockReset().mockResolvedValue(undefined)
  mocks.close.mockReset().mockResolvedValue(undefined)
})

it('maps a SQLite-only thread to the same original profile owner', async () => {
  const filePath = '/original/.hermes/profiles/muse/state.db#session_native'
  expect(await setNativeHermesSessionArchived({ ...args, filePath })).toMatchObject({
    sessionId: args.sessionId,
    filePath,
    providerArchived: true
  })
  expect(mocks.create).toHaveBeenCalledWith({ hermesHome: '/original/.hermes', profile: 'muse' })
  expect(mocks.archive).toHaveBeenCalledWith(args.sessionId, true)
})

it('rejects a SQLite locator for another identity before the original operation', async () => {
  await expect(
    setNativeHermesSessionArchived({ ...args, filePath: '/original/.hermes/state.db#other' })
  ).rejects.toThrow('native_archive_source_mismatch')
  expect(mocks.create).not.toHaveBeenCalled()
})

it('uses the exact original profile and restores through the same native operation', async () => {
  expect(await setNativeHermesSessionArchived(args)).toEqual({
    agent: 'hermes',
    sessionId: args.sessionId,
    filePath: args.filePath,
    providerArchived: true
  })
  expect(mocks.create).toHaveBeenCalledWith({ hermesHome: '/original/.hermes', profile: 'muse' })
  expect(mocks.archive).toHaveBeenCalledWith(args.sessionId, true)
  expect(mocks.close).toHaveBeenCalledOnce()
  mocks.read
    .mockReturnValueOnce({ sessionId: args.sessionId, archived: true })
    .mockReturnValue({ sessionId: args.sessionId, archived: false })
  expect(
    (await setNativeHermesSessionArchived({ ...args, archived: false })).providerArchived
  ).toBe(false)
})

it.each(['foreign-root', 'wrong-file', 'missing-native-row'] as const)(
  'rejects %s before starting an owner',
  async (mode) => {
    if (mode === 'missing-native-row') {
      mocks.read.mockReset().mockReturnValue(null)
    }
    const input = {
      ...args,
      filePath:
        mode === 'foreign-root'
          ? '/other/sessions/session_native.json'
          : mode === 'wrong-file'
            ? '/original/.hermes/profiles/muse/sessions/other.json'
            : args.filePath
    }
    await expect(setNativeHermesSessionArchived(input)).rejects.toThrow()
    expect(mocks.create).not.toHaveBeenCalled()
  }
)

it('does not retry a native failure and always closes its owner', async () => {
  mocks.archive.mockRejectedValue(new Error('native unavailable'))
  await expect(setNativeHermesSessionArchived(args)).rejects.toThrow('native unavailable')
  expect(mocks.archive).toHaveBeenCalledOnce()
  expect(mocks.close).toHaveBeenCalledOnce()
})

it('rejects a mismatched readback or unverifiable owner close', async () => {
  mocks.read.mockReturnValue({ sessionId: args.sessionId, archived: false })
  await expect(setNativeHermesSessionArchived(args)).rejects.toThrow(
    'native_archive_readback_mismatch'
  )
  mocks.read.mockReturnValue({ sessionId: args.sessionId, archived: true })
  mocks.close.mockRejectedValue(new Error('hermes_process_exit_unverifiable'))
  await expect(setNativeHermesSessionArchived(args)).rejects.toThrow(
    'hermes_process_exit_unverifiable'
  )
})
