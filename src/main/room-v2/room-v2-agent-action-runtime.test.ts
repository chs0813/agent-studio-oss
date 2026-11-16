import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import { agentActionProvider } from './room-v2-agent-actions.fixture'
import { RoomV2Runtime } from './room-v2-runtime'

describe('Room runtime Agent action entry', () => {
  it('requires an authenticated host bridge and does not infer Agent authority from operator IPC', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-action-unconfigured-'))
    const runtime = new RoomV2Runtime(directory, { messages: [], agents: [] })
    try {
      await expect(runtime.executeAgentAction('claimed-agent', {})).rejects.toThrow(
        'transport_unavailable'
      )
    } finally {
      await runtime.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('routes an authenticated action through the real runtime owner and preserves replay across cold reopen', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-action-runtime-'))
    const kernelPath = join(directory, 'kernel.sqlite')
    const a = agentActionProvider('hermes', 'a')
    const b = agentActionProvider('codex', 'b')
    let kernel = new CollaborationKernelRepository(kernelPath)
    const construct = () =>
      new RoomV2Runtime(directory, { messages: [], agents: [] }, kernel, {
        adapters: new Map<string, NativeSessionAdapter>([
          ['hermes', a.adapter],
          ['codex', b.adapter]
        ]),
        coordinator: new CollaborationWakeCoordinator(kernel),
        resolveContext: (agentId) => ({
          provider: agentId === 'a' ? 'hermes' : 'codex',
          agentInstanceId: null,
          model: null,
          cwd: directory,
          ownerRef: `native-owner:v1:${agentId.repeat(64)}`
        }),
        resolveAgentActionCaller: (credential) =>
          credential === 'credential-a'
            ? { roomId: 'room-a', agentId: 'a', sessionRef: 'session-a', membershipEpoch: 0 }
            : null
      })
    let runtime = construct()
    const now = new Date().toISOString()
    try {
      runtime.repository.createRoom({
        schemaVersion: 2,
        id: 'room-a',
        idempotencyKey: 'room-a',
        kind: 'group',
        title: 'Runtime room',
        status: 'active',
        defaultPolicy: 'mention_only',
        createdBy: { kind: 'operator', id: 'owner' },
        createdAt: now,
        updatedAt: now
      })
      for (const agentId of ['a', 'b']) {
        runtime.repository.putMember({
          schemaVersion: 2,
          roomId: 'room-a',
          agentId,
          role: 'member',
          status: 'active',
          joinedAt: now
        })
      }
      const initial = runtime.repository.appendEvent({
        schemaVersion: 2,
        id: 'initial',
        idempotencyKey: 'initial',
        roomId: 'room-a',
        type: 'message',
        actor: { kind: 'operator', id: 'owner' },
        subjectAgentId: 'a',
        body: 'Read this',
        correlationId: 'initial',
        createdAt: now
      }).event
      await runtime.deliver(initial)
      kernel.putGrant({
        schemaVersion: 1,
        grantId: 'grant-a',
        subjectAgentId: 'a',
        scope: { kind: 'room', id: 'room-a' },
        actions: ['room.post', 'room.wake'],
        status: 'active',
        issuedBy: 'owner',
        issuedAt: now,
        versionHash: 'v1'
      })
      const action = {
        action: 'a2a.send_message_to_agent',
        roomId: 'room-a',
        grantId: 'grant-a',
        targetAgentId: 'b',
        idempotencyKey: 'question',
        seenSequence: initial.sequence,
        body: 'Review this'
      }
      await expect(runtime.executeAgentAction('untrusted', action)).rejects.toThrow('caller_denied')
      const sent = await runtime.executeAgentAction('credential-a', action)
      await vi.waitFor(() => expect(a.adapter.send).toHaveBeenCalledTimes(2))
      expect(sent.wake?.state).toBe('completed')
      await runtime.close()
      kernel.close()
      kernel = new CollaborationKernelRepository(kernelPath)
      runtime = construct()
      expect(runtime.getStatus().ready).toBe(true)
      const replay = await runtime.executeAgentAction('credential-a', action)
      expect(replay.replayed).toBe(true)
      expect(replay.wake?.state).toBe('completed')
      expect(b.adapter.send).toHaveBeenCalledTimes(1)
      expect(a.adapter.send).toHaveBeenCalledTimes(2)
      expect(runtime.repository.countAgentRequests('room-a', 'grant-a')).toBe(1)
    } finally {
      await runtime.close()
      kernel.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
