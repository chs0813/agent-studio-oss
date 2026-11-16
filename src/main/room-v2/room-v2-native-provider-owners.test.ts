import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../shared/constants'
import { writeOpenClawScanStore } from '../ai-vault/session-scanner-openclaw-sqlite-fixtures'
import { RoomV2RegistryContextResolver } from './room-v2-registry-context'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('Room v2 native provider owner resolution', () => {
  it('verifies a Claude session from its exact project transcript', () => {
    const root = mkdtempSync(join(tmpdir(), 'room-claude-owner-'))
    roots.push(root)
    const home = join(root, '.claude')
    const transcript = join(home, 'projects', '-', 'claude-session.jsonl')
    mkdirSync(join(home, 'projects', '-'), { recursive: true })
    writeFileSync(
      transcript,
      `${JSON.stringify({ type: 'queue-operation', sessionId: 'claude-session' })}\n`
    )

    const context = resolve(root, {
      id: 'agent-claude',
      system: 'claude',
      displayName: 'Claude',
      providerSession: { key: 'session_id', id: 'claude-session', transcriptPath: transcript }
    })

    expect(context).toMatchObject({ provider: 'claude', cwd: null, agentInstanceId: null })
    expect(context?.ownerRef).toMatch(/^native-owner:v1:[a-f0-9]{64}$/)
  })

  it('verifies a Grok session from its bounded native chat history layout', () => {
    const root = mkdtempSync(join(tmpdir(), 'room-grok-owner-'))
    roots.push(root)
    const home = join(root, '.grok')
    const history = join(
      home,
      'sessions',
      encodeURIComponent('/Users/dev/grok'),
      'grok-session',
      'chat_history.jsonl'
    )
    mkdirSync(join(home, 'sessions', encodeURIComponent('/Users/dev/grok'), 'grok-session'), {
      recursive: true
    })
    writeFileSync(history, `${JSON.stringify({ type: 'user', content: 'hello' })}\n`)

    const context = resolve(root, {
      id: 'agent-grok',
      system: 'grok',
      displayName: 'Grok',
      providerSession: { key: 'session_id', id: 'grok-session', transcriptPath: history }
    })

    expect(context).toMatchObject({ provider: 'grok', cwd: null, agentInstanceId: null })
    expect(context?.ownerRef).toMatch(/^native-owner:v1:[a-f0-9]{64}$/)
  })

  it('does not authorize a legacy sessions.json registry for live Room delivery', () => {
    const root = mkdtempSync(join(tmpdir(), 'room-openclaw-owner-'))
    roots.push(root)
    const home = join(root, '.openclaw')
    const sessionsDir = join(home, 'agents', 'main', 'sessions')
    const transcript = join(sessionsDir, 'openclaw-session.jsonl')
    mkdirSync(sessionsDir, { recursive: true })
    writeFileSync(transcript, '{}\n')
    writeFileSync(
      join(sessionsDir, 'sessions.json'),
      JSON.stringify({
        'agent:main:room-session': {
          sessionId: 'openclaw-session',
          sessionFile: transcript
        }
      })
    )

    const context = resolve(root, {
      id: 'agent-openclaw',
      system: 'openclaw',
      displayName: 'OpenClaw',
      providerSession: {
        key: 'session_id',
        id: 'agent:main:room-session',
        transcriptPath: transcript
      }
    })

    expect(context).toBeNull()
  })

  it('rejects a durable OpenClaw key that is absent from every native registry', () => {
    const root = mkdtempSync(join(tmpdir(), 'room-openclaw-missing-'))
    roots.push(root)
    const home = join(root, '.openclaw')
    mkdirSync(home, { recursive: true })

    expect(
      resolve(root, {
        id: 'agent-openclaw',
        system: 'openclaw',
        displayName: 'OpenClaw',
        providerSession: { key: 'session_id', id: 'agent:main:missing' }
      })
    ).toBeNull()
  })

  it('verifies an OpenClaw durable Gateway key from the 2026.9 SQLite store', () => {
    const root = mkdtempSync(join(tmpdir(), 'room-openclaw-sqlite-owner-'))
    roots.push(root)
    const home = join(root, '.openclaw')
    writeOpenClawScanStore(join(home, 'state', 'openclaw.sqlite'), {
      sessionId: 'sqlite-window-1',
      sessionKey: 'agent:main:room-sqlite-session'
    })

    const context = resolve(root, {
      id: 'agent-openclaw-sqlite',
      system: 'openclaw',
      displayName: 'OpenClaw',
      providerSession: {
        key: 'session_id',
        id: 'agent:main:room-sqlite-session'
      }
    })

    expect(context).toMatchObject({ provider: 'openclaw', cwd: null, agentInstanceId: null })
    expect(context?.ownerRef).toMatch(/^native-owner:v1:[a-f0-9]{64}$/)
  })
})

function resolve(
  root: string,
  input: Pick<ManagedAgentInstance, 'id' | 'system' | 'displayName' | 'providerSession'>
) {
  const home = join(root, `.${input.system}`)
  const agent: ManagedAgentInstance = {
    ...input,
    workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
    workspacePath: null,
    createdAt: '2026-08-31T00:00:00.000Z',
    lastOpenedAt: null,
    tabId: null
  }
  return new RoomV2RegistryContextResolver({
    listAgents: () => [agent],
    isLocalWorkspace: (workspaceId) => workspaceId === FLOATING_TERMINAL_WORKTREE_ID,
    resolveNativeOwner: () => ({ provider: input.system, home, profile: null })
  }).resolve(input.id)
}
