import { describe, expect, it } from 'vitest'
import { assertCodexApprovalObservation } from './codex-approval-acceptance.mjs'

function observation() {
  return {
    target: 'STUDIO_APPROVAL_PROBE',
    facts: { sessionId: 'thread-a', approvalPolicy: 'on-request', sandbox: { type: 'readOnly' } },
    receipt: { turnId: 'turn-a' },
    providerTurnsRequested: 1,
    frames: [
      {
        id: 'approval-a',
        method: 'item/commandExecution/requestApproval',
        params: {
          threadId: 'thread-a',
          turnId: 'turn-a',
          command: 'printf STUDIO_APPROVAL_PROBE'
        }
      },
      {
        method: 'turn/completed',
        params: { threadId: 'thread-a', turn: { id: 'turn-a', status: 'completed' } }
      }
    ],
    responses: [{ id: 'approval-a', result: { decision: 'decline' } }]
  }
}

describe('native approval actual request and reply', () => {
  it('requires a correlated decline and completed same turn', () => {
    expect(() => assertCodexApprovalObservation(observation())).not.toThrow()
  })
  it.each([
    [
      'no native approval',
      (o) => {
        o.frames.shift()
      }
    ],
    [
      'another thread',
      (o) => {
        o.frames[0].params.threadId = 'other-thread'
      }
    ],
    [
      'another turn',
      (o) => {
        o.frames[0].params.turnId = 'other-turn'
      }
    ],
    [
      'different command',
      (o) => {
        o.frames[0].params.command = 'printf OTHER'
      }
    ],
    [
      'unrelated reply',
      (o) => {
        o.responses[0].id = 'other-request'
      }
    ],
    [
      'approved rather than declined',
      (o) => {
        o.responses[0].result.decision = 'accept'
      }
    ],
    [
      'unfinished turn',
      (o) => {
        o.frames[1].params.turn.status = 'failed'
      }
    ],
    [
      'command actually executed',
      (o) => {
        o.frames.push({
          method: 'item/completed',
          params: {
            threadId: 'thread-a',
            item: { type: 'commandExecution', exitCode: 0, aggregatedOutput: o.target }
          }
        })
      }
    ]
  ])('rejects %s', (_label, change) => {
    const data = observation()
    change(data)
    expect(() => assertCodexApprovalObservation(data)).toThrow()
  })
})
