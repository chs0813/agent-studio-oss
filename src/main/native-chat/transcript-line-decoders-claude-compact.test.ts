import { describe, expect, it } from 'vitest'
import { decodeClaudeTranscriptLine } from './transcript-line-decoders-claude'

describe('decodeClaudeTranscriptLine on a compact boundary', () => {
  it('surfaces the boundary as the compaction notice', () => {
    const line = JSON.stringify({
      type: 'system',
      subtype: 'compact_boundary',
      uuid: 'boundary-1',
      content: 'Conversation compacted',
      timestamp: '2026-11-03T06:00:31.546Z'
    })
    expect(decodeClaudeTranscriptLine(line, 'fallback')).toMatchObject({
      id: 'boundary-1',
      role: 'system',
      blocks: [{ type: 'text', presentation: 'compaction' }]
    })
  })

  it('keeps a compact summary as a system block with its text unchanged', () => {
    const text = '  kept verbatim\nsecond line  '
    const line = JSON.stringify({
      type: 'user',
      uuid: 'summary-1',
      isCompactSummary: true,
      message: { role: 'user', content: text }
    })
    expect(decodeClaudeTranscriptLine(line, 'fallback')).toEqual({
      id: 'summary-1',
      role: 'system',
      blocks: [{ type: 'text', text, presentation: 'compact-summary' }],
      timestamp: null,
      source: 'transcript'
    })
  })

  it('keeps other system rows hidden', () => {
    const line = JSON.stringify({ type: 'system', subtype: 'api_error', uuid: 'x' })
    expect(decodeClaudeTranscriptLine(line, 'fallback')).toBeNull()
  })
})
