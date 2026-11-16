import { describe, expect, it } from 'vitest'
import { openClawSnapshotLaunch, parseOpenClawContextSnapshot } from './openclaw-context-snapshot'

const sessionKey = 'agent:main:studio-managed-agent-example'

describe('OpenClaw selected-session context snapshot', () => {
  it('reuses an explicit CLI and keeps the test runner out of the child environment', () => {
    const launch = openClawSnapshotLaunch('main', undefined, '/bin/echo')
    expect(launch.program).toBe('/bin/echo')
    expect(launch.args).toEqual(['sessions', '--agent', 'main', '--limit', '100', '--json'])
    expect(launch.env.VITEST).toBeUndefined()
  })

  it('uses only a fresh exact session row and marks the store counter as estimated', () => {
    const usage = parseOpenClawContextSnapshot(
      {
        sessions: [
          {
            key: 'agent:main:other',
            contextTokens: 200_000,
            totalTokens: 180_000,
            totalTokensFresh: true,
            updatedAt: 1_790_000_000_000
          },
          {
            key: sessionKey,
            contextTokens: 200_000,
            totalTokens: 13_191,
            totalTokensFresh: true,
            updatedAt: 1_790_244_856_080
          }
        ]
      },
      sessionKey
    )
    expect(usage).toMatchObject({
      measurement: 'current_context',
      usedTokens: 13_191,
      contextWindowTokens: 200_000,
      providerExact: false,
      source: 'openclaw_sessions_cli',
      updatedAt: new Date(1_790_244_856_080).toISOString()
    })
  })

  it.each([
    { totalTokensFresh: false, totalTokens: 10, contextTokens: 200_000 },
    { totalTokensFresh: true, totalTokens: 10, contextTokens: null },
    { totalTokensFresh: true, totalTokens: -1, contextTokens: 200_000 }
  ])('refuses stale or invalid occupancy values', (row) => {
    expect(
      parseOpenClawContextSnapshot(
        { sessions: [{ key: sessionKey, ...row, updatedAt: 1_790_244_856_080 }] },
        sessionKey
      )
    ).toBeNull()
  })

  it('never borrows a different agent session row', () => {
    expect(
      parseOpenClawContextSnapshot(
        {
          sessions: [
            {
              key: 'agent:main:other',
              contextTokens: 200_000,
              totalTokens: 13_191,
              totalTokensFresh: true,
              updatedAt: 1_790_244_856_080
            }
          ]
        },
        sessionKey
      )
    ).toBeNull()
  })
})
