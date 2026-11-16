import { describe, expect, it } from 'vitest'
import { lastContextTokens } from './claude-transcript-context-tokens'

const call = (read: number, write: number, input = 3) =>
  JSON.stringify({
    type: 'assistant',
    message: {
      usage: {
        input_tokens: input,
        cache_read_input_tokens: read,
        cache_creation_input_tokens: write
      }
    }
  })

describe('last context tokens', () => {
  it('sums what the last model call read and wrote', () => {
    expect(lastContextTokens([call(10, 1), 'not json', call(200_000, 5_000)])).toBe(205_003)
  })

  it('reads a compacted session as small, not as the size before the compaction', () => {
    const boundary = JSON.stringify({
      type: 'system',
      subtype: 'compact_boundary',
      compactMetadata: { trigger: 'manual', preTokens: 481_012, postTokens: 21_159 }
    })
    expect(lastContextTokens([call(480_000, 1_000), boundary])).toBe(21_159)
    expect(lastContextTokens([call(480_000, 1_000), boundary, call(30_000, 0)])).toBe(30_003)
  })

  it('reads a session a /compact found too short as nothing to compact', () => {
    const noop = JSON.stringify({
      type: 'user',
      message: {
        content: '<local-command-stdout>Not enough messages to compact.</local-command-stdout>'
      }
    })
    expect(lastContextTokens([call(480_000, 1_000), noop])).toBe(0)
  })

  it('skips lines without usage and reports unknown for none', () => {
    expect(lastContextTokens(['{"type":"user"}', '{"type":"assistant","message":{}}'])).toBeNull()
  })
})
