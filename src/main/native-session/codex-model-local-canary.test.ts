import { describe, expect, it } from 'vitest'

import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { CodexAppServerAdapter } from './codex-app-server'

const enabled = process.env.ORCA_LOCAL_CODEX_MODEL_CANARY === '1'

function waitForCompletedTurn(
  adapter: NativeSessionAdapter,
  binding: NativeSessionBinding
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('codex canary timed out')), 120_000)
    const unsubscribe = adapter.onEvent((event) => {
      if (event.binding.sessionId !== binding.sessionId) {
        return
      }
      if (event.error) {
        clearTimeout(timer)
        unsubscribe()
        reject(new Error(event.error))
      } else if (event.lifecycle?.state === 'completed') {
        clearTimeout(timer)
        unsubscribe()
        resolve()
      }
    })
  })
}

describe('local Codex model canary', () => {
  it.runIf(enabled)(
    'creates an app-server thread and receives a completed turn',
    async () => {
      const adapter = new CodexAppServerAdapter()
      try {
        const created = await adapter.createSession!({ agent: 'codex', sessionId: '' })
        const binding = {
          agent: 'codex' as const,
          sessionId: created.runtimeSessionId
        }
        const completed = waitForCompletedTurn(adapter, binding)
        await expect(adapter.send(binding, '仅回复 CODEX_MODEL_CANARY_OK')).resolves.toMatchObject({
          turnId: expect.any(String)
        })
        await expect(completed).resolves.toBeUndefined()
      } finally {
        await adapter.close()
      }
    },
    130_000
  )
})
