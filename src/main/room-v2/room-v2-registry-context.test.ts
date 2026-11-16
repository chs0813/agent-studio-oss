import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../shared/constants'
import Database from '../sqlite/sync-database'
import { RoomV2RegistryContextResolver } from './room-v2-registry-context'
import { CodexAppServerAdapter } from '../native-session/codex-app-server'
import { readNativeSessionOwner } from '../native-session/native-session-owner'
import { RoomV2NativeConversations } from './room-v2-native-conversations'
import { RoomV2Repository } from './room-v2-repository'

const directories: string[] = []
afterEach(() =>
  directories.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
)

function fixture(system: 'hermes' | 'codex' = 'hermes', profile: string | null = null) {
  const root = mkdtempSync(join(tmpdir(), 'room-owner-'))
  directories.push(root)
  const home = join(root, system)
  const cwd = join(root, 'work')
  const effectiveHome = profile ? join(home, 'profiles', profile) : home
  mkdirSync(cwd)
  mkdirSync(join(effectiveHome, 'sessions'), { recursive: true })
  const transcript = join(effectiveHome, 'sessions', 'anchor.jsonl')
  writeFileSync(
    transcript,
    `${JSON.stringify({ type: 'session_meta', payload: { id: 'anchor' } })}\n`
  )
  const dbPath = join(effectiveHome, system === 'hermes' ? 'state.db' : 'state_5.sqlite')
  const db = new Database(dbPath)
  if (system === 'hermes') {
    db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY)')
    db.prepare('INSERT INTO sessions VALUES (?)').run('anchor')
  } else {
    db.exec('CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT)')
    db.prepare('INSERT INTO threads VALUES (?, ?)').run('anchor', transcript)
  }
  db.close()
  const agent: ManagedAgentInstance = {
    id: 'agent-a',
    system,
    displayName: 'A',
    workspaceId: 'local',
    workspacePath: cwd,
    createdAt: '2026-08-30T08:00:00Z',
    lastOpenedAt: null,
    tabId: null,
    providerSession: { key: 'session_id', id: 'anchor', transcriptPath: transcript }
  }
  let agents = [agent]
  let nativeOwner: { provider: 'codex' | 'hermes'; home: string; profile: string | null } | null = {
    provider: system,
    home,
    profile
  }
  const resolver = new RoomV2RegistryContextResolver({
    listAgents: () => agents,
    isLocalWorkspace: (id) => id === 'local',
    resolveNativeOwner: () => nativeOwner
  })
  return {
    root,
    home,
    cwd,
    agent,
    dbPath,
    transcript,
    resolver,
    setNativeOwner: (value: typeof nativeOwner) => {
      nativeOwner = value
    },
    setAgents: (value: ManagedAgentInstance[]) => {
      agents = value
    }
  }
}

