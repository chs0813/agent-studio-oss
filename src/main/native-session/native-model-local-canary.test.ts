import { describe, expect, it } from 'vitest'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { HermesProfileRouterAdapter } from './hermes-profile-router'
import { NativeCliSessionAdapter } from './native-cli-session'
import { GrokAcpSessionAdapter } from './grok-acp'
import { OpenClawAcpSessionAdapter } from './openclaw-acp'

const enabled = process.env.ORCA_LOCAL_NATIVE_MODEL_CANARY === '1'

function waitForCompletedTurn(
  adapter: NativeSessionAdapter,
  binding: NativeSessionBinding,
  text: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${binding.agent} canary timed out`)), 120_000)
    const unsubscribe = adapter.onEvent((event) => {
      if (event.binding.sessionId !== binding.sessionId) {
        return
      }
      if (event.error) {
        clearTimeout(timer)
        unsubscribe()
        reject(new Error(event.error))
      } else if (event.lifecycle?.state === 'completed') {
        clearTimeout(timer)
        unsubscribe()
        resolve()
      }
    })
    void adapter.send(binding, text).catch((error) => {
      clearTimeout(timer)
      unsubscribe()
      reject(error)
    })
  })
}

describe('local native provider model canaries', () => {
  it.runIf(enabled)(
    'routes a Grok turn through Agent Gateway Auto',
    async () => {
      const adapter = new GrokAcpSessionAdapter()
      try {
        const created = await adapter.createSession!({
          agent: 'grok',
          sessionId: '',
          model: 'agent-gateway-auto'
        })
        const binding = {
          agent: 'grok' as const,
          sessionId: created.runtimeSessionId,
          model: 'agent-gateway-auto'
        }
        await expect(
          waitForCompletedTurn(adapter, binding, '仅回复 GROK_MODEL_CANARY_OK')
        ).resolves.toBeUndefined()
      } finally {
        await adapter.close()
      }
    },
    130_000
  )

  it.runIf(enabled)(
    'routes an unselected Claude turn through its configured native runtime',
    async () => {
      const adapter = new NativeCliSessionAdapter('claude')
      try {
        const created = await adapter.createSession!({ agent: 'claude', sessionId: '' })
        const binding = {
          agent: 'claude' as const,
          sessionId: created.runtimeSessionId
        }
        await expect(
          waitForCompletedTurn(adapter, binding, '仅回复 CLAUDE_MODEL_CANARY_OK')
        ).resolves.toBeUndefined()
      } finally {
        await adapter.close()
      }
    },
    130_000
  )

  it.runIf(enabled)(
    'creates a Hermes session with Agent Gateway Auto',
    async () => {
      const adapter = new HermesProfileRouterAdapter()
      try {
        const created = await adapter.createSession!({
          agent: 'hermes',
          sessionId: '',
          model: 'agent-gateway-auto'
        })
        const binding = {
          agent: 'hermes' as const,
          sessionId: created.providerSessionId ?? created.runtimeSessionId,
          model: 'agent-gateway-auto'
        }
        await expect(
          waitForCompletedTurn(adapter, binding, '仅回复 HERMES_MODEL_CANARY_OK')
        ).resolves.toBeUndefined()
      } finally {
        await adapter.close()
      }
    },
    130_000
  )

  it.runIf(enabled)(
    'sets an OpenClaw ACP session model before prompting',
    async () => {
      const adapter = new OpenClawAcpSessionAdapter({ requestTimeoutMs: 120_000 })
      const binding = {
        agent: 'openclaw' as const,
        sessionId: 'agent:main:studio-canary-inspect',
        model: 'agentgateway/agent-gateway-auto'
      }
      try {
        await expect(
          adapter.send(binding, '仅回复 OPENCLAW_MODEL_CANARY_OK')
        ).resolves.toMatchObject({ turnId: expect.stringMatching(/^openclaw-turn:/) })
      } finally {
        await adapter.close()
      }
    },
    130_000
  )
})
