import { describe, expect, it } from 'vitest'
import { studioDiagnosticEntries } from './studio-diagnostic-query'

describe('Studio diagnostic search projection', () => {
  it('keeps only bounded, searchable fields from an already redacted bundle', () => {
    const payload = [
      JSON.stringify({ type: 'bundle-header' }),
      JSON.stringify({
        name: 'room.native_recovery',
        endTimeUnixNano: '1790170000000000000',
        durationMs: 3,
        attributes: {
          room_ref: 'a1b2c3d4e5f6',
          outcome: 'unconfirmed',
          prompt: 'secret prompt',
          status: '/Users/private/path',
          error_code: 'room_native_send_unconfirmed'
        }
      }),
      JSON.stringify({ name: 'unrelated.event', attributes: { error_code: 'ignored' } }),
      '{broken'
    ].join('\n')
    expect(studioDiagnosticEntries(payload)).toEqual([
      {
        id: expect.any(String),
        name: 'room.native_recovery',
        at: new Date(1790170000000).toISOString(),
        durationMs: 3,
        fields: {
          room_ref: 'a1b2c3d4e5f6',
          outcome: 'unconfirmed',
          error_code: 'room_native_send_unconfirmed'
        }
      }
    ])
  })

  it('shows native turn progress and errors without exposing message content', () => {
    const payload = JSON.stringify({
      name: 'native_chat.event',
      endTimeUnixNano: '1790170000000000000',
      durationMs: 0,
      attributes: {
        agent: 'hermes',
        lifecycle_state: 'interrupted',
        has_error: true,
        message_count: 0,
        error_code: 'hermes_receipt_timeout',
        message: 'private text'
      }
    })
    expect(studioDiagnosticEntries(payload)[0]?.fields).toEqual({
      agent: 'hermes',
      lifecycle_state: 'interrupted',
      has_error: 'true',
      message_count: '0',
      error_code: 'hermes_receipt_timeout'
    })
  })

  it('projects bounded queue diagnostics without exposing failure causes or request data', () => {
    const payload = JSON.stringify({
      name: 'native_chat.send',
      endTimeUnixNano: '1790170000000000000',
      durationMs: 46,
      attributes: {
        queue_ref: 'a1b2c3d4e5f6',
        phase: 'adapter_before_send',
        error_code: 'native_chat_queue_dispatch_failed',
        prompt: 'private request',
        cwd: '/Users/private/workspace'
      },
      exit: { _tag: 'Failure', cause: 'api_key: private-secret' }
    })

    expect(studioDiagnosticEntries(payload)[0]?.fields).toEqual({
      queue_ref: 'a1b2c3d4e5f6',
      phase: 'adapter_before_send',
      error_code: 'native_chat_queue_dispatch_failed'
    })
    expect(JSON.stringify(studioDiagnosticEntries(payload))).not.toContain('private')
  })

  it('exposes bounded session-list timing and counts without source paths', () => {
    const payload = JSON.stringify({
      name: 'native_chat.session_list',
      endTimeUnixNano: '1790170000000000000',
      durationMs: 2700,
      attributes: {
        source: 'runtime',
        agent: 'claude',
        result: 'ok',
        session_count: 22,
        issue_count: 0,
        path: '/Users/private/path'
      }
    })
    expect(studioDiagnosticEntries(payload)[0]).toMatchObject({
      durationMs: 2700,
      fields: {
        source: 'runtime',
        agent: 'claude',
        result: 'ok',
        session_count: '22',
        issue_count: '0'
      }
    })
    expect(studioDiagnosticEntries(payload)[0]?.fields).not.toHaveProperty('path')
  })
})
