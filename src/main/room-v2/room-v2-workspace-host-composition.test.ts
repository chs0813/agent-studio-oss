import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  createStudioCollaborationKernel,
  createStudioRoomV2
} from '../startup/studio-orchestration-runtime'
import type { ExecutionHostId } from '../../shared/execution-host'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type * as NativeSessionOwnerModule from '../native-session/native-session-owner'

const { readOwner } = vi.hoisted(() => ({ readOwner: vi.fn(() => null) }))
vi.mock('../native-session/native-session-owner', async (original) => ({
  ...(await original<typeof NativeSessionOwnerModule>()),
  readNativeSessionOwner: readOwner
}))

describe('production local Room workspace boundary', () => {
  it.each(['local', 'ssh:box', 'runtime:peer', null] as const)(
    'uses actual workspace metadata, not a non-null path, for %s',
    async (hostId) => {
      readOwner.mockClear()
      const directory = mkdtempSync(join(tmpdir(), 'room-workspace-owner-'))
      const kernel = createStudioCollaborationKernel(directory)
      if (!kernel) {
        throw new Error('kernel_unavailable')
      }
      const agent: ManagedAgentInstance = {
        id: 'agent-a',
        system: 'codex',
        displayName: '主控',
        workspaceId: `repo-a::${directory}`,
        workspacePath: directory,
        createdAt: '',
        lastOpenedAt: null,
        tabId: null,
        providerSession: { key: 'session_id', id: 'session-a' }
      }
      const runtime = createStudioRoomV2(
        directory,
        {
          getManagedAgentInstances: () => [agent],
          getRepos: () =>
            hostId
              ? [
                  {
                    id: 'repo-a',
                    path: directory,
                    displayName: 'App',
                    badgeColor: '',
                    addedAt: 0,
                    executionHostId: hostId satisfies ExecutionHostId
                  }
                ]
              : []
        },
        kernel
      )
      try {
        if (!runtime) {
          throw new Error('room_unavailable')
        }
        const now = new Date().toISOString()
        runtime.repository.createRoom({
          schemaVersion: 2,
          id: 'room-a',
          idempotencyKey: 'room-a',
          kind: 'group',
          title: 'Room',
          status: 'active',
          defaultPolicy: 'mention_only',
          createdBy: { kind: 'operator', id: 'owner' },
          createdAt: now,
          updatedAt: now
        })
        runtime.repository.putMember({
          schemaVersion: 2,
          roomId: 'room-a',
          agentId: agent.id,
          role: 'member',
          status: 'active',
          joinedAt: now
        })
        expect(() => runtime.reviewParticipant('room-a', agent.id)).toThrow()
        // Local reaches native provenance; remote/unresolved must stop before reading local owner data.
        expect(readOwner).toHaveBeenCalledTimes(hostId === 'local' ? 1 : 0)
      } finally {
        await runtime?.close()
        kernel.close()
        rmSync(directory, { recursive: true, force: true })
      }
    }
  )
})
