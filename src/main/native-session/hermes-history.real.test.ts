import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { HermesGatewayAdapter } from './hermes-gateway'

const sessionId = process.env.ORCA_REAL_HERMES_HISTORY_SESSION_ID

describe.skipIf(!sessionId)('Hermes real bounded history', () => {
  it('reads only the latest page from an existing large Muse session', async () => {
    if (!sessionId) {
      throw new Error('Hermes history session is not configured')
    }
    const adapter = new HermesGatewayAdapter({ profile: 'muse', portTimeoutMs: 60_000 })
    try {
      const messages = await adapter.readHistory({ agent: 'hermes', sessionId }, 300)
      expect(messages.length).toBeGreaterThan(0)
      expect(messages.length).toBeLessThanOrEqual(300)
      const resumed = await adapter.resume({ agent: 'hermes', sessionId })
      expect(resumed.runtimeSessionId.length).toBeGreaterThan(0)
      expect(resumed.messages.length).toBeLessThanOrEqual(300)
      // Deferred resume does not build an agent; zero-valued telemetry must stay unknown.
      expect(adapter.getContext({ agent: 'hermes', sessionId }).contextUsage).toBeUndefined()
    } finally {
      await adapter.close()
    }
  }, 90_000)
})

describe.skipIf(process.env.ORCA_REAL_HERMES_SEND !== '1')('Hermes real send receipt', () => {
  it('creates a bounded test session and receives a durable final reply', async () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'agent-studio-hermes-'))
    const adapter = new HermesGatewayAdapter({ profile: 'muse', portTimeoutMs: 60_000 })
    const events: NativeSessionEvent[] = []
    const unsubscribe = adapter.onEvent((event) => events.push(event))
    try {
      const created = await adapter.createSession({ agent: 'hermes', sessionId: 'pending', cwd })
      const binding = { agent: 'hermes' as const, sessionId: created.providerSessionId, cwd }
      const result = await adapter.sendWithReceipt(binding, '仅回复 HERMES_STUDIO_OK，不调用工具。')
      await expect
        .poll(
          () =>
            events.some(
              (event) =>
                event.binding.sessionId === binding.sessionId &&
                event.lifecycle?.turnId === result.turnId &&
                event.lifecycle.state === 'completed'
            ),
          { timeout: 120_000, interval: 500 }
        )
        .toBe(true)
      const history = await adapter.readHistory(binding, 30)
      expect(history.some((message) => message.role === 'assistant')).toBe(true)
      expect(adapter.getContext(binding).contextUsage?.measurement).toBe('current_context')
    } finally {
      unsubscribe()
      await adapter.close()
      rmSync(cwd, { recursive: true })
    }
  }, 150_000)
})

describe.skipIf(!sessionId || process.env.ORCA_REAL_HERMES_OLD_SEND !== '1')(
  'Hermes existing Muse conversation send',
  () => {
    it('receives a final reply without loading the full old history into Studio', async () => {
      if (!sessionId) {
        throw new Error('Hermes history session is not configured')
      }
      const adapter = new HermesGatewayAdapter({ profile: 'muse', portTimeoutMs: 60_000 })
      const events: NativeSessionEvent[] = []
      const unsubscribe = adapter.onEvent((event) => events.push(event))
      const binding = { agent: 'hermes' as const, sessionId }
      try {
        await adapter.resume(binding)
        const receipt = await adapter.sendWithReceipt(
          binding,
          'Agent Studio 连通性验证：仅回复 HERMES_MUSE_CONNECTED，不调用工具。'
        )
        await expect
          .poll(
            () =>
              events.some(
                (event) =>
                  event.binding.sessionId === sessionId &&
                  event.lifecycle?.turnId === receipt.turnId &&
                  event.lifecycle.state === 'completed'
              ),
            { timeout: 120_000, interval: 500 }
          )
          .toBe(true)
      } finally {
        unsubscribe()
        await adapter.close()
      }
    }, 150_000)
  }
)
