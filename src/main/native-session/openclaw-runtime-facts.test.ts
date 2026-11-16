import { describe, expect, it, vi } from 'vitest'
import { OpenClawAcpSessionAdapter } from './openclaw-acp'
import { OpenClawAcpTestChild } from './openclaw-acp-child.fixture'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { NativeSessionSpawn } from './native-session-process'
import type { OpenClawSessionModelPatch } from './openclaw-acp-support'

const binding = {
  agent: 'openclaw',
  managedAgentId: 'report-agent',
  sessionId: '',
  cwd: '/isolated-studio-report',
  model: 'requested-alias'
} as const

function fixture(report: { model: string | null; modelProvider: string | null } | void) {
  const child = new OpenClawAcpTestChild()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The existing ACP child fixture supplies the streams and process events consumed by this adapter.
  const spawnProcess = vi.fn<NativeSessionSpawn>(() => child as never)
  const patchSessionModel = vi.fn(async (_patch: OpenClawSessionModelPatch) => report)
  const adapter: NativeSessionAdapter = new OpenClawAcpSessionAdapter({
    command: 'openclaw-test',
    spawnProcess,
    patchSessionModel
  })
  return { adapter, child, spawnProcess, patchSessionModel }
}

describe('OpenClaw model resolution report', () => {
  it('uses the Gateway key and resolved fields, not the launch alias or disposable ACP id', async () => {
    const { adapter, spawnProcess, patchSessionModel } = fixture({
      model: 'auto',
      modelProvider: 'agent-gateway'
    })
    expect(adapter.getRuntimeFacts?.('unknown')).toBeNull()
    expect(spawnProcess).not.toHaveBeenCalled()
    const created = await adapter.createSession?.(binding)
    if (!created) {
      throw new Error('Created session missing')
    }
    try {
      const facts = adapter.getRuntimeFacts?.(created.runtimeSessionId)
      expect(facts).toEqual({
        sessionId: created.runtimeSessionId,
        source: 'sessions.patch',
        observedAt: expect.any(String),
        model: 'auto',
        modelProvider: 'agent-gateway',
        approvalPolicy: null,
        sandbox: null
      })
      expect(adapter.getRuntimeFacts?.('agent:main:created-1')).toBeNull()
      if (facts) {
        facts.model = 'caller-mutation'
      }
      expect(adapter.getRuntimeFacts?.(created.runtimeSessionId)?.model).toBe('auto')
      await adapter.resume({ ...binding, sessionId: created.runtimeSessionId })
      expect(patchSessionModel).toHaveBeenCalledTimes(1)
      expect(spawnProcess).toHaveBeenCalledTimes(1)
    } finally {
      await adapter.close()
    }
    expect(adapter.getRuntimeFacts?.(created.runtimeSessionId)).toBeNull()
  })

  it.each([undefined, { model: null, modelProvider: null }])(
    'does not infer resolution from an acknowledgement (%j)',
    async (report) => {
      const { adapter } = fixture(report)
      try {
        const created = await adapter.createSession?.(binding)
        expect(adapter.getRuntimeFacts?.(created?.runtimeSessionId ?? '')?.model ?? null).toBeNull()
        expect(
          adapter.getRuntimeFacts?.(created?.runtimeSessionId ?? '')?.modelProvider ?? null
        ).toBeNull()
      } finally {
        await adapter.close()
      }
    }
  )

  it('records no new facts when setting the model fails', async () => {
    const { adapter, patchSessionModel } = fixture({
      model: 'old-model',
      modelProvider: 'provider'
    })
    try {
      patchSessionModel.mockRejectedValueOnce(new Error('model-rejected'))
      await expect(adapter.createSession?.(binding)).rejects.toThrow('model-rejected')
      const key = patchSessionModel.mock.calls[0]?.[0].sessionKey
      expect(key).toBeTruthy()
      expect(adapter.getRuntimeFacts?.(key ?? '')).toBeNull()
    } finally {
      await adapter.close()
    }
  })

  it('retains the last successful report and never prompts after a rejected model change', async () => {
    const { adapter, child, patchSessionModel } = fixture({
      model: 'old-model',
      modelProvider: 'provider'
    })
    try {
      const created = await adapter.createSession?.(binding)
      if (!created) {
        throw new Error('Created session missing')
      }
      const before = adapter.getRuntimeFacts?.(created.runtimeSessionId)
      patchSessionModel.mockRejectedValueOnce(new Error('model-rejected'))
      await expect(
        adapter.send(
          { ...binding, sessionId: created.runtimeSessionId, model: 'rejected-model' },
          'fixture-only'
        )
      ).rejects.toThrow('model-rejected')
      expect(adapter.getRuntimeFacts?.(created.runtimeSessionId)).toEqual(before)
      expect(child.requests.some((request) => request.method === 'session/prompt')).toBe(false)
    } finally {
      await adapter.close()
    }
  })
})
