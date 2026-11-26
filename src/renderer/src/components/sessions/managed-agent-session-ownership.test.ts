import { describe, expect, it } from 'vitest'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { indexManagedAgentConversations } from '../../../../shared/managed-agent-session-ownership'
import { mergeManagedAgentInstances } from './agent-instance-managed-merge'
import { managedAgentIdForProviderSession } from './managed-agent-registry'
import { buildManagedProviderBindings } from './managed-agent-runtime-bindings'
import { nativeNameAgent } from './native-agent-name-test-fixtures'

function agent(id: string, extra: Partial<ManagedAgentInstance> = {}): ManagedAgentInstance {
  return {
    id,
    system: 'claude',
    displayName: `Agent ${id}`,
    workspaceId: `folder:${id}`,
    workspacePath: `/projects/${id}`,
    createdAt: '',
    lastOpenedAt: null,
    tabId: null,
    providerSession: { key: 'session_id', id: `${id}-current` },
    ...extra
  }
}

describe('a managed Agent owns every session that is its own', () => {
  it('keeps a session renewed away from (/clear) on the Agent, not a folder row', () => {
    const pm = agent('pm', { retiredProviderSessionIds: ['before-clear'] })
    expect(managedAgentIdForProviderSession([pm], 'claude', { id: 'before-clear' })).toBe('pm')
    const bindings = buildManagedProviderBindings([pm], () => 'local')
    expect(bindings.get('local:claude:before-clear')?.managedAgentId).toBe('pm')
    expect(bindings.get('local:claude:pm-current')?.managedAgentId).toBe('pm')
  })

  it('never lets a renewed session displace another Agent whose current session it is', () => {
    const old = agent('old', { retiredProviderSessionIds: ['handed-over'] })
    const now = agent('now', { providerSession: { key: 'session_id', id: 'handed-over' } })
    expect(managedAgentIdForProviderSession([old, now], 'claude', { id: 'handed-over' })).toBe(
      'now'
    )
    const bindings = buildManagedProviderBindings([old, now], () => 'local')
    expect(bindings.get('local:claude:handed-over')?.managedAgentId).toBe('now')
  })

  it('keeps a Room session on the Agent the Room runs it for', () => {
    const pm = agent('pm')
    const conversations = indexManagedAgentConversations([
      { provider: 'claude', agentId: 'pm', sessionId: 'room-thread' },
      { provider: 'codex', agentId: 'pm', sessionId: 'other-system' }
    ])
    expect(
      managedAgentIdForProviderSession(
        [pm],
        'claude',
        { id: 'room-thread' },
        undefined,
        conversations
      )
    ).toBe('pm')
    expect(
      managedAgentIdForProviderSession(
        [pm],
        'claude',
        { id: 'other-system' },
        undefined,
        conversations
      )
    ).toBeUndefined()
    const bindings = buildManagedProviderBindings([pm], () => 'local', conversations)
    expect(bindings.get('local:claude:room-thread')?.managedAgentId).toBe('pm')
    expect(bindings.has('local:claude:other-system')).toBe(false)
  })

  it('leaves a Room session two Agents claim to neither', () => {
    const conversations = indexManagedAgentConversations([
      { provider: 'claude', agentId: 'a', sessionId: 'shared' },
      { provider: 'claude', agentId: 'b', sessionId: 'shared' }
    ])
    expect(conversations.size).toBe(0)
  })
})

describe('a row from a folder Studio made for the Agent', () => {
  it('folds into the Agent after its workspace moved elsewhere', () => {
    const native = nativeNameAgent('claude:agent:/original', 'claude')
    const chief = agent('chief', { workspacePath: '/projects/new-home' })
    const result = mergeManagedAgentInstances(
      [native],
      [chief],
      new Map([['chief', ['/original/']]])
    )
    expect(result.map((entry) => entry.id)).toEqual(['managed:chief'])
    expect(result[0].title).toBe('Agent chief')
  })

  it('stays its own row when another Agent also claims that folder', () => {
    const native = nativeNameAgent('claude:agent:/original', 'claude')
    const result = mergeManagedAgentInstances(
      [native],
      [agent('chief'), agent('other', { workspacePath: '/original' })],
      new Map([['chief', ['/original']]])
    )
    expect(result.map((entry) => entry.id).sort()).toEqual([
      'claude:agent:/original',
      'managed:chief',
      'managed:other'
    ])
  })
})
