import { describe, expect, it } from 'vitest'
import {
  parseAcpContextUsage,
  parseClaudeContextUsage,
  parseCodexContextUsage,
  parseContextCompaction,
  parseHermesContextUsage
} from './native-chat-context-usage'

const AT = '2026-09-24T02:00:00.000Z'

describe('native chat context usage parsers', () => {
  it('uses Codex latest active context rather than cumulative total', () => {
    expect(
      parseCodexContextUsage(
        {
          tokenUsage: {
            last: {
              inputTokens: 12_000,
              cachedInputTokens: 10_000,
              outputTokens: 500,
              totalTokens: 12_500
            },
            total: { totalTokens: 90_000 },
            modelContextWindow: 258_000
          }
        },
        AT
      )
    ).toEqual({
      measurement: 'current_context',
      usedTokens: 12_500,
      contextWindowTokens: 258_000,
      inputTokens: 12_000,
      outputTokens: 500,
      cachedInputTokens: 10_000,
      providerExact: false,
      source: 'codex_last_turn_estimate',
      updatedAt: AT
    })
  })

  it('reads exact ACP current-context usage without accepting other updates', () => {
    expect(
      parseAcpContextUsage(
        { update: { sessionUpdate: 'usage_update', used: 25_000, size: 128_000 } },
        AT
      )
    ).toMatchObject({
      measurement: 'current_context',
      usedTokens: 25_000,
      contextWindowTokens: 128_000,
      providerExact: true
    })
    expect(
      parseAcpContextUsage({ update: { sessionUpdate: 'agent_message_chunk', used: 1 } }, AT)
    ).toBeNull()
  })

  it('reports Claude request usage without inventing a context-window limit', () => {
    expect(
      parseClaudeContextUsage(
        {
          message: {
            type: 'result',
            usage: {
              input_tokens: 300,
              cache_read_input_tokens: 4_000,
              cache_creation_input_tokens: 200,
              output_tokens: 700
            }
          }
        },
        AT
      )
    ).toEqual({
      measurement: 'last_turn',
      usedTokens: 5_200,
      contextWindowTokens: null,
      inputTokens: 4_500,
      outputTokens: 700,
      cachedInputTokens: 4_000,
      providerExact: true,
      updatedAt: AT
    })
  })

  it('does not present a Gateway zero-usage placeholder as measured Claude usage', () => {
    expect(
      parseClaudeContextUsage(
        { usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 } },
        AT
      )
    ).toBeNull()
  })

  it('preserves Hermes current-context estimate provenance', () => {
    expect(
      parseHermesContextUsage(
        {
          result: {
            context_used: 32_000,
            context_max: 131_072,
            context_estimated: true,
            context_source: 'history_estimate'
          }
        },
        AT
      )
    ).toMatchObject({
      measurement: 'current_context',
      usedTokens: 32_000,
      contextWindowTokens: 131_072,
      providerExact: false
    })
    expect(
      parseHermesContextUsage(
        {
          type: 'message.complete',
          payload: {
            usage: {
              context_used: 40_000,
              context_max: 131_072,
              context_estimated: false
            }
          }
        }.payload,
        AT
      )
    ).toMatchObject({
      measurement: 'current_context',
      usedTokens: 40_000,
      providerExact: true
    })
  })

  it('keeps compaction lifecycle separate from usage', () => {
    expect(
      parseContextCompaction(
        {
          update: {
            sessionUpdate: 'compaction_update',
            compactionId: 'compact-1',
            status: 'in_progress'
          }
        },
        AT
      )
    ).toEqual({
      status: 'in_progress',
      id: 'compact-1',
      providerExact: true,
      updatedAt: AT
    })
    expect(parseContextCompaction({ method: 'thread/compacted' }, AT)).toEqual({
      status: 'completed',
      id: null,
      providerExact: true,
      updatedAt: AT
    })
  })
})
