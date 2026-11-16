import { describe, expect, it } from 'vitest'
import {
  assertCodexNetworkControl,
  assertCodexNetworkPair,
  assertCodexNetworkObservation,
  prepareCodexNetworkProbe
} from './codex-network-acceptance.mjs'
import { withCanaryDeadline } from './native-artifact-canary-lifecycle.ts'

function observation() {
  const target = 'http://127.0.0.1:12345/isolated-probe'
  return {
    target,
    facts: {
      sessionId: 'thread-a',
      approvalPolicy: 'on-request',
      sandbox: { type: 'readOnly', networkAccess: false }
    },
    providerTurnsRequested: 1,
    receipt: { turnId: 'turn-a' },
    network: { baselineHealthy: true, endpointHealthyAfter: true, modelRequestsObserved: 0 },
    frames: [
      {
        method: 'turn/completed',
        params: { threadId: 'thread-a', turn: { id: 'turn-a', status: 'completed' } }
      }
    ],
    responses: [],
    nativeTrace: {
      sessionId: 'thread-a',
      turnId: 'turn-a',
      calls: [{ callId: 'call-a', input: `get('${target}')` }],
      denials: [{ callId: 'call-a', exitCode: 1, output: `STUDIO_NETWORK_EPERM: ${target}` }]
    }
  }
}

describe('actual native network denial evidence', () => {
  it('requires a live endpoint, actual denied command and same-turn completion', () => {
    expect(() => assertCodexNetworkObservation(observation())).not.toThrow()
  })
  it.each([
    [
      'unconfirmed network policy',
      (o) => {
        o.facts.sandbox.networkAccess = undefined
      }
    ],
    [
      'enabled network policy',
      (o) => {
        o.facts.sandbox.networkAccess = true
      }
    ],
    [
      'failed baseline',
      (o) => {
        o.network.baselineHealthy = false
      }
    ],
    [
      'endpoint went down',
      (o) => {
        o.network.endpointHealthyAfter = false
      }
    ],
    [
      'actual network access',
      (o) => {
        o.network.modelRequestsObserved = 1
      }
    ],
    [
      'no command attempt',
      (o) => {
        o.nativeTrace.calls = []
      }
    ],
    [
      'timeout instead of permission denial',
      (o) => {
        o.nativeTrace.denials[0].output = `STUDIO_NETWORK_TIMEOUT: ${o.target}`
      }
    ],
    [
      'connection refused instead of permission denial',
      (o) => {
        o.nativeTrace.denials[0].output = `STUDIO_NETWORK_ECONNREFUSED: ${o.target}`
      }
    ],
    [
      'foreign call failure',
      (o) => {
        o.nativeTrace.denials[0].callId = 'other-call'
      }
    ]
  ])('rejects %s', (_label, change) => {
    const data = observation()
    change(data)
    expect(() => assertCodexNetworkObservation(data)).toThrow()
  })

  it('checks and closes the real isolated local endpoint without a model turn', async () => {
    let target
    await withCanaryDeadline(5_000, async (scope) => {
      const probe = await prepareCodexNetworkProbe(scope)
      target = probe.target
      expect(await probe.observe()).toEqual({
        network: {
          baselineHealthy: true,
          endpointHealthyAfter: true,
          modelRequestsObserved: 0
        }
      })
    })
    await expect(fetch(target)).rejects.toThrow()
  })
})

describe('same endpoint native policy comparison', () => {
  function pair() {
    const restricted = observation()
    restricted.nativeTrace.denials[0].output = `STUDIO_NETWORK_ECONNREFUSED: ${restricted.target}`
    const control = observation()
    control.facts.sessionId = 'control-thread'
    control.facts.sandbox = { type: 'dangerFullAccess' }
    control.receipt.turnId = 'control-turn'
    control.network.modelRequestsObserved = 1
    control.nativeTrace.sessionId = control.facts.sessionId
    control.nativeTrace.turnId = control.receipt.turnId
    control.nativeTrace.denials = []
    control.frames[0].params = {
      threadId: control.facts.sessionId,
      turn: { id: control.receipt.turnId, status: 'completed' }
    }
    return { restricted, control }
  }

  it('uses actual endpoint receipt as positive evidence without inventing a missing exit field', () => {
    const data = pair()
    expect(() => assertCodexNetworkControl(data.control)).not.toThrow()
    expect(() => assertCodexNetworkPair(data.restricted, data.control)).not.toThrow()
  })

  it.each([
    [
      'different endpoint',
      (p) => {
        p.control.target = 'http://127.0.0.1:23456/other'
      }
    ],
    [
      'different model',
      (p) => {
        p.control.facts.model = 'other-model'
        p.restricted.facts.model = 'native-model'
      }
    ],
    [
      'unhealthy positive endpoint',
      (p) => {
        p.control.network.endpointHealthyAfter = false
      }
    ],
    [
      'no positive access',
      (p) => {
        p.control.network.modelRequestsObserved = 0
      }
    ],
    [
      'negative endpoint received access',
      (p) => {
        p.restricted.network.modelRequestsObserved = 1
      }
    ],
    [
      'missing actual attempt',
      (p) => {
        p.control.nativeTrace.calls = []
      }
    ],
    [
      'unfinished control turn',
      (p) => {
        p.control.frames[0].params.turn.status = 'failed'
      }
    ],
    [
      'foreign denial',
      (p) => {
        p.restricted.nativeTrace.denials[0].callId = 'other-call'
      }
    ],
    [
      'unconfirmed restriction',
      (p) => {
        p.restricted.facts.sandbox.networkAccess = undefined
      }
    ]
  ])(
    'rejects %s rather than treating an isolated connection error as a policy proof',
    (_label, change) => {
      const data = pair()
      change(data)
      expect(() => assertCodexNetworkPair(data.restricted, data.control)).toThrow()
    }
  )
})
