import { describe, expect, it } from 'vitest'
import { ACP_OPEN_TOOL_CALL_STALE_MS, AcpOpenToolCalls } from './acp-open-tool-calls'

const update = (sessionUpdate: string, extra: Record<string, unknown>) => ({
  sessionId: 's',
  update: { sessionUpdate, ...extra }
})

describe('ACP open tool calls', () => {
  it('runs until the call completes or fails', () => {
    const calls = new AcpOpenToolCalls()
    calls.observe(update('tool_call', { toolCallId: 'a', status: 'in_progress' }))
    calls.observe(update('tool_call', { toolCallId: 'b', status: 'pending' }))
    expect(calls.running()).toBe(true)
    calls.observe(update('tool_call_update', { toolCallId: 'a', status: 'completed' }))
    expect(calls.running()).toBe(true)
    calls.observe(update('tool_call_update', { toolCallId: 'b', status: 'failed' }))
    expect(calls.running()).toBe(false)
  })

  it('stops counting a call the agent went silent on', () => {
    let now = 0
    const calls = new AcpOpenToolCalls(() => now)
    calls.observe(update('tool_call', { toolCallId: 'a', status: 'in_progress' }))
    now = ACP_OPEN_TOOL_CALL_STALE_MS - 1
    expect(calls.running()).toBe(true)
    now = ACP_OPEN_TOOL_CALL_STALE_MS
    expect(calls.running()).toBe(false)
  })

  it('ignores text and calls without an id', () => {
    const calls = new AcpOpenToolCalls()
    calls.observe(update('agent_message_chunk', { content: { type: 'text', text: 'x' } }))
    calls.observe(update('tool_call', { status: 'in_progress' }))
    expect(calls.running()).toBe(false)
  })
})
