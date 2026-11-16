import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  listOpenClawSqliteSessions,
  listOpenClawSqliteStorePaths
} from '../native-session/openclaw-sqlite-store'
import { OpenClawAcpSessionAdapter } from '../native-session/openclaw-acp'
import { scanAiVaultSessions } from './session-scanner'

const expectedAgentIds = ['main', 'jace', 'rose'] as const

async function latestGatewayKey(agentId: string): Promise<string> {
  const sessions = listOpenClawSqliteStorePaths(join(homedir(), '.openclaw')).flatMap((dbPath) =>
    listOpenClawSqliteSessions(dbPath, 1_000)
  )
  const sessionKey = sessions
    .filter((session) => session.sessionKey.startsWith(`agent:${agentId}:`))
    .toSorted((left, right) => right.updatedAt - left.updatedAt)[0]?.sessionKey
  expect(sessionKey).toMatch(new RegExp(`^agent:${agentId}:`, 'u'))
  return sessionKey!
}

describe('local OpenClaw Agent registry canary', () => {
  it.runIf(process.env.ORCA_LOCAL_OPENCLAW_CANARY === '1')(
    'discovers provider session keys for all configured local Agents',
    async () => {
      const result = await scanAiVaultSessions({
        agents: ['openclaw'],
        limitPerAgent: 1_000,
        summaryOnly: true,
        platform: 'darwin'
      })
      const authoritative = result.sessions.filter((session) =>
        /^agent:[^:]+:.+$/u.test(session.sessionId)
      )
      const agentIds = authoritative.map((session) => session.sessionId.split(':')[1])

      expect(result.issues).toEqual([])
      expect(agentIds).toEqual(expect.arrayContaining([...expectedAgentIds]))
      expect(
        authoritative.every((session) => session.resumeCommand.includes('openclaw tui --session'))
      ).toBe(true)
    }
  )

  it.runIf(process.env.ORCA_LOCAL_OPENCLAW_CANARY === '1')(
    'replays history for an existing session from every configured Agent',
    async () => {
      const adapter = new OpenClawAcpSessionAdapter({ requestTimeoutMs: 30_000 })
      try {
        for (const agentId of expectedAgentIds) {
          const sessionKey = await latestGatewayKey(agentId)
          const resumed = await adapter.resume({
            agent: 'openclaw',
            sessionId: sessionKey,
            cwd: homedir()
          })
          expect(resumed.runtimeSessionId).toBe(sessionKey)
          expect(resumed.messages.length).toBeGreaterThan(0)
        }
      } finally {
        await adapter.close()
      }
    },
    30_000
  )

  it.runIf(process.env.ORCA_REAL_OPENCLAW_SEND === '1')(
    'creates a durable Jace conversation and receives a final reply',
    async () => {
      const managedAgentId = `managed-agent-${randomUUID()}`
      const key = `agent:jace:studio-${managedAgentId}`
      const createdKeys: string[] = []
      const adapter = new OpenClawAcpSessionAdapter({
        requestTimeoutMs: 90_000,
        onSessionCreated: (binding) => createdKeys.push(binding.sessionId)
      })
      try {
        const binding = {
          agent: 'openclaw',
          sessionId: key,
          managedAgentId,
          agentInstanceId: 'jace',
          cwd: homedir()
        }
        const created = await adapter.createSession(binding)
        expect(created.runtimeSessionId).toBe(key)
        expect(createdKeys).toEqual([key])
        const receipt = await adapter.sendWithReceipt(binding, '仅回复 OPENCLAW_JACE_CANARY_OK')
        expect(receipt.turnId).toBeTruthy()
        const history = await adapter.readHistory(binding, 12)
        expect(history?.some((message) => message.role === 'assistant')).toBe(true)
        expect(adapter.getContext(binding).contextUsage?.measurement).toBe('current_context')
      } finally {
        await adapter.close()
      }
    },
    120_000
  )
})
