import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ resolveRuntime: vi.fn(), listSessions: vi.fn() }))
vi.mock('../native-session/workbuddy-installed-runtime', () => ({
  resolveInstalledWorkBuddyRuntime: mocks.resolveRuntime
}))
vi.mock('../native-session/workbuddy-desktop-sessions', () => ({
  listWorkBuddyDesktopSessions: mocks.listSessions
}))

import { listWorkBuddyRuntimeSessions } from './session-runtime-workbuddy'

describe('original WorkBuddy runtime discovery', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.resolveRuntime.mockResolvedValue({ providerHome: '/original/workbuddy' })
    mocks.listSessions.mockReturnValue([
      {
        sessionId: 'native-sid',
        cwd: '/original/project',
        displayName: 'Original name',
        model: 'gateway/current-model',
        expertId: 'expert-original',
        createdAtMs: 1000,
        updatedAtMs: 2000,
        lastActivityAtMs: 3000,
        desktopStatus: 'running'
      }
    ])
  })

  it('preserves native identity and metadata without promoting desktop status to live execution', async () => {
    const rows = await listWorkBuddyRuntimeSessions({ limit: 12 })
    expect(mocks.listSessions).toHaveBeenCalledWith('/original/workbuddy/workbuddy.db', {
      limit: 12
    })
    expect(rows).toEqual([
      {
        session_id: 'native-sid',
        nativeArchive: {
          agent: 'workbuddy',
          sessionId: 'native-sid',
          filePath: '/original/workbuddy/workbuddy.db',
          executionHostId: 'local',
          archived: false
        },
        title: 'Original name',
        cwd: '/original/project',
        model: 'gateway/current-model',
        agent_id: 'expert-original',
        transport: 'acp',
        created_at: new Date(1000).toISOString(),
        modified_at: new Date(3000).toISOString()
      }
    ])
    expect(rows[0]).not.toHaveProperty('status')
  })

  it('surfaces archived original records without interpreting archive as live execution', async () => {
    const fixture = mocks.listSessions.mock.results[0]?.value ?? mocks.listSessions()
    mocks.listSessions.mockReturnValue(
      fixture.map((row: { desktopStatus: string }) => ({
        ...row,
        desktopStatus: 'archived'
      }))
    )
    const [row] = await listWorkBuddyRuntimeSessions({})
    expect(row.nativeArchive?.archived).toBe(true)
    expect(row).not.toHaveProperty('status')
  })

  it('keeps full metadata snapshots regardless of a previous watermark and rejects installation failures', async () => {
    expect(
      await listWorkBuddyRuntimeSessions({ since: new Date(3000).toISOString() })
    ).toHaveLength(1)
    expect(
      await listWorkBuddyRuntimeSessions({ since: new Date(3001).toISOString() })
    ).toHaveLength(1)
    mocks.resolveRuntime.mockRejectedValue(new Error('workbuddy_original_installation_unavailable'))
    await expect(listWorkBuddyRuntimeSessions({})).rejects.toThrow(
      'workbuddy_original_installation_unavailable'
    )
    expect(mocks.listSessions).toHaveBeenCalledTimes(2)
  })
})