describe('trusted Room Registry context', () => {
  it('holds the original claim if the planned native owner changes before a cold child starts', async () => {
    const f = fixture('codex')
    const other = fixture('codex')
    f.agent.providerSession = { key: 'session_id', id: 'anchor' }
    vi.stubEnv('CODEX_HOME', f.home)
    const stdout = new PassThrough()
    const child = Object.assign(new EventEmitter(), {
      stdout,
      stderr: new PassThrough(),
      kill: vi.fn(),
      stdin: Object.assign(new PassThrough(), {
        write: vi.fn((raw: string) => {
          const frame = JSON.parse(raw)
          if (frame.id != null) {
            const result = frame.method === 'thread/start' ? { thread: { id: 'created' } } : {}
            queueMicrotask(() =>
              stdout.emit('data', `${JSON.stringify({ id: frame.id, result })}\n`)
            )
          }
        })
      })
    })
    child.stdin.once('finish', () => child.emit('exit', 0))
    const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })
    const resolver = new RoomV2RegistryContextResolver({
      listAgents: () => [f.agent],
      isLocalWorkspace: () => true,
      resolveNativeOwner: (binding) => readNativeSessionOwner(adapter, binding)
    })
    const repo = new RoomV2Repository(':memory:')
    const now = '2026-08-30T08:00:00.000Z'
    repo.createRoom({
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
    repo.putMember({
      schemaVersion: 2,
      roomId: 'room-a',
      agentId: 'agent-a',
      role: 'member',
      status: 'active',
      joinedAt: now
    })
    const service = new RoomV2NativeConversations(repo, {
      adapters: new Map([['codex', adapter]]),
      resolveContext: (id) => resolver.resolve(id),
      createClaimId: () => {
        vi.stubEnv('CODEX_HOME', other.home)
        return 'original-claim'
      }
    })
    try {
      const planned = resolver.resolve('agent-a')
      await expect(service.open('room-a', 'agent-a')).rejects.toThrow(
        'room_native_create_unconfirmed'
      )
      expect(repo.getConversationCreation('room-a', 'agent-a')).toMatchObject({
        claimId: 'original-claim',
        state: 'needs_attention',
        context: planned
      })
      expect(repo.getConversationBinding('room-a', 'agent-a')).toBeNull()
      await expect(service.open('room-a', 'agent-a')).rejects.toThrow(
        'room_creation_context_conflict'
      )
      const requests = child.stdin.write.mock.calls.map(([raw]) => JSON.parse(raw).method)
      expect(requests.filter((method) => method === 'thread/start')).toHaveLength(1)
      expect(requests).not.toContain('turn/start')
    } finally {
      await adapter.close()
      repo.close()
      vi.unstubAllEnvs()
    }
  })

  it('uses the actual running Codex adapter when parent env moves to another valid native store', async () => {
    const f = fixture('codex')
    const other = fixture('codex')
    f.agent.providerSession = { key: 'session_id', id: 'anchor' }
    vi.stubEnv('CODEX_HOME', f.home)
    const stdout = new PassThrough()
    const child = Object.assign(new EventEmitter(), {
      stdout,
      stderr: new PassThrough(),
      kill: vi.fn(),
      stdin: Object.assign(new PassThrough(), {
        write: vi.fn((raw: string) => {
          const frame = JSON.parse(raw)
          if (frame.id != null) {
            queueMicrotask(() =>
              stdout.emit('data', `${JSON.stringify({ id: frame.id, result: {} })}\n`)
            )
          }
        })
      })
    })
    child.stdin.once('finish', () => child.emit('exit', 0))
    const spawnProcess = vi.fn(() => child as never)
    const adapter = new CodexAppServerAdapter({ spawnProcess })
    const resolver = new RoomV2RegistryContextResolver({
      listAgents: () => [f.agent],
      isLocalWorkspace: () => true,
      resolveNativeOwner: (binding) => readNativeSessionOwner(adapter, binding)
    })
    try {
      const before = resolver.resolve('agent-a')
      expect(before).not.toBeNull()
      expect(spawnProcess).not.toHaveBeenCalled()
      await adapter.resume({ agent: 'codex', sessionId: 'anchor' })
      vi.stubEnv('CODEX_HOME', other.home)
      expect(resolver.resolve('agent-a')).toEqual(before)
      expect(spawnProcess).toHaveBeenCalledTimes(1)
      await adapter.close()
      const next = resolver.resolve('agent-a')
      expect(next).not.toBeNull()
      expect(next?.ownerRef).not.toBe(before?.ownerRef)
    } finally {
      await adapter.close()
      vi.unstubAllEnvs()
    }
  })

  it('rejects absent, foreign, or mismatched executing owners even if history metadata is valid', () => {
    const f = fixture('hermes', 'research')
    expect(f.resolver.resolve('agent-a')).not.toBeNull()
    f.setNativeOwner(null)
    expect(f.resolver.resolve('agent-a')).toBeNull()
    f.setNativeOwner({ provider: 'hermes', home: f.home, profile: 'other' })
    expect(f.resolver.resolve('agent-a')).toBeNull()
    f.setNativeOwner({ provider: 'codex', home: f.home, profile: 'research' })
    expect(f.resolver.resolve('agent-a')).toBeNull()
    f.setNativeOwner({ provider: 'hermes', home: fixture().home, profile: 'research' })
    expect(f.resolver.resolve('agent-a')).toBeNull()
  })

  it.each(['hermes', 'codex'] as const)(
    'verifies %s without writing its native store or copying history',
    (system) => {
      const f = fixture(system)
      const before = readFileSync(f.dbPath)
      const context = f.resolver.resolve('agent-a')
      expect(context).toEqual({
        provider: system,
        cwd: realpathSync(f.cwd),
        agentInstanceId: null,
        model: null,
        ownerRef: expect.stringMatching(/^native-owner:v1:[a-f0-9]{64}$/)
      })
      expect(context).not.toHaveProperty('providerSession')
      expect(context).not.toHaveProperty('transcriptPath')
      expect(readFileSync(f.dbPath)).toEqual(before)
      expect(f.resolver.resolve('agent-a')).toEqual(context)
    }
  )

  it('accepts a verified global floating Agent without a project cwd', () => {
    const f = fixture()
    const agent: ManagedAgentInstance = {
      ...f.agent,
      workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
      workspacePath: null
    }
    const resolver = new RoomV2RegistryContextResolver({
      listAgents: () => [agent],
      isLocalWorkspace: (id) => id === FLOATING_TERMINAL_WORKTREE_ID,
      resolveNativeOwner: () => ({ provider: 'hermes', home: f.home, profile: null })
    })

    expect(resolver.resolve(agent.id)).toMatchObject({
      provider: 'hermes',
      cwd: null,
      agentInstanceId: null,
      model: null,
      ownerRef: expect.stringMatching(/^native-owner:v1:[a-f0-9]{64}$/)
    })
  })

  it('selects only the explicit Hermes profile, never the newest session or another profile', () => {
    const f = fixture('hermes', 'research')
    expect(f.resolver.resolve('agent-a')?.agentInstanceId).toBe('research')
    f.agent.providerSession = { key: 'session_id', id: 'anchor' }
    expect(f.resolver.resolve('agent-a')).toBeNull()
  })

  it('rejects a nested Hermes profile home combined with an explicit profile instead of guessing a parent root', () => {
    const f = fixture('hermes', 'research')
    f.setNativeOwner({
      provider: 'hermes',
      home: join(f.home, 'profiles', 'research'),
      profile: 'research'
    })
    expect(f.resolver.resolve('agent-a')).toBeNull()
  })

  it('resolves a Codex anchor without a transcript hint from exact native metadata', () => {
    const f = fixture('codex')
    f.agent.providerSession = { key: 'session_id', id: 'anchor' }
    expect(f.resolver.resolve('agent-a')?.provider).toBe('codex')
  })

  it('resolves a Studio-created Codex thread before its first turn with the same owner it will keep', () => {
    const f = fixture('codex')
    const durable = f.resolver.resolve('agent-a')
    f.agent.providerSession = { key: 'session_id', id: 'not-yet-written' }
    expect(f.resolver.resolve('agent-a')).toBeNull()
    f.agent.providerSessionLifecycle = 'pending_first_turn'
    expect(f.resolver.resolve('agent-a')).toEqual(durable)
    f.agent.providerSessionLifecycle = 'dispatching'
    expect(f.resolver.resolve('agent-a')).toBeNull()
  })

  it('rejects Codex history-source hints outside the executing native home', () => {
    const f = fixture('codex')
    const other = join(f.root, 'history', 'sessions', 'anchor.jsonl')
    mkdirSync(dirname(other), { recursive: true })
    writeFileSync(other, readFileSync(f.transcript))
    f.agent.providerSession!.transcriptPath = other
    expect(f.resolver.resolve('agent-a')).toBeNull()
  })

  it('rejects duplicate registry identities, remote workspaces, unsupported providers and missing cwd', () => {
    const f = fixture()
    f.setAgents([f.agent, { ...f.agent }])
    expect(f.resolver.resolve('agent-a')).toBeNull()
    f.setAgents([f.agent])
    f.agent.workspaceId = 'remote'
    expect(f.resolver.resolve('agent-a')).toBeNull()
    f.agent.workspaceId = 'local'
    f.agent.system = 'claude'
    expect(f.resolver.resolve('agent-a')).toBeNull()
    f.agent.system = 'hermes'
    f.agent.workspacePath = join(f.root, 'missing')
    expect(f.resolver.resolve('agent-a')).toBeNull()
  })

  it.each(['hermes', 'codex'] as const)(
    'rejects a %s anchor that is absent in the native store',
    (system) => {
      const f = fixture(system)
      f.agent.providerSession!.id = 'other'
      expect(f.resolver.resolve('agent-a')).toBeNull()
    }
  )

  it('rejects foreign symlinks and unknown native schemas without creating replacement stores', () => {
    const f = fixture('codex')
    const outside = join(f.root, 'foreign.jsonl')
    writeFileSync(outside, readFileSync(f.transcript))
    rmSync(f.transcript)
    symlinkSync(outside, f.transcript)
    expect(f.resolver.resolve('agent-a')).toBeNull()
    const db = new Database(f.dbPath)
    db.exec('DROP TABLE threads')
    db.close()
    expect(f.resolver.resolve('agent-a')).toBeNull()
    rmSync(f.dbPath)
    expect(f.resolver.resolve('agent-a')).toBeNull()
    expect(() => readFileSync(f.dbPath)).toThrow()
  })

  it('requires exact Codex session metadata and bounds the header read', () => {
    const f = fixture('codex')
    writeFileSync(
      f.transcript,
      `${JSON.stringify({ type: 'session_meta', payload: { id: 'wrong' } })}\n`
    )
    expect(f.resolver.resolve('agent-a')).toBeNull()
    writeFileSync(f.transcript, ' '.repeat(1_100_000))
    expect(f.resolver.resolve('agent-a')).toBeNull()
  })

  it('accepts a Codex session header larger than one read chunk', () => {
    const f = fixture('codex')
    // Newer Codex builds embed instructions and tool schemas in session_meta (>140 KiB seen).
    const meta = { type: 'session_meta', payload: { id: 'anchor', base: 'x'.repeat(150_000) } }
    writeFileSync(f.transcript, `${JSON.stringify(meta)}\n`)
    expect(f.resolver.resolve('agent-a')?.provider).toBe('codex')
  })

  it('rejects malformed explicit transcript hints instead of dropping back to the default owner', () => {
    const f = fixture()
    f.agent.providerSession!.transcriptPath = 'invalid\u0000hint'
    expect(f.resolver.resolve('agent-a')).toBeNull()
  })

  it('changes the owner reference across native homes but not private conversation rotation', () => {
    const f = fixture()
    const other = fixture()
    expect(f.resolver.resolve('agent-a')?.ownerRef).not.toBe(
      other.resolver.resolve('agent-a')?.ownerRef
    )
    const before = f.resolver.resolve('agent-a')
    const db = new Database(f.dbPath)
    db.prepare('INSERT INTO sessions VALUES (?)').run('rotated')
    db.close()
    f.agent.providerSession!.id = 'rotated'
    expect(f.resolver.resolve('agent-a')).toEqual(before)
  })
})
