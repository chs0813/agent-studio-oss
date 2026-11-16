import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { codexNotificationEvent } from './codex-app-server-protocol'
import { AcpSessionEventState } from './acp-session-event-state'
import { handleFrame, type HermesGatewayState } from './hermes-gateway-support'
import { OpenClawAcpEventState } from './openclaw-acp-event-state'

const grokBinding = { agent: 'grok', sessionId: 'grok-1' } as const
const openClawBinding = { agent: 'openclaw', sessionId: 'openclaw-1' } as const

describe('native session context usage events', () => {
  it('projects ACP usage and compaction without requiring a text update', () => {
    const grokEvents: NativeSessionEvent[] = []
    const grok = new AcpSessionEventState(grokBinding, (event) => grokEvents.push(event))
    grok.onSessionUpdate({
      update: { sessionUpdate: 'usage_update', used: 24_000, size: 128_000 }
    })
    grok.onSessionUpdate({
      update: {
        sessionUpdate: 'compaction_update',
        compactionId: 'compact-1',
        status: 'in_progress'
      }
    })

    expect(grokEvents).toHaveLength(2)
    expect(grok.getContext()).toMatchObject({
      contextUsage: { measurement: 'current_context', usedTokens: 24_000 },
      contextCompaction: { id: 'compact-1', status: 'in_progress' }
    })

    const openClawEvents: NativeSessionEvent[] = []
    const openClaw = new OpenClawAcpEventState(openClawBinding, (event) =>
      openClawEvents.push(event)
    )
    openClaw.onSessionUpdate({
      sessionUpdate: { sessionUpdate: 'usage_update', used: 11_000, size: 64_000 }
    })
    expect(openClawEvents[0]).toMatchObject({
      binding: openClawBinding,
      contextUsage: { usedTokens: 11_000, contextWindowTokens: 64_000 }
    })
  })

  it('marks Codex latest-turn context as an estimate rather than cumulative usage', () => {
    expect(
      codexNotificationEvent(
        {
          method: 'thread/tokenUsage/updated',
          params: {
            threadId: 'codex-1',
            tokenUsage: {
              last: { inputTokens: 10, outputTokens: 2, totalTokens: 12 },
              total: { totalTokens: 50_000 },
              modelContextWindow: 258_000
            }
          }
        },
        { agent: 'codex', sessionId: 'codex-1' },
        undefined,
        new Map()
      )
    ).toMatchObject({
      contextUsage: {
        measurement: 'current_context',
        usedTokens: 12,
        contextWindowTokens: 258_000,
        providerExact: false,
        source: 'codex_last_turn_estimate'
      }
    })
  })

  it('accepts Hermes live usage without an active ordinary chat turn', () => {
    const events: NativeSessionEvent[] = []
    const state: HermesGatewayState = {
      socket: null,
      pending: new Map(),
      runtimeIds: new Map([['hermes-stored', 'hermes-runtime']]),
      turnIds: new Map(),
      hasReceiptTurn: () => false,
      assistantText: new Map(),
      emit: (event) => events.push(event),
      appendHistory: vi.fn(),
      requestTimeoutMs: 1_000
    }

    handleFrame(
      state,
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'event',
        params: {
          type: 'session.usage',
          session_id: 'hermes-runtime',
          payload: {
            usage: {
              context_used: 32_000,
              context_max: 131_072,
              context_estimated: true
            }
          }
        }
      })
    )

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      binding: { agent: 'hermes', sessionId: 'hermes-stored' },
      contextUsage: {
        measurement: 'current_context',
        usedTokens: 32_000,
        providerExact: false
      }
    })
  })
})
