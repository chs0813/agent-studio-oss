import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { NativeCliSessionAdapter } from './native-cli-session'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import type { NativeSessionSpawn } from './native-session-process'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { projectManagedAgentAccess } from '../ipc/managed-agent-access-projection'

const binding: NativeSessionBinding = {
  agent: 'claude',
  sessionId: 'reported-session',
  cwd: '/isolated-studio-report',
  model: 'requested-model-alias'
}

class ProtocolChild extends EventEmitter {
  stdin = new PassThrough()
  stdout = new PassThrough()
  stderr = new PassThrough()
  kill = vi.fn(() => true)
  frame(value: unknown) {
    this.stdout.write(`${JSON.stringify(value)}\n`)
  }
}

function fixture() {
  const child = new ProtocolChild()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies the streams, kill and event methods consumed by the native CLI lifecycle.
  const spawnProcess = vi.fn<NativeSessionSpawn>(() => child as never)
  const adapter: NativeSessionAdapter = new NativeCliSessionAdapter('claude', { spawnProcess })
  return { child, spawnProcess, adapter }
}

describe('Claude native initialization report', () => {
  it('records the reported model and policy, not launch aliases, without starting on read', async () => {
    const { adapter, child, spawnProcess } = fixture()
    expect(adapter.getRuntimeFacts?.(binding.sessionId)).toBeNull()
    expect(spawnProcess).not.toHaveBeenCalled()
    await adapter.send(binding, 'fixture-only')
    child.frame({
      type: 'system',
      subtype: 'init',
      session_id: binding.sessionId,
      model: ' actual-reported-model ',
      cwd: ' /work/reported ',
      permissionMode: ' default '
    })
    const facts = adapter.getRuntimeFacts?.(binding.sessionId)
    expect(facts).toEqual({
      sessionId: binding.sessionId,
      source: 'system/init',
      observedAt: expect.any(String),
      model: 'actual-reported-model',
      modelProvider: null,
      cwd: '/work/reported',
      approvalPolicy: 'default',
      sandbox: null
    })
    const instance: ManagedAgentInstance = {
      id: 'claude-report-agent',
      system: 'claude',
      displayName: 'Reported Agent',
      workspaceId: 'global-floating-terminal',
      workspacePath: null,
      createdAt: '2026-10-04T00:00:00Z',
      lastOpenedAt: null,
      tabId: null,
      providerSession: { key: 'session_id', id: binding.sessionId }
    }
    const access = projectManagedAgentAccess([instance], {
      adapters: new Map([['claude', adapter]])
    })
    expect(access.agents[0]?.runtimeFacts).toEqual(facts)
    if (facts) {
      facts.model = 'caller-mutation'
    }
    expect(adapter.getRuntimeFacts?.(binding.sessionId)?.model).toBe('actual-reported-model')
    expect(adapter.getRuntimeFacts?.('another-session')).toBeNull()
    expect(spawnProcess).toHaveBeenCalledTimes(1)
    await adapter.close()
    child.frame({
      type: 'system',
      subtype: 'init',
      session_id: binding.sessionId,
      model: 'late-frame'
    })
    expect(adapter.getRuntimeFacts?.(binding.sessionId)).toBeNull()
  })

  it.each([undefined, null, '', '  ', 42, {}])(
    'does not infer missing model or policy from %s',
    async (value) => {
      const { adapter, child } = fixture()
      try {
        await adapter.send(binding, 'fixture-only')
        child.frame({
          type: 'system',
          subtype: 'init',
          session_id: binding.sessionId,
          model: value,
          permissionMode: value
        })
        expect(adapter.getRuntimeFacts?.(binding.sessionId)).toMatchObject({
          model: null,
          approvalPolicy: null,
          sandbox: null
        })
      } finally {
        await adapter.close()
      }
    }
  )

  it.each([
    { type: 'system', subtype: 'init', session_id: 'wrong-session' },
    { type: 'system', subtype: 'init' },
    { type: 'system', subtype: 'other', session_id: binding.sessionId },
    { type: 'assistant', session_id: binding.sessionId }
  ])('does not label another frame as this session initialization (%j)', async (frame) => {
    const { adapter, child } = fixture()
    try {
      await adapter.send(binding, 'fixture-only')
      child.frame({ ...frame, model: 'unrelated-model', permissionMode: 'unrelated-mode' })
      expect(adapter.getRuntimeFacts?.(binding.sessionId)).toBeNull()
    } finally {
      await adapter.close()
    }
  })

  it('retains the last observed report after the turn ends and replaces it on a later init', async () => {
    const { adapter, child } = fixture()
    try {
      await adapter.send(binding, 'fixture-only')
      child.frame({
        type: 'system',
        subtype: 'init',
        session_id: binding.sessionId,
        model: 'first-model'
      })
      child.frame({
        type: 'assistant',
        session_id: binding.sessionId,
        message: { id: 'message-id', content: [{ type: 'text', text: 'done' }] }
      })
      child.frame({ type: 'result', session_id: binding.sessionId, subtype: 'success' })
      child.emit('exit', 0)
      expect(adapter.getRuntimeFacts?.(binding.sessionId)?.model).toBe('first-model')
      await adapter.send({ ...binding, model: 'new-request-alias' }, 'fixture-only')
      child.frame({
        type: 'system',
        subtype: 'init',
        session_id: binding.sessionId,
        model: 'second-model'
      })
      expect(adapter.getRuntimeFacts?.(binding.sessionId)?.model).toBe('second-model')
    } finally {
      await adapter.close()
    }
  })

  it.each([true, false])(
    'handles split and unterminated initialization frames (%s)',
    async (newline) => {
      const { adapter, child } = fixture()
      try {
        await adapter.send(binding, 'fixture-only')
        const raw = JSON.stringify({
          type: 'system',
          subtype: 'init',
          session_id: binding.sessionId,
          model: 'streamed-model'
        })
        child.stdout.write(raw.slice(0, 10))
        expect(adapter.getRuntimeFacts?.(binding.sessionId)).toBeNull()
        child.stdout.write(`${raw.slice(10)}${newline ? '\n' : ''}`)
        if (!newline) {
          expect(adapter.getRuntimeFacts?.(binding.sessionId)).toBeNull()
          child.emit('exit', 0)
        }
        expect(adapter.getRuntimeFacts?.(binding.sessionId)?.model).toBe('streamed-model')
      } finally {
        await adapter.close()
      }
    }
  )
})
