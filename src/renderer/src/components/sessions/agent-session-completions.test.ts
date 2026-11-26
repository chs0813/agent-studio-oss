// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  StudioAgentActivity,
  StudioAgentActivitySnapshot
} from '../../../../shared/studio-agent-activity'

vi.mock('./managed-agent-registry', () => ({
  readManagedAgentInstances: () => [
    { id: 'agent-codex', system: 'codex', displayName: 'Coder' },
    { id: 'agent-room', system: 'claude', displayName: 'Roomie' }
  ]
}))

const viewing = vi.hoisted((): { id: string | null } => ({ id: null }))
vi.mock('../right-sidebar/agent-chat-context-tab', () => ({
  selectAgentChatContextTab: () => (viewing.id ? { managedAgentId: viewing.id } : null)
}))
vi.mock('@/store', () => ({ useAppStore: { getState: () => ({}), subscribe: () => () => {} } }))

import {
  isEntryRunning,
  markAgentCompletionSeen,
  observeAgentActivityForCompletions,
  resetAgentSessionCompletionsForTest,
  useAgentSessionCompletions
} from './agent-session-completions'
import { renderHook } from '@testing-library/react'

const dispatch = vi.fn(() => Promise.resolve())

function session(state: StudioAgentActivity['state']): StudioAgentActivity {
  return {
    agentId: 'agent-codex',
    state,
    since: '2026-11-13T00:00:00Z',
    where: {
      kind: 'session',
      sessionId: 's1',
      title: '',
      binding: { agent: 'codex', sessionId: 's1' }
    }
  }
}

function room(state: StudioAgentActivity['state']): StudioAgentActivity {
  return {
    agentId: 'agent-room',
    state,
    since: '2026-11-13T00:00:00Z',
    where: { kind: 'room', roomId: 'r1', title: 'Room' }
  }
}

let revision = 0
function feed(...items: StudioAgentActivity[]): void {
  const snapshot: StudioAgentActivitySnapshot = { revision: ++revision, items, unavailable: false }
  observeAgentActivityForCompletions(snapshot)
}

function current() {
  return renderHook(() => useAgentSessionCompletions()).result.current
}

beforeEach(() => {
  localStorage.clear()
  resetAgentSessionCompletionsForTest()
  viewing.id = null
  dispatch.mockClear()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { notifications: { dispatch } }
  })
})

afterEach(() => {
  Reflect.deleteProperty(window, 'api')
})

describe('agent session completions', () => {
  it('counts running Agents per system', () => {
    feed(session('working'), room('working'))
    expect(current().runningBySystem.get('codex')).toBe(1)
    expect(current().runningBySystem.get('claude')).toBe(1)
    expect([...current().runningAgentIds].sort()).toEqual(['agent-codex', 'agent-room'])
  })

  it('marks a running history conversation that has no Agent id', () => {
    observeAgentActivityForCompletions({
      revision: ++revision,
      items: [],
      unmanagedRunning: [{ system: 'codex', key: 'session:codex:t1', sessionId: 't1' }],
      unavailable: false
    })
    const view = current()
    expect(view.runningBySystem.get('codex')).toBe(1)
    const row = { id: 'codex:history:t1', system: 'codex', sessions: [{ sessionId: 't1' }] }
    expect(isEntryRunning(view, row)).toBe(true)
    expect(isEntryRunning(view, { ...row, system: 'grok' })).toBe(false)
    expect(isEntryRunning(view, { ...row, sessions: [{ sessionId: 't2' }] })).toBe(false)
  })

  it('marks a finished Agent once under its system and notifies for sessions', () => {
    feed(session('working'))
    feed(session('done'))
    feed(session('working'))
    feed(session('done'))
    const view = current()
    expect(view.finishedBySystem.get('codex')).toBe(1)
    expect(view.unseenAgentIds.has('agent-codex')).toBe(true)
    expect(view.runningBySystem.get('codex')).toBeUndefined()
    expect(dispatch).toHaveBeenCalledTimes(2)
    expect(dispatch).toHaveBeenCalledWith({
      source: 'agent-task-complete',
      worktreeLabel: 'Codex',
      terminalTitle: 'Coder'
    })
  })

  it('does not count an Agent that was already done when first seen', () => {
    feed(session('done'))
    expect(current().finishedBySystem.get('codex')).toBeUndefined()
  })

  it('counts Room completions without a desktop notification', () => {
    feed(room('working'))
    feed(room('done'))
    expect(current().finishedBySystem.get('claude')).toBe(1)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('clears the finished mark once the conversation is opened', () => {
    feed(session('working'))
    feed(session('done'))
    markAgentCompletionSeen('agent-codex')
    expect(current().unseenAgentIds.has('agent-codex')).toBe(false)
    expect(current().finishedBySystem.get('codex')).toBeUndefined()
  })

  it('does not mark the conversation on screen as unseen', () => {
    viewing.id = 'agent-codex'
    feed(session('working'))
    feed(session('done'))
    expect(current().unseenAgentIds.has('agent-codex')).toBe(false)
    expect(current().finishedBySystem.get('codex')).toBeUndefined()
  })

  it('ignores stale and unavailable snapshots', () => {
    feed(session('working'))
    observeAgentActivityForCompletions({
      revision: 0,
      items: [session('done')],
      unavailable: false
    })
    observeAgentActivityForCompletions({ revision: 99, items: [], unavailable: true })
    expect(current().runningBySystem.get('codex')).toBe(1)
  })
})
