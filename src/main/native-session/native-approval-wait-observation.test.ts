import { describe, expect, it, vi } from 'vitest'
import { NativeSessionApprovals } from './native-session-approvals'
import { HermesServerApprovals } from './hermes-server-approvals'

describe('native approval owners report actual waiting state', () => {
  it('keeps waiting while another approval is still pending', async () => {
    const changed = vi.fn()
    const approvals = new NativeSessionApprovals(changed)
    const binding = { agent: 'codex', sessionId: 'session' } as const
    const request = { title: 'Approval', options: [{ id: 'yes', label: 'Approve' }] }
    const first = approvals.request(binding, request)
    const second = approvals.request(binding, request)
    approvals.respond(binding, approvals.list(binding)[0]!.id, 'yes')
    expect(changed).toHaveBeenLastCalledWith(binding, true)
    approvals.respond(binding, approvals.list(binding)[0]!.id, 'yes')
    expect(changed).toHaveBeenLastCalledWith(binding, false)
    await Promise.all([first, second])
  })
  it('clears Hermes waiting when its original server cancels a request', () => {
    const changed = vi.fn()
    const approvals = new HermesServerApprovals(vi.fn(), changed)
    approvals.receive(
      {
        id: 'wire',
        method: 'approval',
        params: {
          session_id: 'runtime',
          request_id: 'request',
          choices: ['yes']
        }
      },
      new Map([['stored', 'runtime']])
    )
    expect(changed).toHaveBeenLastCalledWith({ agent: 'hermes', sessionId: 'stored' }, true)
    approvals.receive(
      { method: 'event', params: { type: 'request.cancel', payload: { id: 'wire' } } },
      new Map()
    )
    expect(changed).toHaveBeenLastCalledWith({ agent: 'hermes', sessionId: 'stored' }, false)
  })
})
