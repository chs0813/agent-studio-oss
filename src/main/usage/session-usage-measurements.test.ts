import { expect, it, vi } from 'vitest'
import {
  ClaudeMeasurementReader,
  summarizeMeasurements,
  unavailableUsageSystems
} from './session-usage-measurements'

function call(id: string, timestamp: string, write = 21000, read = 100, extra = {}) {
  return JSON.stringify({
    type: 'assistant',
    timestamp,
    message: {
      id,
      content: 'private content',
      usage: {
        input_tokens: 10,
        cache_read_input_tokens: read,
        cache_creation_input_tokens: write,
        output_tokens: 20
      }
    },
    ...extra
  })
}
it('counts the first message ID once even when request IDs and later usage differ', () => {
  const reader = new ClaudeMeasurementReader('s')
  reader.accept(call('a', '2026-11-08T01:00:00Z'))
  reader.accept(call('a', '2026-11-08T01:00:01Z', 90000, 999, { requestId: 'different' }))
  const result = summarizeMeasurements(reader.calls, Date.parse('2026-11-08T00:00:00Z'))
  expect(result).toMatchObject({
    calls: 1,
    cacheRead: 100,
    cacheWrite: 21000,
    output: 20,
    averageContext: 21110,
    weightedCost: 42110
  })
  expect(JSON.stringify(reader.calls)).not.toContain('private content')
})
it('uses previous calls outside the selected range, configurable coefficients, and rejects invalid counters', () => {
  const reader = new ClaudeMeasurementReader('s')
  reader.accept(call('a', '2026-11-07T23:00:00Z', 0))
  reader.accept(call('b', '2026-11-08T01:00:00Z'))
  reader.accept('not json')
  reader.accept(call('bad', 'not a timestamp'))
  const result = summarizeMeasurements(reader.calls, Date.parse('2026-11-08T00:00:00Z'), {
    read: 1,
    write: 1,
    output: 1
  })
  expect(result).toMatchObject({ calls: 1, weightedCost: 21120, misses: { idle: 1 } })
})
it('shows unavailable systems without inventing zero usage', () => {
  expect(unavailableUsageSystems(['claude', 'codex', 'grok', 'hermes'])).toEqual(['grok', 'hermes'])
})

function delta(type: string) {
  return JSON.stringify({ type: 'attachment', attachment: { type } })
}
it.each([
  'deferred_tools_delta',
  'agent_listing_delta',
  'mcp_instructions_delta',
  'mcp_dropped_tools_delta'
])('uses minimal %s attachment metadata between calls', (type) => {
  const reader = new ClaudeMeasurementReader('s')
  reader.accept(delta(type))
  reader.accept(call('a', '2026-11-08T00:00:00Z'))
  reader.accept(delta(type))
  reader.accept(call('a', '2026-11-08T00:00:00Z'))
  reader.accept(call('b', '2026-11-08T00:01:00Z'))
  reader.accept(call('c', '2026-11-08T00:02:00Z'))
  expect(reader.calls.map((row) => row.cacheMiss)).toEqual(['other', 'tools', 'other'])
})
it.each([
  {
    name: 'compaction wins over idle and tools',
    compacted: true,
    time: '01:01:00',
    tools: true,
    reason: 'compaction'
  },
  { name: 'idle wins over tools', compacted: false, time: '01:01:00', tools: true, reason: 'idle' },
  {
    name: 'exactly 60 minutes is not idle',
    compacted: false,
    time: '01:00:00',
    tools: true,
    reason: 'tools'
  },
  {
    name: 'no matching evidence is other',
    compacted: false,
    time: '00:01:00',
    tools: false,
    reason: 'other'
  }
])('$name', ({ compacted, time, tools, reason }) => {
  const reader = new ClaudeMeasurementReader('s')
  reader.accept(call('a', '2026-11-08T00:00:00Z', 20000))
  if (compacted) {
    reader.accept(JSON.stringify({ type: 'system', subtype: 'compact_boundary' }))
  }
  if (tools) {
    reader.accept(delta('deferred_tools_delta'))
  }
  reader.accept(call('b', `2026-11-08T${time}Z`, 20001))
  expect(reader.calls.map((row) => row.cacheMiss)).toEqual([null, reason])
})
it('does not carry a delta past the next call when that call has no cache miss', () => {
  const reader = new ClaudeMeasurementReader('s')
  reader.accept(call('a', '2026-11-08T00:00:00Z', 0))
  reader.accept(delta('agent_listing_delta'))
  reader.accept(call('b', '2026-11-08T00:01:00Z', 20000))
  reader.accept(call('c', '2026-11-08T00:02:00Z'))
  expect(reader.calls.map((row) => row.cacheMiss)).toEqual([null, null, 'other'])
})
it('ignores tools-used, old tools snapshots, api-request-shape, unrelated attachments and tool-like body text', () => {
  const reader = new ClaudeMeasurementReader('s')
  reader.accept(call('a', '2026-11-08T00:00:00Z', 0))
  reader.accept(JSON.stringify({ type: 'tools-used', tools: ['one'] }))
  reader.accept(JSON.stringify({ type: 'api-request-shape', shape: { tools: [{ name: 'one' }] } }))
  reader.accept(JSON.stringify({ type: 'api-request-shape', shape: { tools: [{ name: 'two' }] } }))
  reader.accept(JSON.stringify({ type: 'tool_added' }))
  reader.accept(
    JSON.stringify({
      type: 'attachment',
      attachment: { type: 'file', content: 'deferred_tools_delta agent_listing_delta' }
    })
  )
  reader.accept(call('b', '2026-11-08T00:01:00Z', 21000, 100, { tools: ['two'] }))
  expect(reader.calls[1].cacheMiss).toBe('other')
})
it('does not decode attachment bodies, tool definitions or dialogue, and retains only numeric evidence', () => {
  const reader = new ClaudeMeasurementReader('s')
  const parse = vi.spyOn(JSON, 'parse')
  try {
    reader.accept(call('a', '2026-11-08T00:00:00Z'))
    reader.accept(
      JSON.stringify({
        type: 'attachment',
        attachment: {
          type: 'deferred_tools_delta',
          content: 'PRIVATE_ATTACHMENT_BODY',
          tools: [{ description: 'PRIVATE_TOOL_DESCRIPTION' }]
        }
      })
    )
    reader.accept(call('b', '2026-11-08T00:01:00Z'))
    expect(
      parse.mock.calls.every(
        ([source]) => !source.includes('private content') && !source.includes('PRIVATE_')
      )
    ).toBe(true)
    expect(reader.calls[1].cacheMiss).toBe('tools')
    expect(JSON.stringify(reader.calls)).not.toContain('PRIVATE_')
  } finally {
    parse.mockRestore()
  }
})
