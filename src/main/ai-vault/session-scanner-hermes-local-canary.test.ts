import { describe, expect, it } from 'vitest'
import { scanAiVaultSessions } from './session-scanner'

describe('local Hermes profile discovery canary', () => {
  it.runIf(process.env.ORCA_LOCAL_HERMES_CANARY === '1')(
    'discovers the long-lived local profiles without reading message bodies',
    async () => {
      const result = await scanAiVaultSessions({
        agents: ['hermes'],
        limitPerAgent: 100,
        summaryOnly: true,
        platform: 'darwin'
      })
      const profiles = new Set(
        result.sessions.flatMap((session) => {
          const match = session.filePath.match(/\/profiles\/([^/]+)\/sessions\//)
          return match?.[1] ? [match[1]] : []
        })
      )

      expect(result.issues).toEqual([])
      expect([...profiles]).toEqual(expect.arrayContaining(['muse', 'seer', 'trader']))
    }
  )
})
