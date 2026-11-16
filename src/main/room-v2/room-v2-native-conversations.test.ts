import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { RoomV2CreationContext } from '../../shared/room-v2-conversation-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import { RoomV2NativeConversations } from './room-v2-native-conversations'
import { RoomV2Repository } from './room-v2-repository'

const NOW = '2026-08-30T08:00:00.000Z'
const context = {
  provider: 'hermes' as const,
  cwd: '/tmp/room-work',
  agentInstanceId: 'research',
  model: 'chosen-model'
}
const repositories: RoomV2Repository[] = []
const directories: string[] = []
afterEach(() => {
  for (const repository of repositories.splice(0)) {
    repository.close()
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function seed(repository: RoomV2Repository, roomId = 'room-a') {
  repository.createRoom({
    schemaVersion: 2,
    id: roomId,
    idempotencyKey: roomId,
    kind: 'group',
    title: roomId,
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: NOW,
    updatedAt: NOW
  })
  repository.putMember({
    schemaVersion: 2,
    roomId,
    agentId: 'agent-a',
    role: 'member',
    status: 'active',
    joinedAt: NOW
  })
}

function fixture(path = ':memory:') {
  const repository = new RoomV2Repository(path)
  repositories.push(repository)
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.hermesGateway,
    createSession: vi
      .fn()
      .mockResolvedValue({ runtimeSessionId: 'runtime-a', providerSessionId: 'stored-a' }),
    resume: vi.fn().mockResolvedValue({ runtimeSessionId: 'runtime-reopened', messages: [] }),
    send: vi.fn(),
    abort: vi.fn(),
    onEvent: vi.fn(() => () => {}),
    close: vi.fn()
  }
  const resolveContext = vi.fn((): RoomV2CreationContext => context)
  const service = new RoomV2NativeConversations(repository, {
    adapters: new Map([
      ['hermes', adapter],
      ['codex', adapter]
    ]),
    resolveContext,
    now: () => new Date(NOW),
    createClaimId: () => crypto.randomUUID()
  })
  return { repository, adapter, resolveContext, service }
}

describe('Room native conversation ownership', () => {
  it('retries original indexing on the durable SID without another provider creation', async () => {
    const { repository, adapter, service } = fixture()
    seed(repository)
    const ensure = vi
      .fn()
      .mockRejectedValueOnce(new Error('original_owner_unavailable'))
      .mockResolvedValue(undefined)
    adapter.ensureCreatedSession = ensure
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow('original_owner_unavailable')
    expect(repository.getConversationCreation('room-a', 'agent-a')?.state).toBe('bound')
    expect(repository.getConversationBinding('room-a', 'agent-a')?.sessionRef).toBe('stored-a')
    expect(adapter.send).not.toHaveBeenCalled()
    const opened = await service.open('room-a', 'agent-a')
    expect(opened.binding.sessionId).toBe('stored-a')
    expect(adapter.createSession).toHaveBeenCalledTimes(1)
    expect(ensure).toHaveBeenCalledTimes(2)
    expect(ensure).toHaveBeenLastCalledWith(opened.binding)
  })
  it('freezes only current active Room bindings without creating or sending provider work', async () => {
    const { repository, adapter, service, resolveContext } = fixture()
    const scopedContext = { ...context, ownerRef: `native-owner:v1:${'a'.repeat(64)}` }
    resolveContext.mockReturnValue(scopedContext)
    seed(repository)
    expect(() => service.reviewParticipant('room-a', 'agent-a')).toThrow(
      'workflow_review_room_binding_unavailable'
    )
    expect(adapter.createSession).not.toHaveBeenCalled()
    await service.open('room-a', 'agent-a')
    expect(service.reviewParticipant('room-a', 'agent-a')).toMatchObject({
      actorId: 'studio:managed-agent:agent-a',
      systemId: 'hermes',
      sessionId: 'stored-a',
      roomBinding: { agentId: 'agent-a', ownerRef: scopedContext.ownerRef }
    })
    expect(() => service.reviewParticipant('other-room', 'agent-a')).toThrow(
      'room_creation_room_inactive'
    )
    resolveContext.mockReturnValue({
      ...scopedContext,
      ownerRef: `native-owner:v1:${'b'.repeat(64)}`
    })
    expect(() => service.reviewParticipant('room-a', 'agent-a')).toThrow(
      'room_creation_context_conflict'
    )
    resolveContext.mockReturnValue(scopedContext)
    const member = repository.listMembers('room-a')[0]
    repository.putMember({ ...member, status: 'left' })
    repository.putMember({ ...member, status: 'active' })
    expect(() => service.reviewParticipant('room-a', 'agent-a')).toThrow(
      'room_membership_generation_changed'
    )
    expect(adapter.createSession).toHaveBeenCalledTimes(1)
    expect(adapter.send).not.toHaveBeenCalled()
  })

  it('has no provider effects on construction; creates only a Room binding with durable id', async () => {
    const { repository, adapter, service } = fixture()
    seed(repository)
    expect(adapter.createSession).not.toHaveBeenCalled()
    const opened = await service.open('room-a', 'agent-a')
    expect(adapter.createSession).toHaveBeenCalledWith({
      agent: 'hermes',
      sessionId: '',
      managedAgentId: 'agent-a',
      cwd: context.cwd,
      agentInstanceId: 'research',
      model: 'chosen-model'
    })
    expect(opened.binding.sessionId).toBe('stored-a')
    expect(opened.runtimeSessionId).toBe('runtime-a')
    expect(repository.getConversationBinding('room-a', 'agent-a')?.sessionRef).toBe('stored-a')
    expect(repository.getConversationCreation('room-a', 'agent-a')?.state).toBe('bound')
    expect(adapter.send).not.toHaveBeenCalled()
  })

  it('resumes the same durable id and selectors after database reopen', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-native-'))
    directories.push(directory)
    const path = join(directory, 'room.sqlite')
    const first = fixture(path)
    const verified = { ...context, ownerRef: `native-owner:v1:${'a'.repeat(64)}` }
    first.resolveContext.mockReturnValue(verified)
    seed(first.repository)
    await first.service.open('room-a', 'agent-a')
    first.repository.close()
    repositories.splice(repositories.indexOf(first.repository), 1)
    const second = fixture(path)
    second.resolveContext.mockReturnValue(verified)
    const opened = await second.service.open('room-a', 'agent-a')
    expect(second.adapter.createSession).not.toHaveBeenCalled()
    expect(second.adapter.resume).toHaveBeenCalledWith(opened.binding)
    expect(opened.binding).toMatchObject({
      sessionId: 'stored-a',
      agentInstanceId: 'research',
      model: 'chosen-model'
    })
    expect(opened.runtimeSessionId).toBe('runtime-reopened')
    expect(second.repository.getConversationCreation('room-a', 'agent-a')?.context.ownerRef).toBe(
      verified.ownerRef
    )
  })

  it('does not issue another create while the original provider request is unresolved', async () => {
    const { repository, adapter, service } = fixture()
    seed(repository)
    let finish!: (value: { runtimeSessionId: string; providerSessionId: string }) => void
    vi.mocked(adapter.createSession!).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const pending = service.open('room-a', 'agent-a')
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow('room_creation_needs_attention')
    finish({ runtimeSessionId: 'runtime-a', providerSessionId: 'stored-a' })
    await pending
    expect(adapter.createSession).toHaveBeenCalledTimes(1)
  })

  it('isolates two Rooms for one Agent', async () => {
    const { repository, adapter, service } = fixture()
    seed(repository)
    seed(repository, 'room-b')
    vi.mocked(adapter.createSession!)
      .mockResolvedValueOnce({ runtimeSessionId: 'runtime-a', providerSessionId: 'stored-a' })
      .mockResolvedValueOnce({ runtimeSessionId: 'runtime-b', providerSessionId: 'stored-b' })
    expect((await service.open('room-a', 'agent-a')).binding.sessionId).toBe('stored-a')
    expect((await service.open('room-b', 'agent-a')).binding.sessionId).toBe('stored-b')
  })

  it('does not persist a Hermes runtime handle when the stored id is absent', async () => {
    const { repository, adapter, service } = fixture()
    seed(repository)
    vi.mocked(adapter.createSession!).mockResolvedValue({ runtimeSessionId: 'transient-only' })
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow(
      'room_native_create_unconfirmed'
    )
    expect(repository.getConversationBinding('room-a', 'agent-a')).toBeNull()
    expect(repository.getConversationCreation('room-a', 'agent-a')?.state).toBe('needs_attention')
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow('room_creation_needs_attention')
    expect(adapter.createSession).toHaveBeenCalledTimes(1)
  })

  it('accepts Codex thread id as durable identity, without assuming a profile', async () => {
    const { repository, adapter, service, resolveContext } = fixture()
    seed(repository)
    resolveContext.mockReturnValue({
      ...context,
      provider: 'codex',
      agentInstanceId: null
    } as never)
    vi.mocked(adapter.createSession!).mockResolvedValue({ runtimeSessionId: 'thread-a' })
    const opened = await service.open('room-a', 'agent-a')
    expect(opened.binding).toMatchObject({
      agent: 'codex',
      sessionId: 'thread-a',
      model: 'chosen-model'
    })
    expect(opened.binding).not.toHaveProperty('agentInstanceId')
  })

  it('rejects a provider outside the Room native contract before claiming or creating', async () => {
    const { repository, adapter, service, resolveContext } = fixture()
    seed(repository)
    resolveContext.mockReturnValue({ ...context, provider: 'gemini' } as never)
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow('room_native_context_invalid')
    expect(repository.getConversationCreation('room-a', 'agent-a')).toBeNull()
    expect(adapter.createSession).not.toHaveBeenCalled()
  })

  it('fails closed for a missing verified owner, relative cwd, and invalid profile', async () => {
    const { repository, adapter, service, resolveContext } = fixture()
    seed(repository)
    resolveContext.mockReturnValue(null as never)
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow('room_native_owner_unavailable')
    resolveContext.mockReturnValue({ ...context, cwd: '.' })
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow('room_native_context_invalid')
    resolveContext.mockReturnValue({ ...context, agentInstanceId: '../private' })
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow('room_native_context_invalid')
    expect(adapter.createSession).not.toHaveBeenCalled()
  })

  it('accepts an explicit null cwd for a verified floating workspace', async () => {
    const { repository, adapter, service, resolveContext } = fixture()
    seed(repository)
    resolveContext.mockReturnValue({ ...context, cwd: null } as never)

    await service.open('room-a', 'agent-a')

    expect(adapter.createSession).toHaveBeenCalledWith({
      agent: 'hermes',
      sessionId: '',
      managedAgentId: 'agent-a',
      agentInstanceId: 'research',
      model: 'chosen-model'
    })
  })

  it('rejects native owner context drift before resuming', async () => {
    const { repository, adapter, service, resolveContext } = fixture()
    seed(repository)
    await service.open('room-a', 'agent-a')
    resolveContext.mockReturnValue({ ...context, agentInstanceId: 'different' })
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow(
      'room_creation_context_conflict'
    )
    expect(adapter.resume).not.toHaveBeenCalled()
  })

  it('does not resurrect a closed binding', async () => {
    const { repository, adapter, service } = fixture()
    seed(repository)
    await service.open('room-a', 'agent-a')
    repository.putConversationBinding({
      ...repository.getConversationBinding('room-a', 'agent-a')!,
      status: 'closed'
    })
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow('room_native_binding_inactive')
    expect(adapter.resume).not.toHaveBeenCalled()
  })

  it('resumes a verified binding when creation is unavailable, but rejects a new Room before claiming', async () => {
    const { repository, adapter, service } = fixture()
    seed(repository)
    await service.open('room-a', 'agent-a')
    adapter.createSession = undefined
    expect((await service.open('room-a', 'agent-a')).binding.sessionId).toBe('stored-a')
    expect(adapter.resume).toHaveBeenCalledTimes(1)
    seed(repository, 'room-b')
    await expect(service.open('room-b', 'agent-a')).rejects.toThrow(
      'room_native_provider_not_ready'
    )
    expect(repository.getConversationCreation('room-b', 'agent-a')).toBeNull()
  })

  it('persists verified owner and rejects root drift before resume or final reply', async () => {
    const { repository, adapter, service, resolveContext } = fixture()
    seed(repository)
    const ownerRef = `native-owner:v1:${'a'.repeat(64)}`
    resolveContext.mockReturnValue({ ...context, ownerRef } as never)
    const opened = await service.open('room-a', 'agent-a')
    expect(repository.getConversationCreation('room-a', 'agent-a')?.context.ownerRef).toBe(ownerRef)
    resolveContext.mockReturnValue({
      ...context,
      ownerRef: `native-owner:v1:${'b'.repeat(64)}`
    } as never)
    expect(() => service.assertCurrent('room-a', 'agent-a', opened)).toThrow(
      'room_creation_context_conflict'
    )
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow(
      'room_creation_context_conflict'
    )
    expect(adapter.resume).not.toHaveBeenCalled()
    expect(adapter.createSession).toHaveBeenCalledTimes(1)
  })

  it('never silently adopts a historical claim without native owner evidence', async () => {
    const { repository, adapter, service, resolveContext } = fixture()
    seed(repository)
    await service.open('room-a', 'agent-a')
    resolveContext.mockReturnValue({
      ...context,
      ownerRef: `native-owner:v1:${'a'.repeat(64)}`
    } as never)
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow(
      'room_creation_context_conflict'
    )
    expect(adapter.resume).not.toHaveBeenCalled()
  })

  it('does not recreate after provider resume failure or leak raw provider errors', async () => {
    const { repository, adapter, service } = fixture()
    seed(repository)
    await service.open('room-a', 'agent-a')
    vi.mocked(adapter.resume).mockRejectedValue(new Error('sensitive-provider-path'))
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow(
      'room_native_resume_unconfirmed'
    )
    expect(adapter.createSession).toHaveBeenCalledTimes(1)
    expect(repository.getConversationBinding('room-a', 'agent-a')?.sessionRef).toBe('stored-a')
  })

  it('preserves a known unstarted tool-permission reconnect without replacing the session', async () => {
    const { repository, adapter, service } = fixture()
    seed(repository)
    await service.open('room-a', 'agent-a')
    vi.mocked(adapter.resume).mockRejectedValue(new Error('native_tool_reconnect_required'))
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow(
      'room_native_tool_reconnect_required'
    )
    expect(adapter.createSession).toHaveBeenCalledTimes(1)
    expect(repository.getConversationBinding('room-a', 'agent-a')?.sessionRef).toBe('stored-a')
  })

  it('rechecks membership and native context after asynchronous creation', async () => {
    const { repository, adapter, service, resolveContext } = fixture()
    seed(repository)
    vi.mocked(adapter.createSession!).mockImplementation(async () => {
      resolveContext.mockReturnValue(null as never)
      return { runtimeSessionId: 'runtime-a', providerSessionId: 'stored-a' }
    })
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow(
      'room_native_create_unconfirmed'
    )
    expect(repository.getConversationBinding('room-a', 'agent-a')).toBeNull()
    expect(repository.getConversationCreation('room-a', 'agent-a')?.state).toBe('needs_attention')
  })
})

describe('Room item sessions use the native creation entry', () => {
  it('keeps two item sessions and the legacy session independent', async () => {
    const { repository, adapter, service } = fixture()
    seed(repository)
    repository.contextPolicy.configure(
      'room-a',
      { kind: 'operator', id: 'owner' },
      {
        confidentiality: 'non_confidential',
        itemSessions: true,
        updatedAt: NOW
      }
    )
    adapter.createSession = vi.fn(async () => {
      const id = crypto.randomUUID()
      return { runtimeSessionId: id, providerSessionId: id }
    })
    const first = await service.forItem('room-a', 'ticket-1').open('room-a', 'agent-a')
    const again = await service.forItem('room-a', 'ticket-1').open('room-a', 'agent-a')
    const second = await service.forItem('room-a', 'ticket-2').open('room-a', 'agent-a')
    expect(again.binding.sessionId).toBe(first.binding.sessionId)
    expect(second.binding.sessionId).not.toBe(first.binding.sessionId)
    expect(repository.getConversationBinding('room-a', 'agent-a')).toBeNull()
    expect(adapter.createSession).toHaveBeenCalledTimes(2)
  })

  it('rechecks confidentiality after asynchronous preparation, before any provider creation', async () => {
    const { repository, adapter } = fixture()
    seed(repository)
    const configure = (confidentiality: 'non_confidential' | 'confidential') =>
      repository.contextPolicy.configure(
        'room-a',
        { kind: 'operator', id: 'owner' },
        {
          confidentiality,
          itemSessions: true,
          updatedAt: NOW
        }
      )
    configure('non_confidential')
    const service = new RoomV2NativeConversations(repository, {
      adapters: new Map([['hermes', adapter]]),
      resolveContext: () => context,
      prepareContext: async () => {
        configure('confidential')
      }
    }).forItem('room-a', 'ticket-1')
    await expect(service.open('room-a', 'agent-a')).rejects.toThrow('room_item_sessions_disabled')
    expect(adapter.createSession).not.toHaveBeenCalled()
  })
})

describe('Room item execution owner compatibility', () => {
  it.each([
    ['folder workspace', '/tmp/project', 'a'],
    ['worktree', '/tmp/worktrees/topic', 'b'],
    ['SSH', '/srv/remote/project', 'c']
  ])('preserves %s context through creation and resume', async (_kind, cwd, owner) => {
    const { repository, adapter, resolveContext, service } = fixture()
    seed(repository)
    resolveContext.mockReturnValue({
      ...context,
      cwd,
      ownerRef: `native-owner:v1:${owner.repeat(64)}`
    })
    repository.contextPolicy.configure(
      'room-a',
      { kind: 'operator', id: 'owner' },
      {
        confidentiality: 'non_confidential',
        itemSessions: true,
        updatedAt: NOW
      }
    )
    const item = service.forItem('room-a', 'ticket-1')
    await item.open('room-a', 'agent-a')
    await item.open('room-a', 'agent-a')
    expect(adapter.createSession).toHaveBeenCalledOnce()
    expect(adapter.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ cwd, managedAgentId: 'agent-a' })
    )
    expect(resolveContext).toHaveBeenLastCalledWith(
      'agent-a',
      expect.objectContaining({
        context: expect.objectContaining({ ownerRef: `native-owner:v1:${owner.repeat(64)}` })
      })
    )
  })
})
