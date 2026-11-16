import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildOpenClawSqliteCandidatePath } from './session-scanner-openclaw-sqlite-paths'
import { setNativeOpenClawSessionArchived } from './session-native-archive-openclaw'

const mocks = vi.hoisted(() => ({ request: vi.fn(), stores: vi.fn(), lifecycle: vi.fn() }))
vi.mock('../native-session/openclaw-gateway-session-request', () => ({
  requestOpenClawGatewaySession: mocks.request
}))
vi.mock('../native-session/openclaw-acp-support', () => ({
  resolveOpenClawLaunch: () => ({
    command: 'original-env-wrapper',
    argsPrefix: ['env-file', 'original-secrets-wrapper']
  })
}))
vi.mock('../native-session/openclaw-sqlite-store', () => ({
  listOpenClawSqliteStorePaths: mocks.stores,
  OPENCLAW_SQLITE_STORE_NAME: 'openclaw.sqlite'
}))
vi.mock('../native-session/openclaw-sqlite-transcript-history', () => ({
  readOpenClawSqliteSessionLifecycle: mocks.lifecycle
}))
let root: string
let dbPath: string
const key = 'agent:main:existing-test-thread'
const originalId = 'original-gateway-uuid'
const descriptor = (archived: boolean, sessionId = originalId) => ({
  session: { key, sessionId, archived }
})
const args = (archived: boolean) => ({
  agent: 'openclaw' as const,
  executionHostId: 'local' as const,
  sessionId: key,
  filePath: dbPath,
  archived
})
beforeEach(() => {
  vi.resetAllMocks()
  root = realpathSync(mkdtempSync(join(tmpdir(), 'openclaw-archive-')))
  mkdirSync(join(root, 'state'))
  dbPath = join(root, 'state', 'openclaw.sqlite')
  writeFileSync(dbPath, '')
  vi.stubEnv('OPENCLAW_STATE_DIR', root)
  mocks.stores.mockReturnValue([dbPath])
  mocks.lifecycle.mockReturnValue({ sessionId: originalId, providerArchived: false })
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

describe('OpenClaw original archive owner', () => {
  it.each([true, false])(
    'uses the original wrapper and pins original identity for archived=%s',
    async (archived) => {
      mocks.request
        .mockResolvedValueOnce(descriptor(!archived))
        .mockResolvedValueOnce({ ok: true, key })
        .mockResolvedValueOnce(descriptor(archived))
      expect(await setNativeOpenClawSessionArchived(args(archived))).toMatchObject({
        agent: 'openclaw',
        sessionId: key,
        providerArchived: archived
      })
      expect(mocks.request).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          command: 'original-env-wrapper',
          argsPrefix: ['env-file', 'original-secrets-wrapper']
        }),
        'sessions.patch',
        { key, expectedSessionId: originalId, archived }
      )
      expect(mocks.request.mock.calls.map((call) => call[1])).toEqual([
        'sessions.describe',
        'sessions.patch',
        'sessions.describe'
      ])
    }
  )
  it('rejects a stale original identity before any mutation', async () => {
    mocks.request.mockResolvedValueOnce(descriptor(false, 'replacement-uuid'))
    await expect(setNativeOpenClawSessionArchived(args(true))).rejects.toThrow(
      'native_archive_session_mismatch'
    )
    expect(mocks.request).toHaveBeenCalledTimes(1)
  })
  it('does not fall back or retry a native rejection', async () => {
    mocks.request
      .mockResolvedValueOnce(descriptor(false))
      .mockRejectedValueOnce(new Error('native session is busy'))
    await expect(setNativeOpenClawSessionArchived(args(true))).rejects.toThrow(
      'native session is busy'
    )
    expect(mocks.request).toHaveBeenCalledTimes(2)
  })
  it('rejects a success whose original readback did not archive', async () => {
    mocks.request
      .mockResolvedValueOnce(descriptor(false))
      .mockResolvedValueOnce({ ok: true, key })
      .mockResolvedValueOnce(descriptor(false))
    await expect(setNativeOpenClawSessionArchived(args(true))).rejects.toThrow(
      'native_archive_readback_mismatch'
    )
  })
  it('rejects a path belonging to another owner before invoking the original CLI', async () => {
    mocks.stores.mockReturnValue([])
    await expect(setNativeOpenClawSessionArchived(args(true))).rejects.toThrow(
      'native_archive_source_outside_owner'
    )
    expect(mocks.request).not.toHaveBeenCalled()
  })
  it('rejects a transcript key that does not match the requested native key', async () => {
    await expect(
      setNativeOpenClawSessionArchived({
        ...args(true),
        filePath: buildOpenClawSqliteCandidatePath(dbPath, key),
        sessionId: 'agent:main:other'
      })
    ).rejects.toThrow('native_archive_source_outside_owner')
    expect(mocks.request).not.toHaveBeenCalled()
  })
  it('keeps a missing lifecycle owner unavailable instead of guessing from ACP replay', async () => {
    mocks.lifecycle.mockReturnValue(null)
    await expect(setNativeOpenClawSessionArchived(args(true))).rejects.toThrow(
      'native_archive_owner_unavailable'
    )
    expect(mocks.request).not.toHaveBeenCalled()
  })
})
