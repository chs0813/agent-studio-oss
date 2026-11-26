import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { nativeChatQueueErrorCode } from '../native-chat/native-chat-message-queue-identity'
import { GrokAcpSessionAdapter } from './grok-acp'
import { OpenClawAcpTestChild } from './openclaw-acp-child.fixture'
import type { NativeSessionSpawn } from './native-session-process'
import { resolveGrokHomeDir } from '../../shared/grok-session-paths'

const binding: NativeSessionBinding = {
  agent: 'grok',
  sessionId: 'existing-grok-session',
  cwd: '/tmp/grok-model-binding',
  model: 'agent-gateway-auto'
}

function fixture(behavior?: ConstructorParameters<typeof OpenClawAcpTestChild>[0]) {
  const child = new OpenClawAcpTestChild(behavior)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The existing ACP fixture implements stdin, stdout, stderr, kill and event methods consumed by GrokAcpTransport.
  const spawnProcess = vi.fn<NativeSessionSpawn>(() => child as never)
  return {
    child,
    spawnProcess,
    adapter: new GrokAcpSessionAdapter({
      spawnProcess,
      resolveSessionModel: (id) => (id === 'other-grok-session' ? 'grok-4.6' : 'agent-gateway/auto')
    })
  }
}

describe('Grok creation-time model binding', () => {
  it('keeps an ACP model current when its legal config omits category', async () => {
    const { adapter, child } = fixture()
    const resumed = { ...binding, sessionId: 'other-grok-session', model: 'grok-4.6' }
    try {
      await adapter.resume(resumed)
      child.stdout.emit(
        'data',
        `${JSON.stringify({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: resumed.sessionId,
            update: {
              sessionUpdate: 'config_option_update',
              configOptions: [
                {
                  id: 'model',
                  name: 'Model',
                  type: 'select',
                  currentValue: 'grok-4.7',
                  options: [
                    { value: 'grok-4.6', name: 'Grok 4.6' },
                    { value: 'grok-4.7', name: 'Grok 4.7' }
                  ]
                }
              ]
            }
          }
        })}\n`
      )

      await vi.waitFor(async () => {
        const snapshot = await adapter.getSessionControls(resumed)
        expect(snapshot.reportedModel).toBeUndefined()
        expect(snapshot.options.find((option) => option.id === 'model')).toMatchObject({
          category: 'model',
          valueSource: 'reported',
          kind: { currentValue: 'grok-4.7' }
        })
      })
    } finally {
      await adapter.close()
    }
  })

  it('falls back to the CLI catalog effort control and reloads the same durable session on change', async () => {
    const { adapter, spawnProcess, child } = fixture()
    try {
      const before = await adapter.getSessionControls(binding)
      expect(before.reportedModel).toEqual({
        id: 'agent-gateway-auto',
        source: 'session-configuration'
      })
      expect(before.options.find((option) => option.id === 'effort')).toMatchObject({
        category: 'thought_level',
        valueSource: 'unknown',
        kind: { type: 'select', currentValue: undefined }
      })

      const after = await adapter.setSessionControl(binding, 'effort', 'xhigh')
      expect(after.options.find((option) => option.id === 'effort')).toMatchObject({
        valueSource: 'dispatched',
        kind: { type: 'select', currentValue: 'xhigh' }
      })
      expect(spawnProcess).toHaveBeenCalledTimes(2)
      expect(spawnProcess.mock.calls[1]?.[1]).toEqual(
        expect.arrayContaining(['--reasoning-effort', 'xhigh'])
      )
      expect(
        child.requests.filter(
          (request) =>
            request.method === 'session/load' && request.params?.sessionId === binding.sessionId
        )
      ).toHaveLength(2)
    } finally {
      await adapter.close()
    }
  })

  it('can constrain the process sandbox without weakening the existing tool allowlist', async () => {
    const child = new OpenClawAcpTestChild()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The existing ACP fixture implements all process members consumed by GrokAcpTransport.
    const spawnProcess = vi.fn<NativeSessionSpawn>(() => child as never)
    const adapter = new GrokAcpSessionAdapter({
      spawnProcess,
      sandboxProfile: 'read-only',
      resolveSessionModel: () => 'agent-gateway/auto'
    })
    try {
      await adapter.resume(binding)
      const args = spawnProcess.mock.calls[0]?.[1]
      expect(args).toContain('--sandbox')
      expect(args).toContain('read-only')
      expect(args).toEqual(expect.arrayContaining(['--permission-mode', 'default']))
      expect(args).not.toContain('bypassPermissions')
      expect(spawnProcess.mock.calls[0]?.[2].env?.GROK_HOME).toBe(resolveGrokHomeDir())
      expect(spawnProcess.mock.calls[0]?.[2].env?.ORCA_AGENT_SESSION_ID).toBe(binding.sessionId)
    } finally {
      await adapter.close()
    }
  })
  it('keeps the creation model on the first turn after a tier change', async () => {
    const { adapter, spawnProcess, child } = fixture()
    try {
      const created = await adapter.createSession({ ...binding, sessionId: '' })
      const beforeSend = vi.fn()
      await expect(
        adapter.sendWithReceipt(
          { ...binding, sessionId: created.runtimeSessionId, model: 'grok-4.6' },
          'submit on the bound model',
          { beforeSend }
        )
      ).resolves.toBeDefined()
      expect(spawnProcess).toHaveBeenCalledTimes(2)
      expect(beforeSend).toHaveBeenCalledOnce()
      expect(child.requests.filter((request) => request.method === 'session/prompt')).toHaveLength(
        1
      )
    } finally {
      await adapter.close()
    }
  })

  it.each([null, undefined])(
    'keeps the bound model when a Room send leaves the model as %s',
    async (model) => {
      const { adapter, spawnProcess } = fixture()
      try {
        await adapter.resume(binding)
        await adapter.sendWithReceipt({ ...binding, model }, 'room message')
        await adapter.sendWithReceipt(binding, 'same model still accepted')
        expect(spawnProcess).toHaveBeenCalledTimes(1)
      } finally {
        await adapter.close()
      }
    }
  )

  it.each(['grok-4.6'])(
    'defers the requested %s tier model and submits on the bound native model',
    async (model) => {
      const { adapter, spawnProcess } = fixture()
      try {
        await adapter.resume(binding)
        await expect(
          adapter.sendWithReceipt({ ...binding, model }, 'submit current turn')
        ).resolves.toBeDefined()
        expect(spawnProcess).toHaveBeenCalledTimes(1)
      } finally {
        await adapter.close()
      }
    }
  )

  it('allows the same model on the same session and a different model on another session', async () => {
    const { adapter, spawnProcess } = fixture()
    try {
      await adapter.send(binding, 'one')
      await adapter.sendWithReceipt(binding, 'two')
      expect(spawnProcess).toHaveBeenCalledTimes(1)
      await adapter.send(
        { ...binding, sessionId: 'other-grok-session', model: 'grok-4.6' },
        'three'
      )
      expect(spawnProcess).toHaveBeenCalledTimes(2)
    } finally {
      await adapter.close()
    }
  })

  it('allows non-model bridge replacement and keeps the native model on a later tier mismatch', async () => {
    const { adapter, spawnProcess } = fixture()
    try {
      await adapter.resume(binding)
      await adapter.resume({ ...binding, effort: 'high' })
      expect(spawnProcess).toHaveBeenCalledTimes(2)
      await expect(
        adapter.send({ ...binding, model: 'grok-4.6' }, 'current model')
      ).resolves.toBeUndefined()
      await expect(adapter.abort({ ...binding, model: 'grok-4.6' })).resolves.toBeUndefined()
      expect(spawnProcess).toHaveBeenCalledTimes(3)
    } finally {
      await adapter.close()
    }
  })

  it('loads a fresh member-task session before copying a native effort option onto it', async () => {
    const { adapter, child } = fixture({
      loadResult: {
        configOptions: [
          {
            id: 'reasoning_effort',
            name: 'Reasoning effort',
            type: 'select',
            category: 'thought_level',
            currentValue: 'medium',
            options: [
              { value: 'medium', name: 'Medium' },
              { value: 'high', name: 'High' }
            ]
          }
        ]
      }
    })
    try {
      await adapter.setSessionControl(binding, 'reasoning_effort', 'high')
      const methods = child.requests.map((request) => request.method)
      expect(methods.indexOf('session/load')).toBeGreaterThan(-1)
      expect(methods.indexOf('session/load')).toBeLessThan(
        methods.indexOf('session/set_config_option')
      )
      expect(
        child.requests.find((request) => request.method === 'session/set_config_option')?.params
      ).toMatchObject({ sessionId: binding.sessionId, configId: 'reasoning_effort', value: 'high' })
    } finally {
      await adapter.close()
    }
  })

  it('preserves the explicit rejection code through the existing queue error contract', () => {
    expect(nativeChatQueueErrorCode(new Error('grok_model_switch_unsupported'))).toBe(
      'grok_model_switch_unsupported'
    )
  })
})
