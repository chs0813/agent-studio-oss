import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import { RoomV2RegistryContextResolver } from './room-v2-registry-context'
import { RoomV2NativeConversations } from './room-v2-native-conversations'
import { RoomV2Repository } from './room-v2-repository'

const cleanups: (() => void)[] = []
afterEach(() =>
  cleanups
    .splice(0)
    .toReversed()
    .forEach((cleanup) => cleanup())
)

it.each(['claude', 'grok'] as const)(
  'keeps the %s Room thread after switching its private session, including cold reopen',
  async (provider) => {
    const root = mkdtempSync(join(tmpdir(), 'room-primary-switch-'))
    const cwd = join(root, 'work')
    mkdirSync(cwd)
    cleanups.push(() => rmSync(root, { recursive: true, force: true }))
    let home = join(root, provider)
    const transcript = (id: string) =>
      provider === 'claude'
        ? join(home, 'projects', 'work', `${id}.jsonl`)
        : join(home, 'sessions', encodeURIComponent(cwd), id, 'chat_history.jsonl')
    const writeSession = (id: string) => {
      const path = transcript(id)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, `${JSON.stringify({ sessionId: id })}\n`)
      return path
    }
    const agent: ManagedAgentInstance = {
      id: 'agent-a',
      system: provider,
      displayName: 'A',
      workspaceId: 'local',
      workspacePath: cwd,
      createdAt: '2026-10-17T00:00:00.000Z',
      lastOpenedAt: null,
      tabId: null,
      providerSession: {
        key: 'session_id',
        id: 'private-a',
        transcriptPath: writeSession('private-a')
      }
    }
    const resolver = new RoomV2RegistryContextResolver({
      listAgents: () => [agent],
      isLocalWorkspace: () => true,
      resolveNativeOwner: () => ({ provider, home, profile: null })
    })
    let repository = new RoomV2Repository(join(root, 'room.sqlite'))
    cleanups.push(() => repository.close())
    const now = '2026-10-17T00:00:00.000Z'
    repository.createRoom({
      schemaVersion: 2,
      id: 'room-a',
      idempotencyKey: 'room-a',
      kind: 'group',
      title: 'A',
      status: 'active',
      defaultPolicy: 'mention_only',
      createdBy: { kind: 'operator', id: 'owner' },
      createdAt: now,
      updatedAt: now
    })
    repository.putMember({
      schemaVersion: 2,
      roomId: 'room-a',
      agentId: agent.id,
      role: 'member',
      status: 'active',
      joinedAt: now
    })
    const adapter: NativeSessionAdapter = {
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.hermesGateway,
      createSession: vi.fn(async () => {
        writeSession('room-child')
        return { runtimeSessionId: 'room-child', providerSessionId: 'room-child' }
      }),
      resume: vi.fn().mockResolvedValue({ runtimeSessionId: 'room-child', messages: [] }),
      send: vi.fn(),
      abort: vi.fn(),
      onEvent: vi.fn(() => () => {}),
      close: vi.fn()
    }
    const service = () =>
      new RoomV2NativeConversations(repository, {
        adapters: new Map([[provider, adapter]]),
        resolveContext: (...args) => resolver.resolve(...args)
      })
    await service().open('room-a', agent.id)
    const original = repository.getConversationCreation('room-a', agent.id)
    agent.providerSession = {
      key: 'session_id',
      id: 'private-b',
      transcriptPath: writeSession('private-b')
    }
    repository.close()
    repository = new RoomV2Repository(join(root, 'room.sqlite'))
    const reopened = service()
    const opened = await reopened.open('room-a', agent.id)
    expect(opened.binding.sessionId).toBe('room-child')
    expect(() => reopened.assertCurrent('room-a', agent.id, opened)).not.toThrow()
    expect(reopened.reviewParticipant('room-a', agent.id).roomBinding.ownerRef).toBe(
      original?.context.ownerRef
    )
    expect(repository.getConversationCreation('room-a', agent.id)).toEqual(original)
    expect(adapter.createSession).toHaveBeenCalledTimes(1)
    expect(adapter.resume).toHaveBeenCalledTimes(1)

    agent.workspacePath = root
    await expect(reopened.open('room-a', agent.id)).rejects.toThrow(
      'room_creation_context_conflict'
    )
    agent.workspacePath = cwd
    rmSync(transcript('room-child'))
    await expect(reopened.open('room-a', agent.id)).rejects.toThrow()
    home = join(root, 'foreign-home')
    writeSession('room-child')
    agent.providerSession = {
      key: 'session_id',
      id: 'foreign',
      transcriptPath: writeSession('foreign')
    }
    await expect(reopened.open('room-a', agent.id)).rejects.toThrow()
    expect(adapter.resume).toHaveBeenCalledTimes(1)
  }
)
