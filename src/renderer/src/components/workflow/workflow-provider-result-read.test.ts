import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ResultRef } from '../../../../shared/agent-studio/collaboration-kernel-types'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'

import { readWorkflowProviderResult } from './workflow-provider-result-read'

const reference: ResultRef = {
  schemaVersion: 1,
  refId: 'provider-message:ref',
  kind: 'provider_message',
  scope: { kind: 'task', id: 'task:run' },
  provider: 'codex',
  sessionId: 'session-1',
  messageId: 'message-1',
  ownerAgentId: 'agent-1'
}

const owner: ManagedAgentInstance = {
  id: 'agent-1',
  system: 'codex',
  displayName: 'Codex',
  workspaceId: 'workspace-1',
  workspacePath: '/tmp/workspace-1',
  createdAt: '2026-09-06T00:00:00.000Z',
  lastOpenedAt: null,
  tabId: null,
  providerSession: { key: 'session_id', id: 'session-1', transcriptPath: '/tmp/session.jsonl' }
}

describe('readWorkflowProviderResult', () => {
  const readSession = vi.fn()
  const readResultMaterialization = vi.fn()
  const listManagedAgents = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('window', {
      api: {
        nativeChat: { readSession },
        managedAgents: { list: listManagedAgents },
        workflow: { readResultMaterialization }
      }
    })
    listManagedAgents.mockResolvedValue([owner])
    readResultMaterialization.mockResolvedValue(null)
  })

  it('returns only the exact durable transcript message', async () => {
    const message = {
      id: 'message-1',
      role: 'assistant' as const,
      blocks: [{ type: 'text' as const, text: 'verified result' }],
      timestamp: 1,
      source: 'transcript' as const
    }
    readSession.mockResolvedValue({ messages: [{ ...message, id: 'other' }, message] })

    await expect(readWorkflowProviderResult(reference, owner)).resolves.toEqual({
      ok: true,
      text: 'verified result'
    })
    expect(readSession).toHaveBeenCalledWith('codex', 'session-1', 1000)
  })

  it('reads a Grok synthetic message id from the durable materialization first', async () => {
    const grokReference = {
      ...reference,
      provider: 'grok',
      messageId: 'grok-acp:live-turn:assistant'
    } as ResultRef
    const grokOwner = { ...owner, system: 'grok' as const }
    listManagedAgents.mockResolvedValue([grokOwner])
    readResultMaterialization.mockResolvedValue('R2_RECOVERY_OK')

    await expect(readWorkflowProviderResult(grokReference, grokOwner)).resolves.toEqual({
      ok: true,
      text: 'R2_RECOVERY_OK'
    })
    expect(readResultMaterialization).toHaveBeenCalledWith(grokReference)
    expect(readSession).not.toHaveBeenCalled()
  })

  it('uses a materialization for providers whose transcript fallback is unsafe', async () => {
    const hermesReference = { ...reference, provider: 'hermes' } as ResultRef
    const hermesOwner = { ...owner, system: 'hermes' as const }
    listManagedAgents.mockResolvedValue([hermesOwner])
    readResultMaterialization.mockResolvedValue('Hermes durable result')
    await expect(readWorkflowProviderResult(hermesReference, hermesOwner)).resolves.toMatchObject({
      ok: true,
      text: 'Hermes durable result'
    })
    expect(readSession).not.toHaveBeenCalled()
  })

  it('withholds providers whose missing-materialization fallback can resume a session', async () => {
    const hermesReference = { ...reference, provider: 'hermes' } as ResultRef
    const hermesOwner = { ...owner, system: 'hermes' as const }
    listManagedAgents.mockResolvedValue([hermesOwner])
    await expect(readWorkflowProviderResult(hermesReference, hermesOwner)).resolves.toEqual({
      ok: false,
      reason: 'unsupported'
    })
    expect(readSession).not.toHaveBeenCalled()
  })

  it('rejects hook-only data and a missing exact message id', async () => {
    readSession.mockResolvedValue({
      messages: [
        {
          id: 'message-1',
          role: 'assistant',
          blocks: [{ type: 'text', text: 'not durable' }],
          timestamp: 1,
          source: 'hook'
        }
      ]
    })
    await expect(readWorkflowProviderResult(reference, owner)).resolves.toEqual({
      ok: false,
      reason: 'message_not_found'
    })
  })

  it('rejects a non-assistant transcript message even when its id matches', async () => {
    readSession.mockResolvedValue({
      messages: [
        {
          id: 'message-1',
          role: 'user',
          blocks: [{ type: 'text', text: 'not a provider result' }],
          timestamp: 1,
          source: 'transcript'
        }
      ]
    })
    await expect(readWorkflowProviderResult(reference, owner)).resolves.toEqual({
      ok: false,
      reason: 'message_not_found'
    })
  })

  it('turns transcript read errors into an explicit read failure', async () => {
    readSession.mockRejectedValue(new Error('read failed'))
    await expect(readWorkflowProviderResult(reference, owner)).resolves.toEqual({
      ok: false,
      reason: 'read_failed'
    })
  })

  it('discards the result when the managed Agent rebinds during the read', async () => {
    readSession.mockResolvedValue({ messages: [] })
    listManagedAgents
      .mockResolvedValueOnce([owner])
      .mockResolvedValueOnce([owner])
      .mockResolvedValueOnce([
        { ...owner, providerSession: { key: 'session_id', id: 'session-2' } }
      ])
    await expect(readWorkflowProviderResult(reference, owner)).resolves.toEqual({
      ok: false,
      reason: 'identity_changed'
    })
  })

  it('rejects a stale workflow owner before reading the transcript', async () => {
    listManagedAgents.mockResolvedValue([
      { ...owner, providerSession: { key: 'session_id', id: 'session-2' } }
    ])
    await expect(readWorkflowProviderResult(reference, owner)).resolves.toEqual({
      ok: false,
      reason: 'identity_changed'
    })
    expect(readSession).not.toHaveBeenCalled()
  })

  it('discards a materialized result when the managed Agent rebinds during the read', async () => {
    readResultMaterialization.mockResolvedValue('stale result')
    listManagedAgents
      .mockResolvedValueOnce([owner])
      .mockResolvedValueOnce([
        { ...owner, providerSession: { key: 'session_id', id: 'session-2' } }
      ])
    await expect(readWorkflowProviderResult(reference, owner)).resolves.toEqual({
      ok: false,
      reason: 'identity_changed'
    })
    expect(readSession).not.toHaveBeenCalled()
  })
})
