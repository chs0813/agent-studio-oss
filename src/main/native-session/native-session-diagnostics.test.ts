import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TracerSink } from '../observability/tracer'
import { _resetTracerForTests, setActiveSink } from '../observability/tracer'
import {
  recordNativeSessionEvent,
  startNativeSessionOperationSpan
} from './native-session-diagnostics'

type CapturedSink = TracerSink & { records: unknown[] }

let sink: CapturedSink

beforeEach(() => {
  const records: unknown[] = []
  sink = {
    records,
    push: (record) => records.push(record),
    flush: () => {},
    close: () => {}
  }
  setActiveSink(sink)
})

afterEach(() => _resetTracerForTests())

describe('native session diagnostics', () => {
  it('records session creation without exposing the provider identity', () => {
    const span = startNativeSessionOperationSpan('create', {
      agent: 'codex',
      sessionId: 'new-provider-session-secret',
      managedAgentId: 'managed-agent-secret'
    })
    span.end()

    const serialized = JSON.stringify(sink.records)
    expect(serialized).toContain('native_chat.create')
    expect(serialized).not.toContain('new-provider-session-secret')
    expect(serialized).not.toContain('managed-agent-secret')
  })

  it('records a send without exposing provider or Studio identities', () => {
    const span = startNativeSessionOperationSpan('send', {
      agent: 'codex',
      sessionId: 'provider-session-secret',
      managedAgentId: 'managed-agent-secret',
      cwd: '/private/project'
    })
    span.end()

    const serialized = JSON.stringify(sink.records)
    expect(serialized).toContain('native_chat.send')
    expect(serialized).toContain('session_ref')
    expect(serialized).not.toContain('provider-session-secret')
    expect(serialized).not.toContain('managed-agent-secret')
  })

  it('records lifecycle and failure state without message contents', () => {
    recordNativeSessionEvent({
      binding: { agent: 'grok', sessionId: 'grok-session-secret' },
      message: {
        id: 'message-id',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'private assistant reply' }],
        timestamp: 1,
        source: 'hook'
      },
      lifecycle: { state: 'interrupted', turnId: 'turn-secret', timestamp: 1 },
      error: 'provider failed with token-secret and /private/project'
    })

    const serialized = JSON.stringify(sink.records)
    expect(serialized).toContain('native_chat.event')
    expect(serialized).toContain('interrupted')
    expect(serialized).toContain('native_chat_provider_error')
    expect(serialized).toContain('message_ref')
    expect(serialized).toContain('assistant')
    expect(serialized).toContain('hook')
    expect(serialized).not.toContain('private assistant reply')
    expect(serialized).not.toContain('message-id')
    expect(serialized).not.toContain('grok-session-secret')
    expect(serialized).not.toContain('turn-secret')
    expect(serialized).not.toContain('token-secret')
    expect(serialized).not.toContain('/private/project')
  })
})
