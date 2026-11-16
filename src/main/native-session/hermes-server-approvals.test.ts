import { expect, it, vi } from 'vitest'
import { HermesServerApprovals } from './hermes-server-approvals'

it('answers the native server request ID and rejects cross-session or unavailable choices', () => {
  const send = vi.fn(),
    changed = vi.fn()
  const approvals = new HermesServerApprovals(send, changed)
  const binding = { agent: 'hermes' as const, sessionId: 'stored' }
  const frame = {
    id: 'srq-native',
    method: 'approval',
    params: {
      session_id: 'runtime',
      request_id: 'queue-native',
      description: 'Recursive delete',
      command: 'rm test',
      choices: ['once', 'deny']
    }
  }
  expect(approvals.receive(frame, new Map([['stored', 'runtime']]))).toBe(true)
  expect(approvals.list(binding)).toMatchObject([
    { id: 'queue-native', options: [{ id: 'once' }, { id: 'deny' }] }
  ])
  expect(() =>
    approvals.respond({ ...binding, sessionId: 'other' }, 'queue-native', 'once')
  ).toThrow('unavailable')
  expect(() => approvals.respond(binding, 'queue-native', 'always')).toThrow('unavailable')
  expect(approvals.respond(binding, 'queue-native', 'deny')).toBe(true)
  expect(send).toHaveBeenCalledWith({
    jsonrpc: '2.0',
    id: 'srq-native',
    result: { choice: 'deny' }
  })
  expect(approvals.list(binding)).toEqual([])
})

it('withdraws cancelled requests and explicitly declines requests without an attached owner', () => {
  const send = vi.fn(),
    approvals = new HermesServerApprovals(send, vi.fn())
  const frame = {
    id: 'srq',
    method: 'approval',
    params: { session_id: 'runtime', request_id: 'queue', choices: ['once', 'deny'] }
  }
  approvals.receive(frame, new Map())
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'srq', error: expect.objectContaining({ code: -32601 }) })
  )
  approvals.receive(frame, new Map([['stored', 'runtime']]))
  approvals.receive(
    { method: 'event', params: { type: 'request.cancel', payload: { id: 'srq' } } },
    new Map()
  )
  expect(approvals.respond({ agent: 'hermes', sessionId: 'stored' }, 'queue', 'once')).toBe(false)
})

it('notifies the owning UI when a disconnected client clears its pending approvals', () => {
  const changed = vi.fn()
  const approvals = new HermesServerApprovals(vi.fn(), changed)
  approvals.receive(
    {
      id: 'srq',
      method: 'approval',
      params: { session_id: 'runtime', request_id: 'queue', choices: ['once'] }
    },
    new Map([['stored', 'runtime']])
  )
  changed.mockClear()
  approvals.clear()
  expect(approvals.list({ agent: 'hermes', sessionId: 'stored' })).toEqual([])
  expect(changed).toHaveBeenCalledWith({ agent: 'hermes', sessionId: 'stored' }, false)
})
