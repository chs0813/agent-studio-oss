import { describe, expect, it } from 'vitest'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { mergeManagedAgentInstances } from './agent-instance-managed-merge'
import { nativeNameAgent } from './native-agent-name-test-fixtures'

function managedIn(id: string, workspacePath: string): ManagedAgentInstance {
  return {
    id,
    system: 'claude',
    displayName: `Agent ${id}`,
    workspaceId: `folder:${id}`,
    workspacePath,
    createdAt: '',
    lastOpenedAt: null,
    tabId: null
  }
}

describe('a native row in the folder a managed Agent owns', () => {
  it('folds into the Agent instead of listing one Agent as two rows', () => {
    const native = nativeNameAgent('claude:agent:/original', 'claude')
    const result = mergeManagedAgentInstances([native], [managedIn('chief', '/original')])
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('managed:chief')
    expect(result[0].managed?.id).toBe('chief')
    // The conversations stay exactly as the provider listed them.
    expect(result[0].sessions.map((entry) => entry.sessionId)).toEqual(['original-session'])
  })

  it('also joins the folder row when the Agent already matched another row by its own session', () => {
    const owned = nativeNameAgent('claude:agent:/private', 'claude')
    const ownedSession = { ...owned.sessions[0], managedAgentId: 'chief' }
    owned.sessions = [ownedSession]
    owned.historyEntry = ownedSession
    const roomBase = nativeNameAgent('claude:agent:/original', 'claude')
    const room = {
      ...roomBase,
      sessions: roomBase.sessions.map((session) => ({ ...session, id: 'room-thread' })),
      modifiedAt: '2099-01-01T00:00:00.000Z'
    }
    const result = mergeManagedAgentInstances([owned, room], [managedIn('chief', '/original')])
    expect(result).toHaveLength(1)
    expect(result[0].managed?.id).toBe('chief')
    expect(result[0].sessions).toHaveLength(2)
    expect(result[0].sessionCount).toBe(2)
    expect(result[0].modifiedAt).toBe('2099-01-01T00:00:00.000Z')
    // The open target stays the Agent's own bound conversation.
    expect(result[0].historyEntry?.managedAgentId).toBe('chief')
  })

  it('leaves the row alone when two Agents claim the folder, so no session is guessed onto one', () => {
    const native = nativeNameAgent('claude:agent:/original', 'claude')
    const result = mergeManagedAgentInstances(
      [native],
      [managedIn('a', '/original'), managedIn('b', '/original')]
    )
    expect(result.map((entry) => entry.id).sort()).toEqual([
      'claude:agent:/original',
      'managed:a',
      'managed:b'
    ])
  })

  it('does not take a row that already belongs to another Agent', () => {
    const native = nativeNameAgent('claude:agent:/original', 'claude')
    const owned = { ...native.sessions[0], managedAgentId: 'someone-else' }
    native.sessions = [owned]
    native.historyEntry = owned
    const result = mergeManagedAgentInstances([native], [managedIn('chief', '/original')])
    expect(result.map((entry) => entry.id).sort()).toEqual([
      'claude:agent:/original',
      'managed:chief'
    ])
  })

  it('does not fold a row from another system or another folder', () => {
    const other = nativeNameAgent('codex:agent:/original', 'codex')
    const elsewhere = { ...nativeNameAgent('claude:agent:/elsewhere', 'claude'), cwd: '/elsewhere' }
    const result = mergeManagedAgentInstances([other, elsewhere], [managedIn('chief', '/original')])
    expect(result).toHaveLength(3)
  })
})
