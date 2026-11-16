import { beforeEach, expect, it, vi } from 'vitest'
import type { AiVaultSession } from '../../shared/ai-vault-types'

const { listCached } = vi.hoisted(() => ({ listCached: vi.fn() }))
vi.mock('../ai-vault/cached-session-list', () => ({ listAiVaultSessions: listCached }))
import { scanLocalAiVaultSessions } from './ai-vault-local-scan'

beforeEach(() => {
  listCached.mockReset()
})

it.each([
  { agent: 'openclaw', providerArchived: false, available: true },
  { agent: 'openclaw', providerArchived: undefined, available: false },
  { agent: 'claude', providerArchived: false, available: false }
] as const)('projects only the original writable $agent owner capability', async (input) => {
  const session: AiVaultSession = {
    id: 'local:session',
    executionHostId: 'local',
    agent: input.agent,
    sessionId: 'session',
    title: 'Existing session',
    cwd: '/workspace',
    branch: null,
    model: null,
    filePath: '/original/state/openclaw.sqlite',
    codexHome: null,
    createdAt: null,
    updatedAt: null,
    modifiedAt: '2026-10-11T00:00:00Z',
    messageCount: 1,
    totalTokens: 0,
    previewMessages: [],
    queuedMessageCount: 0,
    subagentTranscriptCount: 0,
    resumeCommand: '',
    subagent: null,
    providerArchived: input.providerArchived
  }
  listCached.mockResolvedValue({ sessions: [session], issues: [], scannedAt: session.modifiedAt })
  const result = await scanLocalAiVaultSessions({ agents: [input.agent] })
  expect(result.sessions[0]?.providerArchiveAvailable === true).toBe(input.available)
  expect(result.sessions[0]?.providerArchived).toBe(input.providerArchived)
  expect(session).not.toHaveProperty('providerArchiveAvailable')
  expect(listCached).toHaveBeenCalledWith(expect.objectContaining({ agents: [input.agent] }), {
    signal: undefined
  })
})
