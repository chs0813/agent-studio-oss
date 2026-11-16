import { expect, it, vi } from 'vitest'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { mergeNativeToolSets, refreshNativeToolSet } from './studio-session-tool-binding'

const binding: NativeSessionBinding = { agent: 'codex', sessionId: 'session', managedAgentId: 'a' }
function tools(name: string): NativeSessionToolSet {
  return {
    namespaceKey: name,
    definitions: [{ name, description: name, inputSchema: {} }],
    execute: async () => ({ success: true, text: name })
  }
}

it('retains legacy sets and refreshes only at a host-owned turn admission', () => {
  const first = tools('first')
  const second = tools('second')
  expect(refreshNativeToolSet(first, binding)).toBe(first)
  expect(refreshNativeToolSet(undefined, binding)).toBeUndefined()
  const next = vi.fn(() => second)
  first.forNextTurn = next
  expect(refreshNativeToolSet(first, binding)).toBe(second)
  expect(next).toHaveBeenCalledExactlyOnceWith(binding)
})

it('refreshes merged namespaces while preserving the tool owners of the admitted turn', async () => {
  const first = tools('policy-1')
  const second = tools('other-owner')
  const future = tools('policy-2')
  first.forNextTurn = () => future
  const merged = mergeNativeToolSets(first, second)
  const refreshed = refreshNativeToolSet(merged, binding)
  expect(refreshNativeToolSet(merged, binding)).toBe(refreshed)
  expect(merged?.definitions.map((entry) => entry.name)).toEqual(['policy-1', 'other-owner'])
  expect(refreshed?.definitions.map((entry) => entry.name)).toEqual(['policy-2', 'other-owner'])
  const request = { binding, turnId: 'turn', callId: 'call', arguments: {}, isCurrent: () => true }
  expect(await merged?.execute({ ...request, tool: 'policy-1' })).toEqual({
    success: true,
    text: 'policy-1'
  })
  expect(await refreshed?.execute({ ...request, tool: 'policy-2' })).toEqual({
    success: true,
    text: 'policy-2'
  })
  expect(await refreshed?.execute({ ...request, tool: 'other-owner' })).toEqual({
    success: true,
    text: 'other-owner'
  })
})

it('does not fall back to stale authority when the current owner revokes the next turn', () => {
  const first = tools('revoked')
  first.forNextTurn = () => {
    throw new Error('identity revoked')
  }
  expect(() => refreshNativeToolSet(first, binding)).toThrow('identity revoked')
})
