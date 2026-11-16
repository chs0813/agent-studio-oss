import { describe, expect, it } from 'vitest'

import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { rememberCodexThreadBinding } from './codex-thread-binding'

const binding: NativeSessionBinding = { agent: 'codex', sessionId: 'thread-1' }

describe('rememberCodexThreadBinding', () => {
  it('uses an absolute provider cwd and preserves it across repeated resume calls', () => {
    const bindings = new Map<string, NativeSessionBinding>()
    rememberCodexThreadBinding(bindings, binding, { thread: { cwd: '/provider/workspace' } })
    rememberCodexThreadBinding(bindings, binding)
    expect(bindings.get(binding.sessionId)?.cwd).toBe('/provider/workspace')
  })

  it('rejects a relative provider cwd', () => {
    const bindings = new Map<string, NativeSessionBinding>()
    rememberCodexThreadBinding(bindings, binding, { thread: { cwd: '../outside' } })
    expect(bindings.get(binding.sessionId)?.cwd).toBeUndefined()
  })

  it('keeps an explicit Studio cwd authoritative', () => {
    const bindings = new Map<string, NativeSessionBinding>()
    rememberCodexThreadBinding(
      bindings,
      { ...binding, cwd: '/studio/workspace' },
      {
        thread: { cwd: '/provider/workspace' }
      }
    )
    expect(bindings.get(binding.sessionId)?.cwd).toBe('/studio/workspace')
  })
})
