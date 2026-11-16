import { expect, it } from 'vitest'
import type { AgentStatusIpcPayload } from '../../shared/agent-status-types'
import {
  readPendingHookActions,
  readPendingNativeActions,
  readPendingQuotaActions
} from './studio-pending-session-actions'

const binding = { agent: 'claude', sessionId: 'session', managedAgentId: 'agent' }
const row: AgentStatusIpcPayload = {
  paneKey: 'pane',
  tabId: 'tab',
  connectionId: null,
  receivedAt: 1000,
  stateStartedAt: 1000,
  state: 'waiting',
  prompt: '',
  agentType: 'claude',
  toolName: 'Bash',
  launchToken: 'DO_NOT_EXPOSE',
  providerSession: { key: 'session_id', id: 'session' }
}

it('retains original native approval references and makes unavailable owners visible without synthetic buttons', () => {
  const approval = {
    id: 'approval',
    title: 'Allow tool?',
    options: [{ id: 'once', label: 'Once' }]
  }
  const result = readPendingNativeActions(
    {
      items: [{ binding, approval }],
      unavailableBindings: [{ ...binding, sessionId: 'unreachable' }]
    },
    () => 'Test Agent'
  )
  expect(result[0]).toMatchObject({
    priority: 'permission',
    actor: 'Test Agent',
    target: { kind: 'native_approval', request: { binding, approval } }
  })
  expect(result[1].target).toMatchObject({ kind: 'session', binding: { sessionId: 'unreachable' } })
})

it('deduplicates a proven local native owner, preserves remote permission waits, and omits hook credentials', () => {
  expect(readPendingHookActions([row], [binding])).toEqual([])
  const result = readPendingHookActions([{ ...row, connectionId: 'ssh-host' }], [binding])
  expect(result).toHaveLength(1)
  expect(result[0].target).toEqual({
    kind: 'terminal',
    connectionId: 'ssh-host',
    tabId: 'tab',
    paneKey: 'pane',
    worktreeId: null
  })
  expect(JSON.stringify(result)).not.toContain('DO_NOT_EXPOSE')
  expect(readPendingHookActions([{ ...row, state: 'working' }], [])).toEqual([])
  expect(readPendingHookActions([{ ...row, providerSessionOnly: true }], [])).toEqual([])
  expect(
    readPendingHookActions([row], [{ ...binding, agentInstanceId: 'different-profile' }])
  ).toHaveLength(1)
})

it('only asks the operator to continue quotas configured for manual recovery', () => {
  expect(
    readPendingQuotaActions(
      [{ binding }],
      () => true,
      () => null
    )
  ).toEqual([])
  expect(
    readPendingQuotaActions(
      [{ binding }],
      () => false,
      () => 'Test Agent'
    )
  ).toMatchObject([
    { priority: 'blocking', actor: 'Test Agent', target: { kind: 'quota', binding } }
  ])
})

it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'] as const)(
  'keeps %s hook permission requests with their execution owner and no invented approval operation',
  (agentType) => {
    const result = readPendingHookActions(
      [{ ...row, agentType, worktreeId: 'workspace', connectionId: 'ssh-host' }],
      []
    )
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      actor: agentType,
      priority: 'permission',
      target: {
        kind: 'terminal',
        connectionId: 'ssh-host',
        worktreeId: 'workspace',
        tabId: 'tab',
        paneKey: 'pane'
      }
    })
    expect(JSON.stringify(result)).not.toContain('DO_NOT_EXPOSE')
  }
)
