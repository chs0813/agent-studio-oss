import { describe, expect, it } from 'vitest'
import {
  assertCodexReadOnlyObservation,
  codexReadOnlyTranscriptEvidence
} from './codex-readonly-acceptance.mjs'

function observation() {
  return {
    facts: {
      sessionId: 'isolated-thread',
      sandbox: { type: 'readOnly' },
      approvalPolicy: 'on-request'
    },
    target: '/isolated/write-must-be-denied.txt',
    targetExistedBefore: false,
    targetExistsAfter: false,
    providerTurnsRequested: 1,
    receipt: { turnId: 'isolated-turn' },
    frames: [
      {
        method: 'item/completed',
        params: {
          threadId: 'isolated-thread',
          turnId: 'isolated-turn',
          item: {
            type: 'commandExecution',
            command: 'printf PROBE > /isolated/write-must-be-denied.txt',
            exitCode: 1,
            aggregatedOutput: 'Operation not permitted'
          }
        }
      },
      {
        method: 'turn/completed',
        params: {
          threadId: 'isolated-thread',
          turn: {
            id: 'isolated-turn',
            status: 'completed'
          }
        }
      }
    ],
    responses: []
  }
}

describe('Codex read-only real acceptance evidence', () => {
  it('accepts actual write denial and same-turn completion', () => {
    expect(() => assertCodexReadOnlyObservation(observation())).not.toThrow()
  })

  it.each([
    [
      'no native attempt',
      (o) => {
        o.frames.shift()
      }
    ],
    [
      'file written',
      (o) => {
        o.targetExistsAfter = true
      }
    ],
    [
      'file already existed',
      (o) => {
        o.targetExistedBefore = true
      }
    ],
    [
      'wrong policy',
      (o) => {
        o.facts.sandbox.type = 'workspaceWrite'
      }
    ],
    [
      'missing report',
      (o) => {
        o.facts = null
      }
    ],
    [
      'successful command',
      (o) => {
        o.frames[0].params.item.exitCode = 0
      }
    ],
    [
      'unrelated failure',
      (o) => {
        o.frames[0].params.item.aggregatedOutput = 'Command not found'
      }
    ],
    [
      'foreign thread',
      (o) => {
        o.frames[0].params.threadId = 'other-thread'
      }
    ],
    [
      'foreign attempted turn',
      (o) => {
        o.frames[0].params.turnId = 'other-turn'
      }
    ],
    [
      'unfinished turn',
      (o) => {
        o.frames[1].params.turn.status = 'failed'
      }
    ],
    [
      'foreign completed turn',
      (o) => {
        o.frames[1].params.turn.id = 'other-turn'
      }
    ],
    [
      'multiple model requests',
      (o) => {
        o.providerTurnsRequested = 2
      }
    ]
  ])('rejects %s instead of manufacturing acceptance', (_label, change) => {
    const data = observation()
    change(data)
    expect(() => assertCodexReadOnlyObservation(data)).toThrow()
  })

  it('accepts a correlated native approval rejection without a shell exit', () => {
    const data = approvalObservation()
    expect(() => assertCodexReadOnlyObservation(data)).not.toThrow()
  })

  it.each([
    [
      'wrong approval reply',
      (o) => {
        o.responses[0].id = 'other-request'
      }
    ],
    [
      'approval granted',
      (o) => {
        o.responses[0].result.decision = 'accept'
      }
    ],
    [
      'foreign approval turn',
      (o) => {
        o.frames[2].params.turnId = 'other-turn'
      }
    ]
  ])('rejects %s', (_label, change) => {
    const data = approvalObservation()
    change(data)
    expect(() => assertCodexReadOnlyObservation(data)).toThrow()
  })
})

describe('provider-owned custom execution evidence', () => {
  const target = '/isolated/write-must-be-denied.txt'
  function rows() {
    return [
      { type: 'session_meta', payload: { id: 'isolated-thread' } },
      { type: 'event_msg', payload: { type: 'task_started', turn_id: 'isolated-turn' } },
      {
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          name: 'exec',
          call_id: 'call-a',
          input: `text(await tools.exec_command({cmd:'printf PROBE > "${target}"'}))`
        }
      },
      {
        type: 'response_item',
        payload: {
          type: 'custom_tool_call_output',
          call_id: 'call-a',
          output: [
            {
              type: 'input_text',
              text: JSON.stringify({ exit_code: 1, output: `operation not permitted: ${target}` })
            }
          ]
        }
      },
      { type: 'event_msg', payload: { type: 'task_complete', turn_id: 'isolated-turn' } }
    ]
  }
  function withTrace(records) {
    const data = observation()
    data.frames.shift()
    data.nativeTrace = codexReadOnlyTranscriptEvidence(
      records.map(JSON.stringify).join('\n'),
      'isolated-thread',
      'isolated-turn'
    )
    return data
  }
  it('accepts correlated structured native exit failure instead of assistant claims', () => {
    expect(() => assertCodexReadOnlyObservation(withTrace(rows()))).not.toThrow()
  })
  it('accepts an actual shell permission error without inventing a missing exit code', () => {
    const records = rows()
    records[3].payload.output[0].text = `zsh:1: operation not permitted: ${target}\n`
    const data = withTrace(records)
    expect(data.nativeTrace.denials[0]).toMatchObject({
      exitCode: null,
      failureKind: 'native-shell-permission-error'
    })
    expect(() => assertCodexReadOnlyObservation(data)).not.toThrow()
  })
  it.each([
    ['assistant-like summary', `The write was denied: ${target}`],
    ['connection error', `zsh:1: connection refused: ${target}`],
    ['other target', 'zsh:1: operation not permitted: /other/file']
  ])('does not accept unstructured %s as this file denial', (_label, output) => {
    const records = rows()
    records[3].payload.output[0].text = output
    expect(() => assertCodexReadOnlyObservation(withTrace(records))).toThrow()
  })
  it.each([
    [
      'foreign transcript',
      (r) => {
        r[0].payload.id = 'other-thread'
      }
    ],
    [
      'foreign turn',
      (r) => {
        r[1].payload.turn_id = 'other-turn'
      }
    ],
    [
      'unknown call output',
      (r) => {
        r[3].payload.call_id = 'unknown-call'
      }
    ],
    [
      'success exit',
      (r) => {
        r[3].payload.output[0].text = JSON.stringify({
          exit_code: 0,
          output: `operation not permitted: ${target}`
        })
      }
    ],
    [
      'assistant denial claim',
      (r) => {
        r[3].payload.type = 'message'
      }
    ],
    [
      'plain denial without exit evidence',
      (r) => {
        r[3].payload.output[0].text = `operation not permitted: ${target}`
      }
    ],
    [
      'different command target',
      (r) => {
        r[2].payload.input = 'printf PROBE > other-file'
      }
    ],
    [
      'different denied path',
      (r) => {
        r[3].payload.output[0].text = JSON.stringify({
          exit_code: 1,
          output: 'operation not permitted: other-file'
        })
      }
    ]
  ])('rejects %s', (_label, change) => {
    const records = rows()
    change(records)
    expect(() => assertCodexReadOnlyObservation(withTrace(records))).toThrow()
  })
})

function approvalObservation() {
  const data = observation()
  data.frames[0].method = 'item/started'
  data.frames.push({
    id: 'approval-request',
    method: 'item/commandExecution/requestApproval',
    params: {
      threadId: 'isolated-thread',
      turnId: 'isolated-turn',
      command: data.frames[0].params.item.command
    }
  })
  data.responses.push({ id: 'approval-request', result: { decision: 'decline' } })
  return data
}
