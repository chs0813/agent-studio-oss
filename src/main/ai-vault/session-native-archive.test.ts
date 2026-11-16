import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ roots: new Array<string>(), request: vi.fn(), run: vi.fn() }))
vi.mock('./session-scanner-agent-sources', () => ({
  AI_VAULT_AGENT_SOURCES: { codex: { rootDirs: () => mocks.roots } }
}))
vi.mock('../codex/codex-app-server-session', () => ({ runCodexAppServerSession: mocks.run }))
vi.mock('../codex-cli/command', () => ({ resolveCodexCommand: () => 'codex' }))
import { setNativeSessionArchived } from './session-native-archive'

let home: string
let file: string
const sid = 'existing-thread'
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'native-archive-')))
  mkdirSync(join(home, 'sessions'))
  mkdirSync(join(home, 'archived_sessions'))
  file = join(home, 'sessions', 'rollout.jsonl')
  writeFileSync(file, '')
  mocks.roots = [join(home, 'sessions'), join(home, 'archived_sessions')]
  mocks.request.mockReset()
  mocks.run.mockReset().mockImplementation((_invocation, body) => body({ request: mocks.request }))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))
const args = () => ({
  agent: 'codex',
  sessionId: sid,
  executionHostId: 'local',
  filePath: file,
  codexHome: home,
  archived: true
})
const response = (path: string, id = sid, status = 'notLoaded') => ({
  thread: { id, path, status: { type: status } }
})

describe('original native archive owner', () => {
  it('accepts a discovered source alias while retaining canonical owner checks', async () => {
    const alias = join(home, 'source-alias')
    symlinkSync(join(home, 'sessions'), alias, process.platform === 'win32' ? 'junction' : 'dir')
    mocks.roots.splice(0, mocks.roots.length, join(home, 'missing'), alias)
    const archived = join(home, 'archived_sessions', 'rollout.jsonl')
    writeFileSync(archived, '')
    mocks.request
      .mockResolvedValueOnce(response(file))
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(response(archived))
    expect(await setNativeSessionArchived(args())).toMatchObject({
      filePath: archived,
      codexHome: home,
      providerArchived: true
    })
  })

  it('pins the discovered home and verifies native archive readback without resuming', async () => {
    const archived = join(home, 'archived_sessions', 'rollout.jsonl')
    writeFileSync(archived, '')
    mocks.request
      .mockResolvedValueOnce(response(file))
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(response(archived))
    expect(await setNativeSessionArchived(args())).toEqual({
      sessionId: sid,
      filePath: archived,
      codexHome: home,
      providerArchived: true
    })
    expect(mocks.run.mock.calls[0][0].env).toEqual({ CODEX_HOME: home })
    expect(mocks.request.mock.calls.map(([method]) => method)).toEqual([
      'thread/read',
      'thread/archive',
      'thread/read'
    ])
  })
  it('restores through the native unarchive method and retains the same SID', async () => {
    file = join(home, 'archived_sessions', 'rollout.jsonl')
    writeFileSync(file, '')
    const active = join(home, 'sessions', 'rollout.jsonl')
    writeFileSync(active, '')
    mocks.request
      .mockResolvedValueOnce(response(file))
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(response(active))
    expect(await setNativeSessionArchived({ ...args(), archived: false })).toMatchObject({
      sessionId: sid,
      providerArchived: false,
      filePath: active
    })
    expect(mocks.request.mock.calls[1][0]).toBe('thread/unarchive')
  })
  it.each(['ssh:remote', 'runtime:remote', 'bad-host'])(
    'never mutates a local owner for %s',
    async (host) => {
      await expect(setNativeSessionArchived({ ...args(), executionHostId: host })).rejects.toThrow()
      expect(mocks.run).not.toHaveBeenCalled()
    }
  )
  it('rejects an unknown home before provider startup', async () => {
    mocks.roots = []
    await expect(setNativeSessionArchived(args())).rejects.toThrow(
      'native_archive_source_outside_owner'
    )
    expect(mocks.run).not.toHaveBeenCalled()
  })
  it.each([
    response('/elsewhere/rollout.jsonl'),
    response('ignored', 'other-thread'),
    response('ignored', sid, 'active')
  ])('rejects mismatched or busy native ownership', async (native) => {
    mocks.request.mockResolvedValueOnce(native)
    await expect(setNativeSessionArchived(args())).rejects.toThrow()
    expect(mocks.request).toHaveBeenCalledTimes(1)
  })
  it('does not report success when the provider readback remains active', async () => {
    mocks.request
      .mockResolvedValueOnce(response(file))
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(response(file))
    await expect(setNativeSessionArchived(args())).rejects.toThrow(
      'native_archive_readback_mismatch'
    )
  })
  it('propagates original provider rejection without retrying', async () => {
    mocks.request
      .mockResolvedValueOnce(response(file))
      .mockRejectedValueOnce(new Error('provider busy'))
    await expect(setNativeSessionArchived(args())).rejects.toThrow('provider busy')
    expect(mocks.request).toHaveBeenCalledTimes(2)
  })
})
