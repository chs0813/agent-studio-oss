import { describe, expect, it } from 'vitest'
import { buildRuntimeSourceEntry } from './build-runtime-source-entry'
import { projectSessions } from './session-projection'
import { isAgentSessionArchived } from './agent-session-archive'

describe('runtime native archive metadata', () => {
  const nativeArchive = {
    agent: 'workbuddy',
    sessionId: 'native',
    archived: true,
    executionHostId: 'local',
    filePath: '/original/workbuddy.db'
  }

  it('preserves original archive state through projection and hides it by default', () => {
    const row = buildRuntimeSourceEntry({ session_id: 'native', nativeArchive }, 'workbuddy')
    const [entry] = projectSessions([], new Map(), [row])
    expect(entry.nativeArchive).toEqual(nativeArchive)
    expect(isAgentSessionArchived(entry, new Set())).toBe(true)
  })

  it('rejects a foreign system or session instead of exposing its native mutation', () => {
    expect(
      buildRuntimeSourceEntry({ session_id: 'other', nativeArchive }, 'workbuddy').nativeArchive
    ).toBeUndefined()
    expect(
      buildRuntimeSourceEntry({ session_id: 'native', nativeArchive }, 'claude').nativeArchive
    ).toBeUndefined()
    expect(
      buildRuntimeSourceEntry(
        {
          session_id: 'native',
          nativeArchive: {
            ...nativeArchive,
            executionHostId: 'runtime:foreign'
          }
        },
        'workbuddy'
      ).nativeArchive
    ).toBeUndefined()
  })
})
