import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scanAiVaultSessions } from './session-scanner'
import { isolatedScanRoots } from './session-scanner-test-fixtures'

const tempRoots: string[] = []

afterEach(async () => {
  await Promise.all(tempRoots.map((root) => rm(root, { recursive: true, force: true })))
  tempRoots.length = 0
})

describe('Hermes profile session discovery', () => {
  it('discovers profile sessions as separate Agent identities', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-ai-vault-hermes-profiles-'))
    tempRoots.push(root)
    const roots = isolatedScanRoots(root)
    await mkdir(roots.hermesSessionsDir, { recursive: true })
    await writeFile(
      join(roots.hermesSessionsDir, 'session_main.json'),
      JSON.stringify({
        session_id: 'main-session',
        session_start: '2026-05-01T10:00:00.000Z',
        last_updated: '2026-05-01T10:00:01.000Z',
        messages: [{ role: 'user', content: 'main' }]
      })
    )
    await mkdir(join(roots.hermesProfilesDir, 'trader', 'sessions'), { recursive: true })
    await writeFile(
      join(roots.hermesProfilesDir, 'trader', 'sessions', 'session_trader.json'),
      JSON.stringify({
        session_id: 'trader-session',
        session_start: '2026-05-01T11:00:00.000Z',
        last_updated: '2026-05-01T11:00:01.000Z',
        messages: [{ role: 'user', content: 'trader' }]
      })
    )
    const result = await scanAiVaultSessions({ ...roots, agents: ['hermes'], platform: 'darwin' })
    expect(result.issues).toEqual([])
    expect(result.sessions).toHaveLength(2)
    expect(result.sessions.map((session) => session.sessionId).sort()).toEqual([
      'main-session',
      'trader-session'
    ])
    expect(
      result.sessions.find((session) => session.sessionId === 'trader-session')?.filePath
    ).toBe(join(roots.hermesProfilesDir, 'trader', 'sessions', 'session_trader.json'))
  })

  it('discovers the newest session from each profile registry', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-ai-vault-hermes-profile-registry-'))
    tempRoots.push(root)
    const roots = isolatedScanRoots(root)
    await mkdir(roots.hermesSessionsDir, { recursive: true })

    for (const profile of ['muse', 'seer']) {
      const sessionsDir = join(roots.hermesProfilesDir, profile, 'sessions')
      await mkdir(sessionsDir, { recursive: true })
      await writeFile(
        join(sessionsDir, 'sessions.json'),
        JSON.stringify({
          _README: 'Hermes gateway session registry',
          [`agent:main:test:${profile}:old`]: {
            session_id: `${profile}-old`,
            created_at: '2026-05-01T09:00:00.000Z',
            updated_at: '2026-05-01T09:01:00.000Z',
            display_name: `${profile} old`,
            total_tokens: 10
          },
          [`agent:main:test:${profile}:current`]: {
            session_id: `${profile}-current`,
            created_at: '2026-05-01T10:00:00.000Z',
            updated_at: '2026-05-01T10:01:00.000Z',
            display_name: `${profile} current`,
            total_tokens: 20
          }
        })
      )
    }
    const emptySessionsDir = join(roots.hermesProfilesDir, 'empty', 'sessions')
    await mkdir(emptySessionsDir, { recursive: true })
    await writeFile(
      join(emptySessionsDir, 'sessions.json'),
      JSON.stringify({ _README: 'Registry without a resumable session' })
    )

    const result = await scanAiVaultSessions({ ...roots, agents: ['hermes'], platform: 'darwin' })

    expect(result.issues).toEqual([])
    expect(result.sessions).toHaveLength(2)
    expect(result.sessions.map((session) => session.sessionId).sort()).toEqual([
      'muse-current',
      'seer-current'
    ])
    expect(result.sessions.map((session) => session.title).sort()).toEqual([
      'muse current',
      'seer current'
    ])
    expect(result.sessions.map((session) => session.totalTokens)).toEqual([20, 20])
  })
})
